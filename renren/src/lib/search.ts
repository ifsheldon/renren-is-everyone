import type { Database } from "bun:sqlite";
import { closeIndex, getReadOnlyDbWithMeta } from "./database";

export { SearchIndexUnavailableError } from "./database";

import { LRUCache } from "lru-cache";
import { escapeFts5Phrase, validateQueryInput } from "./normalize";
import type { SearchJob, SearchResults } from "./search-engine";
import { SearchPool } from "./search-pool";
import { buildFileUrl } from "./subtitle-meta";
import {
  isSubtitleName,
  isUnsafePathSegment,
  openSubtitle,
  parseArchivePath,
  resolveEntry,
} from "./subtitle-path";

export { buildFileUrl } from "./subtitle-meta";

const MAX_META_LIMIT = 20;
const MAX_QUOTE_LIMIT = 10;
const MAX_SUBTITLE_LINES = 200;
const MAX_SUBTITLE_BYTES = 100 * 1024;

export class SearchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchValidationError";
  }
}

export interface MetadataResult {
  id: string;
  path: string;
  fileUrl: string;
  category: string;
  slug: string;
  gallerySlug: string | null;
  titleEn: string;
  titleZh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  lang: string;
  zhScript: string;
  ext: string;
  sizeBytes: number;
  lineCount: number;
}

export interface QuoteFileVariant {
  id: string;
  path: string;
  fileUrl: string;
  lang: string;
  zhScript: string;
  ext: string;
  sizeBytes: number;
  lineCount: number;
}

export interface QuoteResult {
  workId: number;
  category: string;
  slug: string;
  gallerySlug: string | null;
  titleEn: string;
  titleZh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  snippet: string;
  files: QuoteFileVariant[];
}

export interface SubtitlePageResult {
  path: string;
  fileUrl: string;
  isBinary: boolean;
  offsetLine: number;
  returnedLines: number;
  totalLines: number | null;
  hasMore: boolean;
  truncatedByBytes: boolean;
  content: string | null;
  note?: string;
}

// A successful cache entry belongs only to the connection that produced
// it. A database change retires outstanding jobs before serving new queries.
let cachedDb: Database | undefined;
let pool: SearchPool | undefined;
const queryCache = new LRUCache<string, SearchResults>({
  max: 2000,
  ttl: 600000,
});
const pending = new Map<string, Promise<SearchResults>>();

async function run(
  job: Extract<SearchJob, { kind: "meta" }>,
): Promise<MetadataResult[]>;
async function run(
  job: Extract<SearchJob, { kind: "quote" }>,
): Promise<QuoteResult[]>;
async function run(job: SearchJob): Promise<SearchResults> {
  const { db, path } = await getReadOnlyDbWithMeta();
  if (cachedDb !== db || !pool) {
    pool?.close();
    queryCache.clear();
    pending.clear();
    cachedDb = db;
    pool = new SearchPool(path);
  }
  const key = JSON.stringify(job);
  const cached = queryCache.get(key);
  if (cached) return cached;
  const current = pending.get(key);
  if (current) return current;
  const operation = pool.run(job);
  pending.set(key, operation);
  try {
    const results = await operation;
    if (cachedDb === db) queryCache.set(key, results);
    return results;
  } finally {
    if (pending.get(key) === operation) pending.delete(key);
  }
}

export interface SearchMetadataParams {
  q?: string;
  category?: string;
  year?: number;
  season?: number;
  episode?: number;
  lang?: string;
  script?: string;
  limit?: number;
}

/** Search the `files` metadata table using Traditional->Simplified normalization and structured filters. */
export async function searchMetadata(
  params: SearchMetadataParams,
): Promise<MetadataResult[]> {
  let validatedQuery = "";
  if (params.q && params.q.trim().length > 0) {
    try {
      validatedQuery = validateQueryInput(params.q, false);
    } catch (err) {
      throw new SearchValidationError((err as Error).message);
    }
  }

  const safeLimit = Math.min(
    Math.max(params.limit ?? MAX_META_LIMIT, 1),
    MAX_META_LIMIT,
  );
  const { category, year, season, episode, lang, script } = params;
  return run({
    kind: "meta",
    params: { category, year, season, episode, lang, script },
    q: validatedQuery,
    limit: safeLimit,
  });
}

