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
  db.exec("PRAGMA query_only = ON;");
  db.exec("PRAGMA cache_size = -32000;");
  db.exec("PRAGMA temp_store = MEMORY;");
  return db;
}
