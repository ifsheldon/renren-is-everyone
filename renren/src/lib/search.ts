import type { Database, SQLiteParam } from "bun:sqlite";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { LRUCache } from "lru-cache";
import { isUnsafePathSegment, resolveSafeSubtitlePath } from "./gallery";
import { escapeFts5Phrase, tradToSimp, validateQueryInput } from "./normalize";
import { encodePathSegments } from "./subtitle-meta";

const DEFAULT_SUBTITLE_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "../subtitle-backup-organized",
);

const MAX_META_LIMIT = 20;
const MAX_QUOTE_LIMIT = 10;
const MAX_SUBTITLE_LINES = 200;
const MAX_SUBTITLE_BYTES = 100 * 1024;

export class SearchIndexUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchIndexUnavailableError";
  }
}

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

interface RawMetaRow extends Record<string, unknown> {
  id: string;
  path: string;
  category: string;
  slug: string;
  title_en: string;
  title_zh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  lang: string;
  zh_script: string;
  ext: string;
  size_bytes: number;
  line_count: number;
}

interface RawQuoteRow extends Record<string, unknown> {
  rep_file_id: string;
  work_id: number;
  category: string;
  slug: string;
  title_en: string;
  title_zh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  snippet: string;
}

interface RawVariantRow extends Record<string, unknown> {
  id: string;
  path: string;
  lang: string;
  zh_script: string;
  ext: string;
  size_bytes: number;
  line_count: number;
}

interface DbSingleton {
  path: string;
  mtimeMs: number;
  db: Database;
}

let activeDb: DbSingleton | null = null;

// L2 process-local LRU cache (auto-invalidated on DB mtimeMs change) + Single-flight dedupe
const queryCache = new LRUCache<string, object>({
  max: 2_000,
  ttl: 10 * 60 * 1000,
});
const inFlightQueries = new Map<string, Promise<object>>();

function getSubtitleDir(): string {
  return process.env.SUBTITLE_DIR ?? DEFAULT_SUBTITLE_DIR;
}

function getDbPath(): string {
  return process.env.SUBTITLE_DB_PATH ?? "/data/subtitles.sqlite";
}

/** Binary subtitles can only be downloaded. Text subtitles open in the reader. */
export function buildFileUrl(relativePath: string): string {
  const route = relativePath.toLowerCase().endsWith(".sup")
    ? "/api/download"
    : "/file";
  return `${route}/${encodePathSegments(relativePath)}`;
}

/** Open or reuse the read-only SQLite database singleton alongside file mtime metadata. */
export async function getReadOnlyDbWithMeta(): Promise<{
  db: Database;
  mtimeMs: number;
}> {
  const sqliteMod = await import("bun:sqlite");
  const dbPath = getDbPath();
  let stat: fsSync.Stats;
  try {
    stat = fsSync.lstatSync(/*turbopackIgnore: true*/ dbPath);
  } catch {
    if (activeDb) {
      activeDb.db.close();
      activeDb = null;
      queryCache.clear();
    }
    throw new SearchIndexUnavailableError(
      "Search index database is not mounted yet.",
    );
  }

  if (!stat.isFile()) {
    throw new SearchIndexUnavailableError("Search index path is not a file.");
  }

  if (
    activeDb &&
    activeDb.path === dbPath &&
    activeDb.mtimeMs === stat.mtimeMs
  ) {
    return { db: activeDb.db, mtimeMs: activeDb.mtimeMs };
  }

  if (activeDb) {
    activeDb.db.close();
    activeDb = null;
    queryCache.clear();
  }

  const db = new sqliteMod.Database(dbPath, { readonly: true });
  db.exec("PRAGMA query_only = ON;");
  db.exec("PRAGMA cache_size = -32000;");
  db.exec("PRAGMA temp_store = MEMORY;");

  activeDb = { path: dbPath, mtimeMs: stat.mtimeMs, db };
  return { db, mtimeMs: stat.mtimeMs };
}

/** Open or reuse the read-only SQLite database singleton, refreshing cleanly if replaced on disk. */
async function getReadOnlyDb(): Promise<Database> {
  const { db } = await getReadOnlyDbWithMeta();
  return db;
}

