import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { zstdCompressSync } from "node:zlib";
import manifest from "../../dataset-lock.json" with { type: "json" };
import {
  CATALOG_FILENAME,
  cleanCache,
  FTS_FILENAME,
  FTS_ZST_FILENAME,
  getCacheStatus,
} from "./cache.js";
import { ensureCatalogParquet, ensureFtsSqlite } from "./download.js";
import { searchQuotesSqlite } from "./fts.js";

import {
  DatasetRef,
  type DownloadContext,
  getSnapshotStatus,
  SnapshotRef,
} from "./snapshot.js";

async function withCache(run: (ctx: DownloadContext) => Promise<void>) {
  const cacheDir = await fs.mkdtemp(path.join(process.cwd(), ".cache-test-"));
  const originalFetch = globalThis.fetch;
  try {
    await run({
      source: new SnapshotRef(new DatasetRef(), "a".repeat(40)),
      cacheDir,
      yes: true,
      offline: true,
      refresh: false,
    });
  } finally {
    globalThis.fetch = originalFetch;
    await fs.rm(cacheDir, { recursive: true, force: true });
  }
}

const cleanAll = { catalogOnly: false, ftsOnly: false, yes: true };

async function sqliteFixture(cacheDir: string, valid = true) {
  const file = path.join(cacheDir, "fixture.sqlite");
  const db = new Database(file);
  try {
    db.exec("PRAGMA synchronous = OFF");
    db.exec(
      valid
        ? `
      CREATE TABLE works(work_id INTEGER PRIMARY KEY,category TEXT,slug TEXT,title_en TEXT,title_zh TEXT,
        year INTEGER,season INTEGER,episode INTEGER,rep_file_id TEXT);
      CREATE TABLE files(work_id INTEGER,id TEXT PRIMARY KEY,path TEXT,lang TEXT,zh_script TEXT,
        ext TEXT,size_bytes INTEGER,line_count INTEGER);
      CREATE VIRTUAL TABLE dialogue_fts USING fts5(
        work_id UNINDEXED,title_en,title_zh,dialogue,tokenize='trigram'
      );
      INSERT INTO works VALUES (1,'tv','fixture','Fixture','',2020,1,1,'a');
      INSERT INTO files VALUES (1,'a','tv/F/fixture/season-01/fixture.srt','en','none','.srt',10,1);
      INSERT INTO dialogue_fts VALUES (1,'Fixture','','a searchable fixture');
    `
        : "CREATE TABLE sample AS SELECT randomblob(524288) AS data",
    );
  } finally {
    db.close();
  }
  return fs.readFile(file);
}

test("quote ranking applies the two-hit cap per release folder, including collections, seasons and identical documentary metadata", async () => {
  await withCache(async (ctx) => {
    await sqliteFixture(ctx.cacheDir);
    const file = path.join(ctx.cacheDir, "fixture.sqlite");
    const db = new Database(file);
    try {
      db.exec("PRAGMA synchronous=OFF");
      const paths = [
        "documentaries/apollo-11/cut-1.srt",
        "documentaries/apollo-11/cut-2.srt",
        "documentaries/apollo-11/cut-3.srt",
        "documentaries/apollo-11-2019/cut-4.srt",
        "movies/A/collection/apollo-1/film.srt",
        "movies/A/collection/apollo-2/film.srt",
        "movies/A/collection/apollo-3/film.srt",
        "tv/A/apollo/season-01/episode.srt",
        "tv/A/apollo/season-02/episode.srt",
        "tv/A/apollo/season-03/episode.srt",
      ];
      for (const [index, relativePath] of paths.entries()) {
        const id = index + 2;
        const category = relativePath.split("/")[0];
        const phrase = `${category} landing`;
        db.run(
          "INSERT INTO works VALUES (?,?,'apollo','Apollo','',2019,1,?,?)",
          id,
          category,
          id,
          String(id),
        );
        db.run(
          "INSERT INTO files VALUES (?,?,?,'en','none','.srt',10,1)",
          id,
          String(id),
          relativePath,
        );
        db.run("INSERT INTO dialogue_fts VALUES (?,'Apollo','',?)", id, phrase);
      }
    } finally {
      db.close();
    }
    const match = async (category: string) =>
      (await searchQuotesSqlite(file, `${category} landing`, 10)).map(
        (row) => row.work_id,
      );
    expect(await match("documentaries")).toEqual([2, 3, 5]);
    expect(await match("movies")).toEqual([6, 7, 8]);
    expect(await match("tv")).toEqual([9, 10]);
  });
});

