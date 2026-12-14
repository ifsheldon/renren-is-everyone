import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import {
  asyncBufferFromFile,
  parquetMetadataAsync,
  parquetSchema,
  type SchemaElement,
} from "hyparquet";
import {
  CATALOG_FILENAME,
  cachedFileStat,
  checkCacheDirectory,
  confirmAction,
  FTS_FILENAME,
  FTS_ZST_FILENAME,
} from "./cache.js";
import { type DownloadContext, REF_MAX_AGE_MS } from "./snapshot.js";
import { verifySqliteIndex } from "./sqlite.js";

const LIMITS = {
  catalog: 64 * 1024 ** 2,
  compressed: 4 * 1024 ** 3,
  expanded: 8 * 1024 ** 3,
};
type Limits = typeof LIMITS;
type IndexFile = typeof CATALOG_FILENAME | typeof FTS_FILENAME;

interface Integrity {
  size_bytes?: number;
  sha256?: string;
}

function responseIntegrity(response: Response): Integrity {
  const linkedSize = response.headers.get("x-linked-size");
  const length =
    linkedSize ?? (response.ok ? response.headers.get("content-length") : null);
  const etag = response.headers
    .get("x-linked-etag")
    ?.match(/^"?([a-fA-F0-9]{64})"?$/);
  return {
    size_bytes: length && /^\d+$/.test(length) ? Number(length) : undefined,
    sha256: etag?.[1].toLowerCase(),
  };
}

/** Inspect the original LFS response before the redirect drops its digest headers. */
async function inspectRemote(url: URL): Promise<Integrity> {
  try {
    const resp = await fetch(url, { method: "HEAD", redirect: "manual" });
    return responseIntegrity(resp);
  } catch {
    return {};
  }
}

export async function headContentLength(url: URL): Promise<number | null> {
  return (await inspectRemote(url)).size_bytes ?? null;
}

/** The transport digest covers the compressed stream, while expanded bytes get a separate limit. */
function byteGuard(limit: number, expected?: Integrity) {
  const hash = expected ? createHash("sha256") : undefined;
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > limit) return done(new Error("Download exceeds byte limit"));
      if (expected?.size_bytes !== undefined && size > expected.size_bytes) {
        return done(new Error("Download size exceeds expected size"));
      }
      hash?.update(chunk);
      done(null, chunk);
    },
    flush(done) {
      if (expected?.size_bytes !== undefined && size !== expected.size_bytes) {
        return done(new Error("Download size does not match expected size"));
      }
      if (expected?.sha256 && hash?.digest("hex") !== expected.sha256) {
        return done(new Error("Download SHA-256 mismatch"));
      }
      done();
    },
  });
}

function stringField(field?: SchemaElement) {
  return (
    field?.type === "BYTE_ARRAY" &&
    field.repetition_type !== "REPEATED" &&
    (field.logical_type?.type === "STRING" || field.converted_type === "UTF8")
  );
}

async function verifyCatalog(filePath: string) {
  const metadata = await parquetMetadataAsync(
    await asyncBufferFromFile(filePath),
  );
  const columns = parquetSchema(metadata).children;
  const byName = new Map(columns.map((c) => [c.element.name, c]));
  if (byName.size !== columns.length || metadata.num_rows <= 0n)
    throw new Error("Invalid catalog schema or empty catalog");
  for (const name of [
    "id",
    "sha256",
    "path",
    "category",
    "collection",
    "slug",
    "title_en",
    "title_zh",
    "lang",
    "zh_script",
    "ext",
    "shard",
  ]) {
    if (!stringField(byName.get(name)?.element))
      throw new Error(`Invalid catalog schema: expected string ${name}`);
  }
  for (const name of [
    "tmdb_id",
    "year",
    "season",
    "episode",
    "size_bytes",
    "line_count",
    "row_group",
    "row_in_shard",
  ]) {
    const field = byName.get(name)?.element;
    if (
      !field ||
      field.repetition_type === "REPEATED" ||
      (field.type !== "INT32" && field.type !== "INT64") ||
      (field.logical_type && field.logical_type.type !== "INTEGER")
    ) {
      throw new Error(`Invalid catalog schema: expected integer ${name}`);
    }
  }
  const aliases = byName.get("aliases");
  const list = aliases?.children[0];
  if (
    aliases?.element.logical_type?.type !== "LIST" ||
    aliases.children.length !== 1 ||
    list?.element.repetition_type !== "REPEATED" ||
    list.children.length !== 1 ||
    !stringField(list.children[0].element)
  ) {
    throw new Error(
      "Invalid catalog schema: expected list of strings for aliases",
    );
  }
}

