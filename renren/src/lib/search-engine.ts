import type { Database, SQLiteParam } from "bun:sqlite";
import { RANK_HITS_SQL, tradToSimp } from "./normalize";
import type {
  MetadataResult,
  QuoteResult,
  SearchMetadataParams,
} from "./search";
import { buildFileUrl } from "./subtitle-meta";

export type SearchJob =
  | {
      kind: "meta";
      params: Omit<SearchMetadataParams, "q" | "limit">;
      q: string;
      limit: number;
    }
  | { kind: "quote"; phrase: string; limit: number };
export type SearchResults = MetadataResult[] | QuoteResult[];

interface RawMetaRow extends Record<string, unknown> {
  id: string;
  path: string;
  category: string;
  slug: string;
  gallery_slug: string | null;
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
  gallery_slug: string | null;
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

/** Execute a validated query on the worker's own connection. */
export function executeSearch(db: Database, job: SearchJob): SearchResults {
  const safeLimit = job.limit;
  if (job.kind === "meta") {
    const { params, q: validatedQuery } = job;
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

    const select = `SELECT (SELECT route_slug FROM releases WHERE release_id=files.release_id) AS gallery_slug, id, path, category, slug, title_en, title_zh, year, season, episode,
                    lang, COALESCE(zh_script, 'none') AS zh_script, ext, size_bytes, line_count
                    FROM files`;
    const filters = clauses.length > 0 ? ` AND ${clauses.join(" AND ")}` : "";
    const order = `(instr(lower(path), '.broadcast-fragment.') > 0 OR instr(lower(path), '.blank-timeline.') > 0 OR instr(lower(path), '.fragment.') > 0),
                   CASE WHEN category = 'tv' AND (season IS NULL OR episode IS NULL) THEN 1 ELSE 0 END,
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
      gallerySlug: r.gallery_slug,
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
  }
  const ftsPhrase = job.phrase;
  // Rank cheap row IDs first. CROSS JOIN keeps snippet generation bounded
  // by the result limit, even when 80 large documents contain the phrase.
  const hitRows = db
    .query<RawQuoteRow>(
      `WITH hits AS MATERIALIZED (
           SELECT rowid AS work_id FROM dialogue_fts WHERE dialogue MATCH ? LIMIT 80
         ), candidates AS (
           SELECT w.*,COALESCE(w.release_id,w.slug) AS release_key
           FROM hits h JOIN works w ON w.work_id=h.work_id
         ) ${RANK_HITS_SQL}
         SELECT selected.*, (SELECT route_slug FROM releases WHERE release_id=selected.release_id) AS gallery_slug, snippet(dialogue_fts, 3, '【', '】', '…', 20) AS snippet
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
      gallerySlug: row.gallery_slug,
      titleEn: String(row.title_en),
      titleZh: String(row.title_zh),
      year: row.year === null ? null : Number(row.year),
      season: row.season === null ? null : Number(row.season),
      episode: row.episode === null ? null : Number(row.episode),
      snippet: String(row.snippet ?? ""),
      files,
    };
  });
}
