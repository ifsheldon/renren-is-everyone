import { escapeFts5Phrase, RANK_HITS_SQL, tradToSimp } from "./normalize.js";
import { openReadOnlySqlite, QUOTE_CANDIDATES_SQL } from "./sqlite.js";

export interface QuoteFileVariant {
  id: string;
  path: string;
  lang: string;
  zh_script: string;
  ext: string;
  size_bytes: number;
  line_count: number;
}

export interface QuoteMatch {
  work_id: number;
  category: string;
  slug: string;
  title_en: string;
  title_zh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  snippet: string;
  files: QuoteFileVariant[];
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

interface RawFileRow extends Record<string, unknown> {
  id: string;
  path: string;
  lang: string;
  zh_script: string;
  ext: string;
  size_bytes: number;
  line_count: number;
}

/**
 * Search cleaned dialogue lines in `dialogue_fts.sqlite`.
 * Uses SQLite FTS5 `trigram` with literal phrase escaping for >= 3 char phrases,
 * and cleanly falls back to bounded `LIKE` when a short 1-2 char phrase is given.
 */
export async function searchQuotesSqlite(
  dbPath: string,
  rawPhrase: string,
  limit: number,
): Promise<QuoteMatch[]> {
  const normalized = tradToSimp(rawPhrase.trim());
  if (!normalized) {
    return [];
  }

  const safeLimit = Math.min(Math.max(limit, 1), 25);
  const charCount = [...normalized].length;
  const db = await openReadOnlySqlite(dbPath);

  try {
    const useFts = charCount >= 3;
    const phrase = escapeFts5Phrase(rawPhrase);
    const filter = useFts ? "dialogue MATCH ?" : "dialogue LIKE ? ESCAPE '\\'";
    const snippet = useFts
      ? "snippet(dialogue_fts, 3, '【', '】', '…', 20)"
      : "substr(dialogue, max(1, instr(lower(dialogue), lower(?)) - 30), 120)";
    const params = useFts
      ? [phrase, safeLimit, phrase]
      : [
          `%${normalized.replaceAll(/[\\%_]/g, "\\$&")}%`,
          safeLimit,
          normalized,
        ];
    // Rank cheap row IDs first. CROSS JOIN keeps snippet generation bounded
    // by the result limit, even when 80 large documents contain the phrase.
    const rows = db
      .prepare<RawQuoteRow>(
        `WITH hits AS MATERIALIZED (
           SELECT rowid AS work_id FROM dialogue_fts WHERE ${filter} LIMIT 80
         ) ${QUOTE_CANDIDATES_SQL} ${RANK_HITS_SQL}
         SELECT selected.*, ${snippet} AS snippet
         FROM selected CROSS JOIN dialogue_fts ON dialogue_fts.rowid = selected.work_id
         ${useFts ? "WHERE dialogue MATCH ?" : ""}
         ORDER BY tier, matches DESC, selected.work_id`,
      )
      .all(...params);

    const fileStmt = db.prepare<RawFileRow>(
      `SELECT id, path, lang, COALESCE(zh_script, 'none') AS zh_script, ext, size_bytes, line_count
       FROM files
       WHERE work_id = ?
       ORDER BY id = ? DESC, line_count DESC, size_bytes DESC
       LIMIT 10`,
    );

    return rows.map((r) => {
      const files = fileStmt.all(r.work_id, r.rep_file_id).map((f) => ({
        id: String(f.id),
        path: String(f.path),
        lang: String(f.lang),
        zh_script: String(f.zh_script),
        ext: String(f.ext),
        size_bytes: Number(f.size_bytes),
        line_count: Number(f.line_count),
      }));
      return {
        work_id: Number(r.work_id),
        category: String(r.category),
        slug: String(r.slug),
        title_en: String(r.title_en),
        title_zh: String(r.title_zh),
        year: r.year === null ? null : Number(r.year),
        season: r.season === null ? null : Number(r.season),
        episode: r.episode === null ? null : Number(r.episode),
        snippet: String(r.snippet ?? ""),
        files,
      };
    });
  } finally {
    db.close();
  }
}