test("clean preserves unrelated files in an explicit cache directory", async () => {
  await withCache(async ({ cacheDir }) => {
    const unrelated = [
      "README.md",
      "catalog.parquet.bak",
      "dialogue_fts.sqlite.old",
      `catalog.parquet.${"a".repeat(32)}.part`,
    ];
    for (const filename of [...unrelated, CATALOG_FILENAME, FTS_FILENAME]) {
      await fs.writeFile(path.join(cacheDir, filename), filename);
    }
    const status = await getCacheStatus(cacheDir);
    expect(status.files.map((f) => f.name)).toEqual([
      CATALOG_FILENAME,
      FTS_FILENAME,
    ]);
    await cleanCache(cacheDir, { ...cleanAll, ftsOnly: true });
    expect((await fs.readdir(cacheDir)).sort()).toEqual(
      [...unrelated, CATALOG_FILENAME].sort(),
    );
    const result = await cleanCache(cacheDir, cleanAll);
    expect(result.removedDir).toBe(false);
    expect((await fs.readdir(cacheDir)).sort()).toEqual(unrelated.sort());
  });
});

test("--allow-download alone cannot authorize noninteractive cleanup", async () => {
  await withCache(async ({ cacheDir }) => {
    const commit = "a".repeat(40);
    const managed = new SnapshotRef(new DatasetRef(), commit).directory(
      cacheDir,
    );
    await fs.mkdir(managed);
    const file = path.join(managed, CATALOG_FILENAME);
    await fs.writeFile(file, "catalog");
    const result = spawnSync(
      process.execPath,
      [
        path.join(import.meta.dirname, "index.ts"),
        "clean",
        "--allow-download",
        "--revision",
        commit,
        "--cache-dir",
        cacheDir,
      ],
      { stdio: "pipe", encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("non-interactive");
    expect(await fs.readFile(file, "utf8")).toBe("catalog");
  });
});

test("cache operations refuse symlink roots and indexes", async () => {
  await withCache(async (ctx) => {
    const link = path.join(ctx.cacheDir, "link");
    const catalog = path.join(ctx.cacheDir, CATALOG_FILENAME);
    await fs.writeFile(catalog, "catalog");
    await fs.symlink(ctx.cacheDir, link, "dir");
    await fs.symlink(catalog, path.join(ctx.cacheDir, FTS_FILENAME));
    await expect(cleanCache(link, cleanAll)).rejects.toThrow(/symlink/i);
    await expect(
      ensureCatalogParquet({ ...ctx, cacheDir: link }),
    ).rejects.toThrow(/symlink/i);
    await expect(ensureFtsSqlite(ctx)).rejects.toThrow(/symlink/i);
    expect(await fs.readFile(catalog, "utf8")).toBe("catalog");
  });
});

test("concurrent pulls decompress independently and preserve an existing archive and stale temporary link", async () => {
  await withCache(async (ctx) => {
    const archive = path.join(ctx.cacheDir, FTS_ZST_FILENAME);
    const index = path.join(ctx.cacheDir, FTS_FILENAME);
    await fs.writeFile(archive, "original");
    await fs.symlink(archive, `${index}.part`);
    const raw = await sqliteFixture(ctx.cacheDir);
    const compressed = zstdCompressSync(raw);
    globalThis.fetch = async (_, init) =>
      new Response(init?.method === "HEAD" ? null : new Uint8Array(compressed));
    await Promise.all(
      [1, 2].map(() =>
        ensureFtsSqlite({ ...ctx, offline: false, refresh: true }),
      ),
    );
    expect((await fs.readFile(index)).equals(raw)).toBe(true);
    expect(await fs.readFile(archive, "utf8")).toBe("original");
    expect(await fs.readlink(`${index}.part`)).toBe(archive);
    expect(await ensureFtsSqlite(ctx)).toBe(index);
  });
});

test("a failed refresh keeps the existing index and removes only its own partial download", async () => {
  await withCache(async (ctx) => {
    const index = path.join(ctx.cacheDir, FTS_FILENAME);
    await fs.writeFile(index, "valid cache");
    globalThis.fetch = async () => new Response("invalid zstd data");
    await expect(
      ensureFtsSqlite({ ...ctx, offline: false, refresh: true }),
    ).rejects.toThrow();
    expect(await fs.readdir(ctx.cacheDir)).toEqual([FTS_FILENAME]);
    expect(await fs.readFile(index, "utf8")).toBe("valid cache");
  });
});

test("truncated index payloads cannot replace previous caches", async () => {
  await withCache(async (ctx) => {
    const refresh = { ...ctx, offline: false, refresh: true };
    const sqlite = path.join(ctx.cacheDir, FTS_FILENAME);
    const catalog = path.join(ctx.cacheDir, CATALOG_FILENAME);
    const raw = await sqliteFixture(ctx.cacheDir);
    await fs.writeFile(sqlite, raw);
    await fs.writeFile(catalog, "original");
    const short = zstdCompressSync(raw.subarray(0, -256));
    globalThis.fetch = async () => new Response(new Uint8Array(short));
    await expect(ensureFtsSqlite(refresh)).rejects.toThrow();
    expect((await fs.readFile(sqlite)).equals(raw)).toBe(true);

    globalThis.fetch = async () => new Response("PAR1 missing footer");
    await expect(ensureCatalogParquet(refresh)).rejects.toThrow();
    expect(await fs.readFile(catalog, "utf8")).toBe("original");
  });
});

const fixtures = path.join(import.meta.dirname, "fixtures");
const parquet = new Uint8Array(
  await fs.readFile(path.join(fixtures, CATALOG_FILENAME)),
);

test("SQLite requires a searchable FTS schema, including the representative file ID", async () => {
  await withCache(async (ctx) => {
    const raw = await sqliteFixture(ctx.cacheDir, false);
    globalThis.fetch = async () =>
      new Response(new Uint8Array(zstdCompressSync(raw)));
    await expect(ensureFtsSqlite({ ...ctx, offline: false })).rejects.toThrow(
      /unsupported SQLite/i,
    );
    expect(await fs.readdir(ctx.cacheDir)).toEqual(["fixture.sqlite"]);
  });
  await withCache(async (ctx) => {
    await sqliteFixture(ctx.cacheDir);
    const file = path.join(ctx.cacheDir, "fixture.sqlite");
    const db = new Database(file);
    db.exec(
      "PRAGMA synchronous=OFF; ALTER TABLE works DROP COLUMN rep_file_id",
    );
    db.close();
    const compressed = zstdCompressSync(await fs.readFile(file));
    globalThis.fetch = async () => new Response(new Uint8Array(compressed));
    await expect(ensureFtsSqlite({ ...ctx, offline: false })).rejects.toThrow(
      /unsupported SQLite/i,
    );
    expect(await fs.readdir(ctx.cacheDir)).toEqual(["fixture.sqlite"]);
  });
});

test("catalog needs correctly typed metadata columns, not just a Parquet footer", async () => {
  await withCache(async (ctx) => {
    const shard = new Uint8Array(
      await fs.readFile(path.join(fixtures, "data/tv-D.parquet")),
    );
    globalThis.fetch = async () => new Response(shard);
    await expect(
      ensureCatalogParquet({ ...ctx, offline: false }),
    ).rejects.toThrow(/catalog schema/i);
    expect(await fs.readdir(ctx.cacheDir)).toEqual([]);
  });
});

test("a bundled lock applies only to its exact repo and commit, including the compressed SQLite length", async () => {
  await withCache(async (ctx) => {
    const source = new SnapshotRef(
      new DatasetRef(manifest.repo),
      manifest.revision,
    );
    const locked = { ...ctx, source, offline: false };
    globalThis.fetch = async () => new Response(parquet);
    expect((await getSnapshotStatus(locked)).verification).toBe("trusted-lock");
    await expect(ensureCatalogParquet(locked)).rejects.toThrow(/size/i);
    const sameSize = new Uint8Array(
      manifest.files[CATALOG_FILENAME].size_bytes,
    );
    globalThis.fetch = async () => new Response(sameSize);
    await expect(ensureCatalogParquet(locked)).rejects.toThrow(/SHA-256/i);
    const raw = await sqliteFixture(ctx.cacheDir);
    globalThis.fetch = async () =>
      new Response(new Uint8Array(zstdCompressSync(raw)));
    await expect(ensureFtsSqlite(locked)).rejects.toThrow(/size/i);
    expect(await fs.readdir(ctx.cacheDir)).toEqual(["fixture.sqlite"]);
    const other = {
      ...locked,
      source: new SnapshotRef(
        new DatasetRef("other/fixture"),
        manifest.revision,
      ),
    };
    expect((await getSnapshotStatus(other)).verification).toBe(
      "publisher-only",
    );
    await ensureFtsSqlite(other);
  });
});

test("wrong publisher digests reject otherwise valid bytes and hashes apply before zstd expansion", async () => {
  await withCache(async (ctx) => {
    const compressed = zstdCompressSync(await sqliteFixture(ctx.cacheDir));
    const online = { ...ctx, offline: false };
    globalThis.fetch = async () =>
      new Response(new Uint8Array(compressed), {
        headers: { "x-linked-etag": `"${"0".repeat(64)}"` },
      });
    await expect(ensureFtsSqlite(online)).rejects.toThrow(/SHA-256/i);
    expect(await fs.readdir(ctx.cacheDir)).toEqual(["fixture.sqlite"]);
    const digest = createHash("sha256").update(compressed).digest("hex");
    globalThis.fetch = async () =>
      new Response(new Uint8Array(compressed), {
        headers: { "x-linked-etag": digest },
      });
    await ensureFtsSqlite(online);
    globalThis.fetch = async () =>
      new Response(parquet, {
        headers: { "content-length": String(parquet.length + 1) },
      });
    await expect(ensureCatalogParquet(online)).rejects.toThrow(/size/i);
  });
});

test("stream limits work without content-length, including the independently expanded byte budget", async () => {
  await withCache(async (ctx) => {
    const raw = await sqliteFixture(ctx.cacheDir);
    const compressed = zstdCompressSync(raw);
    const online = { ...ctx, offline: false };
    globalThis.fetch = async () => new Response(parquet);
    await expect(
      ensureCatalogParquet(online, { catalog: parquet.length - 1 }),
    ).rejects.toThrow(/limit/i);
    globalThis.fetch = async () => new Response(new Uint8Array(compressed));
    await expect(
      ensureFtsSqlite(online, { compressed: compressed.length - 1 }),
    ).rejects.toThrow(/limit/i);
    await expect(
      ensureFtsSqlite(online, { expanded: raw.length - 1 }),
    ).rejects.toThrow(/limit/i);
    expect(await fs.readdir(ctx.cacheDir)).toEqual(["fixture.sqlite"]);
  });
});
