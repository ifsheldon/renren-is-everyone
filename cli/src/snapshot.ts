import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import manifest from "../../dataset-lock.json" with { type: "json" };
import {
  CATALOG_FILENAME,
  cachedFileStat,
  checkCacheDirectory,
  cleanCache,
  FTS_FILENAME,
  type FTS_ZST_FILENAME,
  getCacheStatus,
  resolveCacheDir,
} from "./cache.js";

export const DEFAULT_HF_REPO = "renren-archive/renren-subtitles";
export const DEFAULT_HF_REVISION = "main";
export const REF_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const COMMIT = /^[0-9a-f]{40}$/;

type RemoteFile =
  typeof CATALOG_FILENAME | typeof FTS_ZST_FILENAME | `data/${string}.parquet`;

function key(repo: string, ref: string) {
  return createHash("sha256")
    .update(JSON.stringify([repo, ref]))
    .digest("hex");
}

export class DatasetRef {
  constructor(
    readonly repo = DEFAULT_HF_REPO,
    readonly requestedRef = DEFAULT_HF_REVISION,
  ) {
    const parts = repo.split("/");
    if (
      parts.length !== 2 ||
      parts.some((part) => !/^[\w-][\w.-]*$/.test(part))
    ) {
      throw new Error("Expected --repo owner/name");
    }
    if (
      !requestedRef.split("/").every((part) => /^[\w-][\w.+-]*$/.test(part))
    ) {
      throw new Error("Invalid dataset revision");
    }
  }

  mapping(root: string) {
    return path.join(root, `ref-${key(this.repo, this.requestedRef)}.json`);
  }

  async resolve(): Promise<SnapshotRef> {
    const url = new URL(
      `/api/datasets/${this.repo}/revision/${encodeURIComponent(this.requestedRef)}`,
      "https://huggingface.co",
    );
    const response = await fetch(url);
    if (!response.ok)
      throw new Error(
        `Could not resolve dataset revision (HTTP ${response.status})`,
      );
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || !("sha" in data))
      throw new Error("Missing dataset revision");
    return new SnapshotRef(this, data.sha);
  }
}

export class SnapshotRef extends DatasetRef {
  readonly kind = "managed";
  readonly commit: string;

  constructor(selector: DatasetRef, commit: unknown) {
    super(selector.repo, selector.requestedRef);
    if (typeof commit !== "string" || !COMMIT.test(commit))
      throw new Error("Invalid dataset commit");
    this.commit = commit;
  }

  trustedFiles() {
    return this.repo === manifest.repo && this.commit === manifest.revision
      ? manifest.files
      : undefined;
  }

  directory(root: string) {
    return path.join(root, `snapshot-${key(this.repo, this.commit)}`);
  }

  url(file: RemoteFile): URL {
    return new URL(
      `/datasets/${this.repo}/resolve/${this.commit}/${file}`,
      "https://huggingface.co",
    );
  }
}

interface SnapshotOptions {
  repo?: string;
  revision?: string;
  cacheDir?: string;
  offline?: boolean;
  yes?: boolean;
  allowDownload?: boolean;
}

export interface DownloadContext {
  source:
    | SnapshotRef
    | { kind: "local" }
    | { kind: "unresolved"; repo: string; requestedRef: string };
  cacheDir: string;
  offline: boolean;
  yes: boolean;
  refresh: boolean;
  pendingMapping?: string;
}

async function readMapping(
  selector: DatasetRef,
  root: string,
  allowStale: boolean,
) {
  const file = selector.mapping(root);
  const stat = await cachedFileStat(file);
  if (!stat || (!allowStale && Date.now() - stat.mtimeMs > REF_MAX_AGE_MS))
    return;
  if (stat.size > 4096) throw new Error("Invalid snapshot mapping size");
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  if (
    data?.repo !== selector.repo ||
    data?.requestedRef !== selector.requestedRef
  ) {
    throw new Error(
      "Cached snapshot identity does not match the requested dataset",
    );
  }
  return new SnapshotRef(selector, data.commit);
}

/** Select one immutable source for an entire command. Inspection and cleanup always stay offline. */
export async function resolveSnapshot(
  options: SnapshotOptions,
  intent: "use" | "inspect" | "refresh" = "use",
): Promise<DownloadContext> {
  const selector = new DatasetRef(options.repo, options.revision);
  const root = resolveCacheDir(options.cacheDir);
  const offline = Boolean(options.offline || intent === "inspect");
  const refresh = intent === "refresh" && !offline;
  const flags = {
    offline,
    refresh,
    yes: Boolean(options.yes || options.allowDownload),
  };
  try {
    await checkCacheDirectory(root);
    if (
      (options.cacheDir || process.env.RENREN_SUB_SEARCH_CACHE?.trim()) &&
      ((await cachedFileStat(path.join(root, CATALOG_FILENAME))) ||
        (await cachedFileStat(path.join(root, FTS_FILENAME))))
    ) {
      if (
        !offline ||
        options.repo !== undefined ||
        options.revision !== undefined
      ) {
        throw new Error(
          "Use a flat local dataset with --offline and without --repo or --revision. Choose another cache root for managed downloads.",
        );
      }
      return { ...flags, source: { kind: "local" }, cacheDir: root };
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  let source: SnapshotRef | undefined;
  let pendingMapping: string | undefined;
  if (COMMIT.test(selector.requestedRef)) {
    source = new SnapshotRef(selector, selector.requestedRef);
  } else if (!refresh) {
    source = await readMapping(selector, root, offline);
  }
  if (!source) {
    if (intent === "inspect") {
      return {
        ...flags,
        cacheDir: root,
        source: {
          kind: "unresolved",
          repo: selector.repo,
          requestedRef: selector.requestedRef,
        },
      };
    }
    if (offline)
      throw new Error(
        `Offline mode: no saved snapshot for ${selector.repo}@${selector.requestedRef}`,
      );
    source = await selector.resolve();
    pendingMapping = selector.mapping(root);
  }
  return { ...flags, source, cacheDir: source.directory(root), pendingMapping };
}

/** Call only once every requested artifact and operation has succeeded. */
export async function activateSnapshot(ctx: DownloadContext) {
  if (!ctx.pendingMapping || ctx.source.kind !== "managed") return;
  await checkCacheDirectory(path.dirname(ctx.pendingMapping));
  await cachedFileStat(ctx.pendingMapping);
  const tmp = `${ctx.pendingMapping}.${randomBytes(16).toString("hex")}.part`;
  const handle = await fs.open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(ctx.source));
    await handle.close();
    await fs.rename(tmp, ctx.pendingMapping);
  } catch (error) {
    await handle.close();
    await fs.rm(tmp, { force: true });
    throw error;
  }
}

export async function getSnapshotStatus(ctx: DownloadContext) {
  const status =
    ctx.source.kind === "unresolved"
      ? { cacheDir: ctx.cacheDir, exists: false, files: [], totalBytes: 0 }
      : await getCacheStatus(ctx.cacheDir);
  const verification =
    ctx.source.kind === "managed"
      ? ctx.source.trustedFiles()
        ? "trusted-lock"
        : "publisher-only"
      : ctx.source.kind;
  return { ...status, source: { ...ctx.source }, verification };
}

export async function cleanSnapshot(
  ctx: DownloadContext,
  options: Parameters<typeof cleanCache>[1],
) {
  if (ctx.source.kind === "local")
    throw new Error("Refusing to clean a local dataset directory");
  if (ctx.source.kind === "unresolved")
    throw new Error("No saved snapshot for this dataset revision");
  return cleanCache(ctx.cacheDir, options);
}