/** Deduplicate identical concurrent cache misses via Single-flight Promise sharing. */
async function withCachedSingleFlight<T extends object>(
  cacheKey: string,
  loader: (db: Database) => T,
): Promise<T> {
  // Checking the file before the cache prevents serving results from an old index.
  const db = await getReadOnlyDb();
  const cached = queryCache.get(cacheKey);
  if (cached !== undefined) return cached as T;
  const existing = inFlightQueries.get(cacheKey);
  if (existing) return (await existing) as T;

  const promise = Promise.resolve().then(() => loader(db));
  inFlightQueries.set(cacheKey, promise);
  try {
    const result = await promise;
    if (activeDb?.db === db) queryCache.set(cacheKey, result);
    return result;
  } finally {
    inFlightQueries.delete(cacheKey);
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
  const cacheKey = JSON.stringify({
    kind: "meta",
    q: validatedQuery,
    category: params.category ?? null,
    year: params.year ?? null,
    season: params.season ?? null,
    episode: params.episode ?? null,
    lang: params.lang ?? null,
    script: params.script ?? null,
    limit: safeLimit,
  });

  return await withCachedSingleFlight(cacheKey, (db) => {
    const clauses: string[] = [];
    const bindParams: SQLiteParam[] = [];

    if (params.category) {
      clauses.push("category = ?");
      bindParams.push(params.category.trim().toLowerCase());
    }
    if (params.year !== undefined) {
      clauses.push("year = ?");
      bindParams.push(params.year);
    }
    if (params.season !== undefined) {
      clauses.push("season = ?");
      bindParams.push(params.season);
    }
    if (params.episode !== undefined) {
      clauses.push("episode = ?");
      bindParams.push(params.episode);
    }
    if (params.lang) {
      const lang = params.lang.trim().toLowerCase();
      clauses.push(
        "(lang = ? OR instr('-' || lang || '-', '-' || ? || '-') > 0)",
      );
      bindParams.push(lang, lang);
    }
    if (params.script) {
      clauses.push("zh_script = ?");
      bindParams.push(params.script.trim().toLowerCase());
    }

    const select = `SELECT id, path, category, slug, title_en, title_zh, year, season, episode,
                    lang, COALESCE(zh_script, 'none') AS zh_script, ext, size_bytes, line_count
                    FROM files`;
    const filters = clauses.length > 0 ? ` AND ${clauses.join(" AND ")}` : "";
    const order = `CASE WHEN category = 'tv' AND (season IS NULL OR episode IS NULL) THEN 1 ELSE 0 END,
                   year DESC, season, episode, line_count DESC, id`;
    const query = tradToSimp(validatedQuery);
    const exact = "(title_zh = ? OR title_en = ? COLLATE NOCASE OR slug = ?)";
    const keys = [query, query, query.toLowerCase()];

    // A full page of exact matches outranks all partial matches. Let SQLite use
    // its title indexes before scanning paths across the entire archive.
    let rows = query
      ? db
          .query<RawMetaRow>(
            `${select} WHERE ${exact} AND category NOT IN ('_unidentified_md5', 'other')${filters}
           ORDER BY ${order} LIMIT ?`,
          )
          .all(...keys, ...bindParams, safeLimit)
      : [];
    if (rows.length < safeLimit) {
      const escaped = query.replaceAll(/[\\%_]/g, "\\$&");
      const contains = `%${escaped}%`;
      const prefix = `${escaped}%`;
      // Allow a title followed by the special name in a slug or release path.
      const pathPattern = contains.replaceAll(" ", "%");
      const match = query
        ? "(title_zh LIKE ? ESCAPE '\\' OR title_en LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')"
        : "1";
      const rank = query
        ? `CASE WHEN ${exact} THEN 0
             WHEN title_zh LIKE ? ESCAPE '\\' OR title_en LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' THEN 1
             ELSE 2 END,`
        : "";
      rows = db
        .query<RawMetaRow>(
          `${select} WHERE ${match}${filters}
         ORDER BY category IN ('_unidentified_md5','other'), ${rank} ${order} LIMIT ?`,
        )
        .all(
          ...(query ? [contains, contains, contains, pathPattern] : []),
          ...bindParams,
          ...(query ? [...keys, prefix, prefix, prefix] : []),
          safeLimit,
        );
    }

    return rows.map((r) => ({
      id: String(r.id),
      path: String(r.path),
      fileUrl: buildFileUrl(String(r.path)),
      category: String(r.category),
      slug: String(r.slug),
      titleEn: String(r.title_en),
      titleZh: String(r.title_zh),
      year: r.year === null ? null : Number(r.year),
      season: r.season === null ? null : Number(r.season),
      episode: r.episode === null ? null : Number(r.episode),
      lang: String(r.lang),
      zhScript: String(r.zh_script),
      ext: String(r.ext),
      sizeBytes: Number(r.size_bytes),
      lineCount: Number(r.line_count),
    }));
  });
}

// Rank only the bounded candidate set. Repeated matches across episodes
// distinguish a show's recurring phrase from a passing reference in another.
// Prefer catalogued seasons and specials over loose copies of the same release.
const RANK_HITS_SQL = `
  , ranked AS (
    SELECT w.*,
           count(*) OVER (PARTITION BY w.category, w.slug) AS matches,
           row_number() OVER (PARTITION BY w.category, w.slug ORDER BY w.season IS NULL, w.work_id) AS episode_rank
    FROM hits h JOIN works w ON w.work_id = h.work_id
  ), selected AS MATERIALIZED (
    SELECT ranked.*, CASE category
      WHEN 'tv' THEN 0 WHEN 'movies' THEN 0 WHEN 'animation' THEN 1
      WHEN 'documentaries' THEN 2 WHEN 'variety' THEN 2 WHEN 'courses' THEN 3
      WHEN 'other' THEN 4 ELSE 5 END AS tier
    FROM ranked WHERE episode_rank <= 2
    ORDER BY tier, matches DESC, work_id LIMIT ?
  )`;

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
  const cacheKey = JSON.stringify({
    kind: "quote",
    expr: ftsPhrase,
    limit: safeLimit,
  });

  return await withCachedSingleFlight(cacheKey, (db) => {
    // Rank cheap row IDs first. CROSS JOIN keeps snippet generation bounded
    // by the result limit, even when 80 large documents contain the phrase.
    const hitRows = db
      .query<RawQuoteRow>(
        `WITH hits AS MATERIALIZED (
           SELECT rowid AS work_id FROM dialogue_fts WHERE dialogue MATCH ? LIMIT 80
         ) ${RANK_HITS_SQL}
         SELECT selected.*, snippet(dialogue_fts, 3, '【', '】', '…', 20) AS snippet
         FROM selected CROSS JOIN dialogue_fts ON dialogue_fts.rowid = selected.work_id
         WHERE dialogue MATCH ?
         ORDER BY tier, matches DESC, selected.work_id`,
      )
      .all(ftsPhrase, safeLimit, ftsPhrase);

    const variantStmt = db.query<RawVariantRow>(
      `SELECT id, path, lang, COALESCE(zh_script, 'none') AS zh_script, ext, size_bytes, line_count
       FROM files
       WHERE work_id = ?
       ORDER BY id = ? DESC, line_count DESC, size_bytes DESC
       LIMIT 8`,
    );

    return hitRows.map((row) => {
      const files = variantStmt.all(row.work_id, row.rep_file_id).map((f) => ({
        id: String(f.id),
        path: String(f.path),
        fileUrl: buildFileUrl(String(f.path)),
        lang: String(f.lang),
        zhScript: String(f.zh_script),
        ext: String(f.ext),
        sizeBytes: Number(f.size_bytes),
        lineCount: Number(f.line_count),
      }));

      return {
        workId: Number(row.work_id),
        category: String(row.category),
        slug: String(row.slug),
        titleEn: String(row.title_en),
        titleZh: String(row.title_zh),
        year: row.year === null ? null : Number(row.year),
        season: row.season === null ? null : Number(row.season),
        episode: row.episode === null ? null : Number(row.episode),
        snippet: String(row.snippet ?? ""),
        files,
      };
    });
  });
}