async function verifyIndex(filePath: string, filename: IndexFile) {
  const stat = await cachedFileStat(filePath);
  if (!stat?.size) throw new Error(`Empty index: ${filename}`);
  if (filename === FTS_FILENAME) await verifySqliteIndex(filePath, stat.size);
  else await verifyCatalog(filePath);
}

async function cachedIndex(cacheDir: string, filename: IndexFile) {
  try {
    await checkCacheDirectory(cacheDir);
    return await cachedFileStat(path.join(cacheDir, filename));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Only a complete, schema-checked private file can replace a cached index. */
async function downloadIndex(
  url: URL,
  cacheDir: string,
  filename: IndexFile,
  expected: Integrity,
  limits: Limits,
) {
  await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
  await checkCacheDirectory(cacheDir);
  const destPath = path.join(cacheDir, filename);
  const partPath = `${destPath}.${randomBytes(16).toString("hex")}.part`;
  const part = await fs.open(partPath, "wx", 0o600);
  try {
    const response = await fetch(url, { redirect: "follow" });
    if (response.status !== 200 || !response.body)
      throw new Error(
        `Failed to download ${filename}: HTTP ${response.status}`,
      );
    const publisher = responseIntegrity(response);
    const limit =
      filename === FTS_FILENAME ? limits.compressed : limits.catalog;
    const transport = byteGuard(limit, {
      size_bytes: expected.size_bytes ?? publisher.size_bytes,
      sha256: expected.sha256 ?? publisher.sha256,
    });
    const input = Readable.fromWeb(response.body);
    const output = part.createWriteStream();
    if (filename === FTS_FILENAME) {
      await pipeline(
        input,
        transport,
        createZstdDecompress(),
        byteGuard(limits.expanded),
        output,
      );
    } else {
      await pipeline(input, transport, output);
    }
    await verifyIndex(partPath, filename);
    await fs.rename(partPath, destPath);
  } catch (err) {
    await part.close();
    await fs.rm(partPath, { force: true });
    throw err;
  }
}

async function ensureIndex(
  ctx: DownloadContext,
  filename: IndexFile,
  overrides: Partial<Limits>,
) {
  const filePath = path.join(ctx.cacheDir, filename);
  const cached = await cachedIndex(ctx.cacheDir, filename);
  const expired =
    filename === CATALOG_FILENAME &&
    cached &&
    Date.now() - cached.mtimeMs > REF_MAX_AGE_MS;
  if (cached && (ctx.offline || (!ctx.refresh && !expired))) {
    await verifyIndex(filePath, filename);
    return filePath;
  }
  if (ctx.offline || ctx.source.kind !== "managed") {
    throw new Error(
      `Offline mode enabled and ${filename} is not cached in ${ctx.cacheDir}.`,
    );
  }
  const remote =
    filename === FTS_FILENAME ? FTS_ZST_FILENAME : CATALOG_FILENAME;
  const url = ctx.source.url(remote);
  const expected =
    ctx.source.trustedFiles()?.[remote] ?? (await inspectRemote(url));
  const limits = { ...LIMITS, ...overrides };
  if (
    (expected.size_bytes ?? 0) >
    (filename === FTS_FILENAME ? limits.compressed : limits.catalog)
  ) {
    throw new Error(`${remote} exceeds download byte limit`);
  }
  const ok = await confirmAction({
    actionLabel:
      filename === FTS_FILENAME
        ? `download and decompress ${remote}`
        : `${cached ? "refresh" : "download"} ${remote}`,
    target: url.href,
    sizeBytes:
      expected.size_bytes ??
      (filename === FTS_FILENAME ? 3_330_000_000 : 21 * 1024 * 1024),
    yes: ctx.yes,
  });
  if (!ok) throw new Error(`Download cancelled for ${remote}.`);
  await downloadIndex(url, ctx.cacheDir, filename, expected, limits);
  return filePath;
}

export function ensureCatalogParquet(
  ctx: DownloadContext,
  limits: Partial<Limits> = {},
) {
  return ensureIndex(ctx, CATALOG_FILENAME, limits);
}
export function ensureFtsSqlite(
  ctx: DownloadContext,
  limits: Partial<Limits> = {},
) {
  return ensureIndex(ctx, FTS_FILENAME, limits);
}
