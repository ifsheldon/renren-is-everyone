import type { Database } from "bun:sqlite";
import fs from "node:fs";

export class SearchIndexUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchIndexUnavailableError";
  }
}

interface MountedIndex {
  path: string;
  mtimeMs: number;
  ctimeMs: number;
  dev: number;
  ino: number;
  db: Database;
}
let current: MountedIndex | undefined;

export function closeIndex() {
  current?.db.close();
  current = undefined;
}

/** Include file identity so an atomic rename preserving timestamps invalidates all derived caches. */
export async function getReadOnlyDbWithMeta(): Promise<MountedIndex> {
  const { Database } = await import("bun:sqlite");
  const path = process.env.SUBTITLE_DB_PATH ?? "/data/subtitles.sqlite";
  try {
    const stat = fs.lstatSync(/*turbopackIgnore: true*/ path);
    if (!stat.isFile())
      throw new SearchIndexUnavailableError("Search index path is not a file.");
    const { mtimeMs, ctimeMs, dev, ino } = stat;
    if (
      current &&
      current.path === path &&
      current.mtimeMs === mtimeMs &&
      current.ctimeMs === ctimeMs &&
      current.dev === dev &&
      current.ino === ino
    )
      return current;
    closeIndex();
    const db = new Database(path, { readonly: true });
    current = { path, mtimeMs, ctimeMs, dev, ino, db };
    db.exec(
      "PRAGMA query_only=ON; PRAGMA cache_size=-32000; PRAGMA temp_store=MEMORY;",
    );
    return current;
  } catch (err) {
    closeIndex();
    if (err instanceof SearchIndexUnavailableError) throw err;
    throw new SearchIndexUnavailableError(
      "Search index database is not mounted or readable.",
    );
  }
}
