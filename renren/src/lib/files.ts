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

async function lookup(relative: string) {
  const valid = parseArchivePath(relative.split("/"));
  return valid ? resolveEntry(valid) : null;
}

export async function getSubtitleFiles(
  relativePath = "",
): Promise<FileEntry[]> {
  const entry = relativePath ? await lookup(relativePath) : null;
  if (relativePath && entry?.kind !== "directory") return [];
  const directory = entry?.absolute ?? subtitleRoot();
  if (
    !entry &&
    !(await fs.lstat(/*turbopackIgnore: true*/ directory)).isDirectory()
  )
    return [];
  const cached = dirCache.get(directory);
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
  dirCache.set(directory, files);
  return files;
}

export async function getFileContent(
  relativePath: string,
): Promise<string | null> {
  const entry = await lookup(relativePath);
  if (entry?.kind !== "text") return null;
  const cached = fileCache.get(entry.absolute);
  if (cached !== undefined) return cached;
  const { handle } = await openSubtitle(entry.absolute);
  try {
    const content = await handle.readFile("utf8");
    fileCache.set(entry.absolute, content);
    return content;
  } finally {
    await handle.close();
  }
}
