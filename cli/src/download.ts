import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import { asyncBufferFromFile, parquetMetadataAsync } from "hyparquet";
import {
  CATALOG_FILENAME,
  cachedFileStat,
  checkCacheDirectory,
  confirmAction,
  FTS_FILENAME,
  FTS_ZST_FILENAME,
} from "./cache.js";
import { openReadOnlySqlite } from "./sqlite.js";

export const DEFAULT_HF_REPO = "renren-archive/renren-subtitles";
export const DEFAULT_HF_REVISION = "main";
const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Build a Hugging Face dataset file resolve URL (defaults to `main` branch). */
export function buildHfResolveUrl(
  repo: string,
  revision: string,
  relPath:
    | typeof CATALOG_FILENAME
    | typeof FTS_ZST_FILENAME
    | `data/${string}.parquet`,
): URL {
  const parts = repo.split("/");
  if (
    parts.length !== 2 ||
    parts.some((part) => !/^[\w-][\w.-]*$/.test(part))
  ) {
    throw new Error("Expected --repo owner/name");
  }
  if (
    revision
      .split("/")
      .some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid dataset revision");
  }
  const url = new URL("https://huggingface.co");
  url.pathname = [
    "datasets",
    ...parts,
    "resolve",
    revision,
    ...relPath.split("/"),
  ]
    .map(encodeURIComponent)
    .join("/");
  return url;
}

/** Query remote `Content-Length` via HEAD without downloading payload. */
export async function headContentLength(url: URL): Promise<number | null> {
  try {
    const resp = await fetch(url, { method: "HEAD", redirect: "follow" });
    if (!resp.ok) {
      return null;
    }
    const raw = resp.headers.get("content-length");
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

type IndexFile = typeof CATALOG_FILENAME | typeof FTS_FILENAME;

/** Treat only absent indexes as cache misses. Never read an index through a symlink. */
async function cachedIndex(cacheDir: string, filename: IndexFile) {
  try {
    await checkCacheDirectory(cacheDir);
    const stat = await cachedFileStat(path.join(cacheDir, filename));
    return stat && stat.size > 0 ? stat : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** A truncated zstd stream can finish without a decoder error. Check the expanded page count. */
async function verifySqliteSize(filePath: string) {
  const stat = await cachedFileStat(filePath);
  if (!stat?.size) throw new Error("Downloaded an empty SQLite index");
  const db = await openReadOnlySqlite(filePath);
  try {
    const [header] = db
      .prepare<{ bytes: number }>(
        "SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()",
      )
      .all();
    if (header?.bytes !== stat.size) {
      throw new Error("Incomplete SQLite index download");
    }
  } finally {
    db.close();
  }
}

/** Stream through a private temporary file, publishing only a completed index. */
async function downloadIndex(
  url: URL,
  cacheDir: string,
  filename: IndexFile,
): Promise<void> {
  await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
  await checkCacheDirectory(cacheDir);
  const destPath = path.join(cacheDir, filename);
  const partPath = `${destPath}.${randomBytes(16).toString("hex")}.part`;
  const part = await fs.open(partPath, "wx", 0o600);
  try {
    const resp = await fetch(url, { redirect: "follow" });
    if (resp.status !== 200 || !resp.body) {
      throw new Error(
        `Failed to download ${url}: HTTP ${resp.status} ${resp.statusText}`,
      );
    }

    const stream = Readable.fromWeb(resp.body);
    const output = part.createWriteStream();
    if (filename === FTS_FILENAME) {
      // The expanded index exceeds 5 GiB. Keep both compressed and raw data streaming.
      await pipeline(stream, createZstdDecompress(), output);
      await verifySqliteSize(partPath);
    } else {
      await pipeline(stream, output);
      await parquetMetadataAsync(await asyncBufferFromFile(partPath));
    }
    await fs.rename(partPath, destPath);
  } catch (err) {
    await part.close();
    await fs.rm(partPath, { force: true });
    throw err;
  }
}

export interface DownloadContext {
  repo: string;
  revision: string;
  cacheDir: string;
  yes: boolean;
  offline: boolean;
  refresh: boolean;
}

/** Ensure `catalog.parquet` exists locally, prompting/gating before network access. */
export async function ensureCatalogParquet(
  ctx: DownloadContext,
): Promise<string> {
  const catalogPath = path.join(ctx.cacheDir, CATALOG_FILENAME);
  const cached = await cachedIndex(ctx.cacheDir, CATALOG_FILENAME);
  if (
    cached &&
    (ctx.offline ||
      (!ctx.refresh && Date.now() - cached.mtimeMs <= CATALOG_MAX_AGE_MS))
  ) {
    return catalogPath;
  }

  if (ctx.offline) {
    throw new Error(
      `Offline mode enabled and ${CATALOG_FILENAME} is not cached in ${ctx.cacheDir}. Run 'renren-sub-search pull --catalog -y' when online.`,
    );
  }

  const url = buildHfResolveUrl(ctx.repo, ctx.revision, CATALOG_FILENAME);
  const sizeBytes = (await headContentLength(url)) ?? 21 * 1024 * 1024;
  const label = cached
    ? `refresh ${CATALOG_FILENAME}`
    : `download ${CATALOG_FILENAME}`;
  const ok = await confirmAction({
    actionLabel: label,
    target: url.href,
    sizeBytes,
    yes: ctx.yes,
  });

  if (!ok) {
    if (cached) {
      return catalogPath;
    }
    throw new Error(`Download cancelled for ${CATALOG_FILENAME}.`);
  }

  await downloadIndex(url, ctx.cacheDir, CATALOG_FILENAME);
  return catalogPath;
}

/** Ensure `dialogue_fts.sqlite` exists locally, downloading & decompressing `.zst` only after confirmation. */
export async function ensureFtsSqlite(ctx: DownloadContext): Promise<string> {
  const sqlitePath = path.join(ctx.cacheDir, FTS_FILENAME);
  const cached = await cachedIndex(ctx.cacheDir, FTS_FILENAME);
  if (cached && (!ctx.refresh || ctx.offline)) {
    return sqlitePath;
  }

  if (ctx.offline) {
    throw new Error(
      `Offline mode enabled and ${FTS_FILENAME} is not cached in ${ctx.cacheDir}. Run 'renren-sub-search pull --fts -y' when online.`,
    );
  }

  const url = buildHfResolveUrl(ctx.repo, ctx.revision, FTS_ZST_FILENAME);
  const sizeBytes = (await headContentLength(url)) ?? 3_330_000_000;
  const ok = await confirmAction({
    actionLabel: `download and decompress ${FTS_ZST_FILENAME}`,
    target: url.href,
    sizeBytes,
    yes: ctx.yes,
  });

  if (!ok) {
    throw new Error(`Download cancelled for ${FTS_ZST_FILENAME}.`);
  }

  await downloadIndex(url, ctx.cacheDir, FTS_FILENAME);
  return sqlitePath;
}
