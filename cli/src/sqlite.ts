export type SqlParam = string | number | bigint | Uint8Array | null;

export interface ReadOnlyStatement<TRow extends Record<string, unknown>> {
  all(...params: SqlParam[]): TRow[];
}

export interface ReadOnlyDatabase {
  prepare<TRow extends Record<string, unknown>>(
    sql: string,
  ): ReadOnlyStatement<TRow>;
  exec(sql: string): void;
  close(): void;
}

/**
 * Open a SQLite database read-only using whichever runtime built-in module is active:
 * - `bun:sqlite` under Bun
 * - `node:sqlite` (`DatabaseSync`) under Node.js >= 22.5
 * Avoids native C++ addons (`better-sqlite3`) so `npx` / `bunx` works out of the box.
 */
export async function openReadOnlySqlite(
  dbPath: string,
): Promise<ReadOnlyDatabase> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

  let db: ReadOnlyDatabase;
  if (isBun) {
    const mod = await import("bun:sqlite");
    const bunDb = new mod.Database(dbPath, { readonly: true });
    db = {
      prepare<TRow extends Record<string, unknown>>(sql: string) {
        const stmt = bunDb.query<TRow>(sql);
        return {
          all: (...params: SqlParam[]) => stmt.all(...params),
        };
      },
      exec(sql: string) {
        bunDb.exec(sql);
      },
      close() {
        bunDb.close();
      },
    };
  } else {
    const nodeSqlite = (await import("node:sqlite")) as unknown as {
      DatabaseSync: new (
        path: string,
        opts?: { readOnly?: boolean },
      ) => {
        prepare: <TRow extends Record<string, unknown>>(
          sql: string,
        ) => {
          all: (...params: SqlParam[]) => TRow[];
        };
        exec: (sql: string) => void;
        close: () => void;
      };
    };
    const nodeDb = new nodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    db = {
      prepare<TRow extends Record<string, unknown>>(sql: string) {
        const stmt = nodeDb.prepare<TRow>(sql);
        return {
          all: (...params: SqlParam[]) => stmt.all(...params),
        };
      },
      exec(sql: string) {
        nodeDb.exec(sql);
      },
      close() {
        nodeDb.close();
      },
    };
  }

  // Enforce strict read-only safety and bound page cache memory to ~32 MiB.
  try {
    db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;");
    db.exec("PRAGMA cache_size = -32000; PRAGMA temp_store = MEMORY;");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Validate the fields used by quote search. Snippets require dialogue at FTS column 3. */
export async function verifySqliteIndex(filePath: string, sizeBytes: number) {
  const db = await openReadOnlySqlite(filePath);
  try {
    const [header] = db
      .prepare<{ bytes: number }>(
        "SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()",
      )
      .all();
    if (header?.bytes !== sizeBytes)
      throw new Error("Incomplete SQLite index download");
    try {
      const tables = db
        .prepare<{ name: string; sql: string }>(
          "SELECT name,sql FROM sqlite_schema WHERE type='table' AND name IN ('works','files','dialogue_fts')",
        )
        .all();
      const fts = tables.find((t) => t.name === "dialogue_fts")?.sql;
      const fields = db
        .prepare<{ name: string }>("PRAGMA table_info(dialogue_fts)")
        .all();
      if (
        tables.length !== 3 ||
        !fts ||
        !/\bUSING\s+fts5\s*\(/i.test(fts) ||
        !/\btokenize\s*=\s*['"]?trigram\b/i.test(fts) ||
        fields[3]?.name !== "dialogue"
      ) {
        throw new Error("Expected trigram FTS5 dialogue index");
      }
      db.prepare(
        `SELECT work_id, category, slug, title_en, title_zh, year, season, episode, rep_file_id, release_id FROM works LIMIT 0`,
      ).all();
      db.prepare(
        `SELECT work_id, id, path, lang, zh_script, ext, size_bytes, line_count FROM files LIMIT 0`,
      ).all();
      db.prepare(
        "SELECT rowid FROM dialogue_fts WHERE dialogue MATCH ? LIMIT 1",
      ).all('"probe"');
    } catch (cause) {
      throw new Error(
        "Unsupported SQLite schema. Use a release-aware subtitle index with trigram FTS5.",
        { cause },
      );
    }
  } finally {
    db.close();
  }
}
