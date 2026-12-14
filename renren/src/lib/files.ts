import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import { LRUCache } from "lru-cache";
import {
  isSubtitleName,
  isUnsafePathSegment,
  openSubtitle,
  parseArchivePath,
  resolveEntry,
  subtitleRoot,
} from "./subtitle-path";

export type FileEntry = {
  name: string;
  isDirectory: boolean;
  path: string;
};

// Validate before consulting the cache. Use the absolute path to isolate mounts.
const dirCache = new LRUCache<string, FileEntry[]>({ max: 100, ttl: 3600000 });
const fileCache = new LRUCache<string, string>({
  max: 200,
  ttl: 3600000,
  maxSize: 50 * 1024 * 1024,
  sizeCalculation: (value) => Math.max(1, Buffer.byteLength(value)),
});

function cacheKey(absolute: string, stat: Stats) {
  return JSON.stringify([
    absolute,
    stat.dev,
    stat.ino,
    stat.size,
    stat.mtimeMs,
    stat.ctimeMs,
  ]);
}

export async function getSubtitleFiles(): Promise<FileEntry[]> {
  const root = subtitleRoot();
  const stat = await fs.lstat(/*turbopackIgnore: true*/ root);
  if (!stat.isDirectory()) return [];
  return listDirectory(root, stat, "");
}

async function listDirectory(
  directory: string,
  stat: Stats,
  relativePath: string,
) {
  const key = cacheKey(directory, stat);
  const cached = dirCache.get(key);
  if (cached) return cached;
  const entries = await fs.readdir(/*turbopackIgnore: true*/ directory, {
    withFileTypes: true,
  });
  const files = entries
    .filter(
      (item) =>
        !isUnsafePathSegment(item.name) &&
        (item.isDirectory() || (item.isFile() && isSubtitleName(item.name))),
    )
    .map((item) => ({
      name: item.name,
      isDirectory: item.isDirectory(),
      path: relativePath ? `${relativePath}/${item.name}` : item.name,
    }))
    .sort(
      (a, b) =>
        Number(b.isDirectory) - Number(a.isDirectory) ||
        a.name.localeCompare(b.name),
    );
  dirCache.set(key, files);
  return files;
}

/** Both locales use the same checked entry to choose a directory, reader or binary download. */
export async function getArchivePage(segments: readonly string[]) {
  const relative = parseArchivePath(segments);
  if (!relative) return null;
  const entry = await resolveEntry(relative);
  if (!entry) return null;
  const { kind, absolute, stat } = entry;
  if (kind === "binary") return { kind, relative } as const;
  if (kind === "directory")
    return {
      kind,
      relative,
      files: await listDirectory(absolute, stat, relative),
    } as const;
  const key = cacheKey(absolute, stat);
  const cached = fileCache.get(key);
  if (cached !== undefined) return { kind, relative, content: cached } as const;
  const { handle } = await openSubtitle(absolute);
  try {
    const content = await handle.readFile("utf8");
    fileCache.set(key, content);
    return { kind, relative, content } as const;
  } finally {
    await handle.close();
  }
}