/** Search dialogue lines in `dialogue_fts` (literal double-quoted trigram phrase, inner LIMIT 80). */
export async function searchQuotes(
  rawPhrase: string,
  limit?: number,
): Promise<QuoteResult[]> {
  let validated: string;
  try {
    validated = validateQueryInput(rawPhrase, true);
  } catch (err) {
    throw new SearchValidationError((err as Error).message);
  }

  const safeLimit = Math.min(
    Math.max(limit ?? MAX_QUOTE_LIMIT, 1),
    MAX_QUOTE_LIMIT,
  );
  const ftsPhrase = escapeFts5Phrase(validated);
  return run({
    kind: "quote",
    phrase: ftsPhrase,
    limit: safeLimit,
  });
}

/** Validate both direct input and paths supplied by a mounted catalog. */
async function resolvePreviewFile(pathOrId: string) {
  let relative = pathOrId.trim();
  if (!relative.includes("/")) {
    if (isUnsafePathSegment(relative)) {
      throw new SearchValidationError("Invalid subtitle path or id");
    }
    const { db } = await getReadOnlyDbWithMeta();
    const row = db
      .query<{ path: string }>("SELECT path FROM files WHERE id = ? LIMIT 1")
      .get(relative);
    if (!row) return null;
    relative = row.path;
  }

  const parsed = parseArchivePath(relative.split("/"));
  if (!parsed || !isSubtitleName(parsed))
    throw new SearchValidationError("Invalid subtitle path");
  const entry = await resolveEntry(parsed);
  return entry?.kind === "directory" ? null : entry;
}

/** Count the whole file for pagination, retaining only the requested page. */
async function readTextPage(
  absolute: string,
  offsetLine: number,
  maxLines: number,
) {
  const lines: string[] = [];
  let totalLines = 0;
  let usedBytes = 0;
  let truncatedByBytes = false;
  let note: string | undefined;
  const { handle: file } = await openSubtitle(absolute);
  try {
    for await (const line of file.readLines({ autoClose: false })) {
      totalLines++;
      if (
        totalLines <= offsetLine ||
        lines.length >= maxLines ||
        truncatedByBytes
      ) {
        continue;
      }
      const bytes = Buffer.byteLength(line) + (lines.length ? 1 : 0);
      if (usedBytes + bytes > MAX_SUBTITLE_BYTES) {
        truncatedByBytes = true;
        if (!lines.length) {
          // Advance one line even when it alone exceeds the page budget.
          // Buffer.write stops at a complete UTF-8 code point.
          const prefix = Buffer.alloc(MAX_SUBTITLE_BYTES);
          const written = prefix.write(line);
          lines.push(prefix.toString("utf8", 0, written));
          note =
            "This line exceeds 100 KiB. Download the file to read it in full.";
        }
        continue;
      }
      lines.push(line);
      usedBytes += bytes;
    }
  } finally {
    await file.close();
  }
  return {
    offsetLine,
    returnedLines: lines.length,
    totalLines,
    hasMore: offsetLine + lines.length < totalLines,
    truncatedByBytes,
    content: lines.join("\n"),
    note,
  };
}

/** Return at most 200 lines and 100 KiB of text. Never inline binary .sup files. */
export async function readSubtitlePaginated(
  pathOrId: string,
  offsetLine = 0,
  maxLines = MAX_SUBTITLE_LINES,
): Promise<SubtitlePageResult | null> {
  if (!Number.isSafeInteger(offsetLine) || !Number.isSafeInteger(maxLines)) {
    throw new SearchValidationError("Subtitle pagination requires integers");
  }
  const file = await resolvePreviewFile(pathOrId);
  if (!file) return null;
  if (file.kind === "binary") {
    return {
      path: file.relative,
      fileUrl: buildFileUrl(file.relative),
      isBinary: true,
      offsetLine: 0,
      returnedLines: 0,
      totalLines: null,
      hasMore: false,
      truncatedByBytes: false,
      content: null,
      note: "Binary .sup subtitle. Download directly via fileUrl.",
    };
  }

  const page = await readTextPage(
    file.absolute,
    Math.max(0, offsetLine),
    Math.min(Math.max(1, maxLines), MAX_SUBTITLE_LINES),
  );
  return {
    path: file.relative,
    fileUrl: buildFileUrl(file.relative),
    isBinary: false,
    ...page,
  };
}

/** Test helper to close active SQLite handle and clear L2 query cache cleanly. */
export function resetSearchStateForTest(): void {
  pool?.close();
  pool = undefined;
  pending.clear();
  closeIndex();
  cachedDb = undefined;
  queryCache.clear();
}
