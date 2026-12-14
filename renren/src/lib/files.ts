import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { LRUCache } from "lru-cache";
import { isUnsafePathSegment } from "./gallery";

const SUBTITLE_DIR =
  process.env.SUBTITLE_DIR ??
  path.join(
    /*turbopackIgnore: true*/ process.cwd(),
    "../subtitle-backup-organized",
  );

export type FileEntry = {
  name: string;
  isDirectory: boolean;
  path: string;
};

/**
 * Safely resolve a relative path within SUBTITLE_DIR without false-positiving on filenames
 * containing consecutive dots (e.g. "Breaking.Bad.S03E01.720p.Bluray.DD.5.1.x....ass").
 */
async function resolveSafeRelativePath(
  relativePath: string,
): Promise<string | null> {
  const rootDir = path.resolve(SUBTITLE_DIR);
  if (relativePath === "") {
    return rootDir;
  }
  if (relativePath.includes("\\") || relativePath.includes("\0")) {
    return null;
  }

  const segments = relativePath.split("/");
  if (segments.some((segment) => isUnsafePathSegment(segment))) {
    return null;
  }

  const candidate = path.resolve(rootDir, ...segments);
  if (candidate !== rootDir && !candidate.startsWith(`${rootDir}${path.sep}`)) {
    return null;
  }

  try {
    const realRoot = fsSync.realpathSync(rootDir);
    const realTarget = await fs.realpath(candidate);
    if (
      realTarget !== realRoot &&
      !realTarget.startsWith(`${realRoot}${path.sep}`)
    ) {
      return null;
    }
    return realTarget;
  } catch {
    return null;
  }
}

// Initialize separate LRU Caches for different data types to avoid 'any'
const dirCache = new LRUCache<string, FileEntry[]>({
  max: 100, // Store up to 100 directory listings
  ttl: 1000 * 60 * 60, // 1 hour
  sizeCalculation: (entries) =>
    entries.reduce((sum, e) => sum + e.name.length + e.path.length, 0),
  maxSize: 500 * 1024 * 1024, // Max 500MB
});

const fileCache = new LRUCache<string, string>({
  max: 200, // Store up to 200 file contents
  ttl: 1000 * 60 * 60, // 1 hour
  // Estimate size based on string length (rough approximation)
  sizeCalculation: (value) => value.length,
  maxSize: 50 * 1024 * 1024, // Max 50MB total cache size for files
});

const isDirCache = new LRUCache<string, boolean>({
  max: 500, // Store up to 500 path checks
  ttl: 1000 * 60 * 60, // 1 hour
  sizeCalculation: (_, key) => key.length,
  maxSize: 10 * 1024 * 1024, // Max 10MB
});

export async function getSubtitleFiles(
  relativePath = "",
): Promise<FileEntry[]> {
  const cacheKey = relativePath;
  const cached = dirCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const dirPath = await resolveSafeRelativePath(relativePath);
  if (!dirPath) {
    return [];
  }

  try {
    const entries = await fs.readdir(/*turbopackIgnore: true*/ dirPath, {
      withFileTypes: true,
    });

    const files = entries
      .filter(
        (entry) => !entry.name.startsWith(".") && entry.name !== ".DS_Store",
      ) // Exclude hidden files and .DS_Store explicitly
      .map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
        path: relativePath ? `${relativePath}/${entry.name}` : entry.name,
      }))
      .sort((a, b) => {
        // Directories first, then files
        if (a.isDirectory === b.isDirectory) {
          return a.name.localeCompare(b.name);
        }
        return a.isDirectory ? -1 : 1;
      });

    dirCache.set(cacheKey, files);
    return files;
  } catch (error) {
    console.error("Error reading directory:", error);
    return [];
  }
}

export async function getFileContent(
  relativePath: string,
): Promise<string | null> {
  const cacheKey = relativePath;
  const cached = fileCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const filePath = await resolveSafeRelativePath(relativePath);
  if (!filePath) {
    return null;
  }

  try {
    const stats = await fs.stat(/*turbopackIgnore: true*/ filePath);
    if (stats.isDirectory()) {
      return null;
    }
    const content = await fs.readFile(
      /*turbopackIgnore: true*/ filePath,
      "utf-8",
    );
    fileCache.set(cacheKey, content);
    return content;
  } catch (error) {
    console.error("Error reading file:", error);
    return null;
  }
}

export async function isDirectory(relativePath: string): Promise<boolean> {
  const cacheKey = relativePath;
  const cached = isDirCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const filePath = await resolveSafeRelativePath(relativePath);
  if (!filePath) {
    return false;
  }

  try {
    const stats = await fs.stat(/*turbopackIgnore: true*/ filePath);
    const isDir = stats.isDirectory();
    isDirCache.set(cacheKey, isDir);
    return isDir;
  } catch {
    return false;
  }
}
