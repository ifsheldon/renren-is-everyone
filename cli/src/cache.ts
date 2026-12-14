import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

export const CACHE_APP_NAME = "renren-sub-search";
export const CATALOG_FILENAME = "catalog.parquet";
export const FTS_FILENAME = "dialogue_fts.sqlite";
export const FTS_ZST_FILENAME = "dialogue_fts.sqlite.zst";

/** Allow only known artifacts, including interrupted pulls in the same directory. */
function cacheKind(name: string): "catalog" | "fts" | undefined {
  const file = name.replace(/(?:\.[a-f0-9]{32})?\.part$/, "");
  if (file === CATALOG_FILENAME) return "catalog";
  if (file === FTS_FILENAME || file === FTS_ZST_FILENAME) return "fts";
}

export async function checkCacheDirectory(cacheDir: string): Promise<void> {
  const root = await fs.lstat(cacheDir);
  if (!root.isDirectory()) {
    throw new Error(`Expected a cache directory without symlinks: ${cacheDir}`);
  }
}

/** Treat only absent files as cache misses and reject symlinks before use. */
export async function cachedFileStat(filePath: string) {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile()) {
      throw new Error(
        `Expected a regular cache file without symlinks: ${filePath}`,
      );
    }
    return stat;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export interface CachedFileInfo {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface CacheStatus {
  cacheDir: string;
  exists: boolean;
  files: CachedFileInfo[];
  totalBytes: number;
}

/**
 * Resolve cache directory strictly named `renren-sub-search` unless explicitly overridden.
 */
export function resolveCacheDir(overrideDir?: string): string {
  const envDir = process.env.RENREN_SUB_SEARCH_CACHE?.trim();
  const explicit = overrideDir?.trim() || envDir;
  if (explicit) {
    return path.resolve(explicit);
  }

  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Caches", CACHE_APP_NAME);
  }
  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    return path.join(localAppData, CACHE_APP_NAME);
  }
  const xdgCache =
    process.env.XDG_CACHE_HOME?.trim() || path.join(home, ".cache");
  return path.join(xdgCache, CACHE_APP_NAME);
}

/** Format byte count cleanly for interactive confirmation prompts and status output. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unitIdx = -1;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(2)} ${units[unitIdx]}`;
}

/**
 * Ask the user for explicit confirmation before downloading or deleting data.
 * Never downloads/deletes silently in non-TTY environments unless `--yes` is set.
 */
export async function confirmAction(params: {
  actionLabel: string;
  target: string;
  sizeBytes: number | null;
  yes: boolean;
  hintFlag?: string;
}): Promise<boolean> {
  if (params.yes) {
    return true;
  }

  const sizeText =
    params.sizeBytes !== null ? formatBytes(params.sizeBytes) : "unknown size";

  if (!process.stdin.isTTY) {
    const flagHint = params.hintFlag ?? "-y / --yes";
    throw new Error(
      `Refusing to ${params.actionLabel} (${sizeText}) in non-interactive mode without explicit confirmation. Target: ${params.target}. Re-run with ${flagHint}.`,
    );
  }

  process.stderr.write(
    `${params.actionLabel}\n  Target: ${params.target}\n  Size:   ${sizeText}\n`,
  );
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await rl.question("Proceed? [y/N]: ");
    const trimmed = answer.trim().toLowerCase();
    return trimmed === "y" || trimmed === "yes";
  } finally {
    rl.close();
  }
}

/** Inspect files currently present in the `renren-sub-search` cache directory. */
export async function getCacheStatus(cacheDir: string): Promise<CacheStatus> {
  try {
    await checkCacheDirectory(cacheDir);
    const entries = await fs.readdir(cacheDir, { withFileTypes: true });
    const files: CachedFileInfo[] = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile() || !cacheKind(entry.name)) {
        continue;
      }
      const fullPath = path.join(cacheDir, entry.name);
      const stat = await cachedFileStat(fullPath);
      if (!stat) continue;
      files.push({
        name: entry.name,
        path: fullPath,
        sizeBytes: stat.size,
      });
      totalBytes += stat.size;
    }

    files.sort((a, b) => a.name.localeCompare(b.name));
    return { cacheDir, exists: true, files, totalBytes };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { cacheDir, exists: false, files: [], totalBytes: 0 };
    }
    throw err;
  }
}

export interface CleanResult {
  cacheDir: string;
  removedFiles: CachedFileInfo[];
  freedBytes: number;
  removedDir: boolean;
  cancelled: boolean;
}

/**
 * Clean cached files selectively (`--catalog` / `--fts`) or completely after confirmation.
 * Removes the cache directory itself when it becomes empty.
 */
export async function cleanCache(
  cacheDir: string,
  options: { catalogOnly: boolean; ftsOnly: boolean; yes: boolean },
): Promise<CleanResult> {
  const status = await getCacheStatus(cacheDir);
  const removeAll = !options.catalogOnly && !options.ftsOnly;
  const targets = status.files.filter((file) => {
    const kind = cacheKind(file.name);
    return (
      removeAll ||
      (options.catalogOnly && kind === "catalog") ||
      (options.ftsOnly && kind === "fts")
    );
  });

  if (targets.length === 0) {
    return {
      cacheDir,
      removedFiles: [],
      freedBytes: 0,
      removedDir: false,
      cancelled: false,
    };
  }

  const totalToFree = targets.reduce((sum, f) => sum + f.sizeBytes, 0);
  const confirmed = await confirmAction({
    actionLabel: `delete ${targets.length} cached file(s): ${targets.map((t) => t.name).join(", ")}`,
    target: cacheDir,
    sizeBytes: totalToFree,
    yes: options.yes,
  });

  if (!confirmed) {
    return {
      cacheDir,
      removedFiles: [],
      freedBytes: 0,
      removedDir: false,
      cancelled: true,
    };
  }

  // A prompt can remain open while the chosen directory is replaced.
  await checkCacheDirectory(cacheDir);
  for (const file of targets) {
    await fs.unlink(file.path);
  }

  let removedDir = false;
  if ((await fs.readdir(cacheDir)).length === 0) {
    await fs.rmdir(cacheDir);
    removedDir = true;
  }

  return {
    cacheDir,
    removedFiles: targets,
    freedBytes: totalToFree,
    removedDir,
    cancelled: false,
  };
}