/** Validate both direct input and paths supplied by a mounted catalog. */
async function resolvePreviewFile(pathOrId: string) {
  let relative = pathOrId.trim();
  if (!relative.includes("/")) {
    if (isUnsafePathSegment(relative)) {
      throw new SearchValidationError("Invalid subtitle path or id");
    }
    const db = await getReadOnlyDb();
    const row = db
      .query<{ path: string }>("SELECT path FROM files WHERE id = ? LIMIT 1")
      .get(relative);
    if (!row) return null;
    relative = row.path;
  }

  const segments = relative.split("/");
  if (
    segments.some(isUnsafePathSegment) ||
    path.win32.isAbsolute(relative) ||
    !/\.(?:ass|ssa|srt|sub|vtt|sup)$/i.test(relative)
  ) {
    throw new SearchValidationError("Invalid subtitle path");
  }

  const root = getSubtitleDir();
  const absolute = await resolveSafeSubtitlePath(segments, root);
  if (!absolute) return null;
  // Reject links even inside the archive: a text alias could point to a .sup file.
  const realRoot = await fs.realpath(/*turbopackIgnore: true*/ root);
  if (absolute !== path.join(realRoot, relative)) return null;
  const stat = await fs.lstat(/*turbopackIgnore: true*/ absolute);
  return stat.isFile() ? { absolute, relative } : null;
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
  const file = await fs.open(
    /*turbopackIgnore: true*/ absolute,
    fsSync.constants.O_RDONLY | fsSync.constants.O_NOFOLLOW,
  );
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
  if (file.relative.toLowerCase().endsWith(".sup")) {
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
  if (activeDb) {
    activeDb.db.close();
    activeDb = null;
  }
  queryCache.clear();
  inFlightQueries.clear();
}
