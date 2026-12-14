import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  CACHE_APP_NAME,
  CATALOG_FILENAME,
  cleanCache,
  confirmAction,
  FTS_FILENAME,
  getCacheStatus,
  resolveCacheDir,
} from "./cache.js";
import { ensureCatalogParquet, ensureFtsSqlite } from "./download.js";
import { searchQuotesSqlite } from "./fts.js";
import {
  escapeFts5Phrase,
  normalizeForSearch,
  tradToSimp,
} from "./normalize.js";
import { DatasetRef, DEFAULT_HF_REPO, SnapshotRef } from "./snapshot.js";

const cli = path.join(import.meta.dirname, "index.ts");
const fixtures = path.join(import.meta.dirname, "fixtures");

test("invalid CLI arguments fail before opening the cache or making even a HEAD request", async () => {
  const tmp = await fs.mkdtemp(path.join(process.cwd(), ".invalid-cli-"));
  try {
    const preload = path.join(tmp, "network.ts");
    const cache = path.join(tmp, "missing");
    await fs.writeFile(
      preload,
      `globalThis.fetch=async()=>{console.error("NETWORK CALLED");throw Error("blocked")};`,
    );
    for (const args of [
      ["search", "Dark", "--season", "-1"],
      ["search", "Dark", "--limit", "0"],
      ["search", "Dark", "--episode", "1.5"],
      ["search", "Dark", "--year", ""],
      ["search", "Dark", "--script", "oops"],
      ["search", "Dark", "--offline", "--refresh"],
      ["search", "   "],
      ["quote", "Danger", "--limit", "0"],
      ["quote", "Danger", "--limit", "26"],
      ["quote", "  "],
      ["fetch", "abcd"],
      ["fetch", "../file.srt"],
      ["--repo", "a/../b", "pull", "--fts"],
      ["--revision", "../main", "pull", "--catalog"],
      ["clean", "--fts", "--catalog"],
    ]) {
      const result = spawnSync(
        process.execPath,
        [
          "--preload",
          preload,
          cli,
          "--allow-download",
          "--cache-dir",
          cache,
          ...args,
        ],
        { encoding: "utf8" },
      );
      expect(result.status).toBe(1);
      expect(result.stderr.includes("NETWORK CALLED")).toBe(false);
      expect(result.stderr.includes("Offline mode")).toBe(false);
      expect(result.stdout).toBe("");
    }
    expect(await fs.readdir(tmp)).toEqual(["network.ts"]);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("combined online pull returns just one JSON value with final status and downloaded paths", async () => {
  const tmp = await fs.mkdtemp(path.join(process.cwd(), ".online-cli-"));
  try {
    const preload = path.join(tmp, "network.ts");
    await fs.writeFile(
      preload,
      `globalThis.fetch=async (input,init)=> init?.method==="HEAD" ? new Response(null) : new Response(Bun.file(${JSON.stringify(path.join(fixtures, CATALOG_FILENAME))}));`,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--preload",
        preload,
        cli,
        "--allow-download",
        "--cache-dir",
        tmp,
        "--revision",
        "a".repeat(40),
        "--json",
        "pull",
        "--status",
        "--catalog",
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.downloaded).toEqual([
      path.join(report.status.cacheDir, CATALOG_FILENAME),
    ]);
    expect(report.reused).toEqual([]);
    expect(report.status.files[0].name).toBe(CATALOG_FILENAME);
    expect(report.status.source.commit).toBe("a".repeat(40));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

describe("normalize", () => {
  test("converts Traditional Chinese and folds European diacritics", () => {
    expect(tradToSimp("絕命毒師")).toBe("绝命毒师");
    expect(tradToSimp("凜冬將至")).toBe("凛冬将至");
    expect(normalizeForSearch("阿波羅13號")).toBe("阿波罗13号");
    expect(normalizeForSearch("Unsere Mütter")).toBe("unsere mutter");
    expect(normalizeForSearch("Le Bureau des Légendes")).toBe(
      "le bureau des legendes",
    );
  });

  test("neutralizes FTS5 operators and wildcards inside literal double quotes", () => {
    expect(escapeFts5Phrase('hello "world" OR a*')).toBe(
      '"hello ""world"" OR a*"',
    );
    expect(escapeFts5Phrase("  絕命毒師  ")).toBe('"绝命毒师"');
  });
});

describe("cache directory, gating, and cleanup", () => {
  test("resolveCacheDir strictly ends with renren-sub-search", () => {
    const prev = process.env.RENREN_SUB_SEARCH_CACHE;
    delete process.env.RENREN_SUB_SEARCH_CACHE;
    try {
      const resolved = resolveCacheDir();
      expect(path.basename(resolved)).toBe(CACHE_APP_NAME);
      expect(path.basename(resolved)).toBe("renren-sub-search");
    } finally {
      if (prev !== undefined) {
        process.env.RENREN_SUB_SEARCH_CACHE = prev;
      }
    }
  });

  test("confirmAction aborts in non-TTY unless yes=true", async () => {
    if (!process.stdin.isTTY) {
      await expect(
        confirmAction({
          actionLabel: "download catalog.parquet",
          target: "https://example.com/catalog.parquet",
          sizeBytes: 1024,
          yes: false,
        }),
      ).rejects.toThrow(/non-interactive mode/i);
    }
    const allowed = await confirmAction({
      actionLabel: "download catalog.parquet",
      target: "https://example.com/catalog.parquet",
      sizeBytes: 1024,
      yes: true,
    });
    expect(allowed).toBe(true);
  });

  test("cleanCache supports selective and full cleanup and removes empty dir", async () => {
    const tmpBase = await fs.mkdtemp(path.join(process.cwd(), "renren-cache-"));
    const cacheDir = path.join(tmpBase, CACHE_APP_NAME);
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(path.join(cacheDir, CATALOG_FILENAME), "parquet-bytes");
    await fs.writeFile(path.join(cacheDir, FTS_FILENAME), "sqlite-bytes");
    await fs.writeFile(path.join(cacheDir, `${FTS_FILENAME}.zst.part`), "part");

    try {
      const catOnly = await cleanCache(cacheDir, {
        catalogOnly: true,
        ftsOnly: false,
        yes: true,
      });
      expect(catOnly.removedFiles.length).toBe(1);
      expect(catOnly.removedDir).toBe(false);

      const statusAfterCat = await getCacheStatus(cacheDir);
      expect(statusAfterCat.files.map((f) => f.name)).toEqual([
        FTS_FILENAME,
        `${FTS_FILENAME}.zst.part`,
      ]);

      const rest = await cleanCache(cacheDir, {
        catalogOnly: false,
        ftsOnly: true,
        yes: true,
      });
      expect(rest.removedFiles.length).toBe(2);
      expect(rest.removedDir).toBe(true);

      const finalStatus = await getCacheStatus(cacheDir);
      expect(finalStatus.exists).toBe(false);
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });
});

describe("download URLs and offline/confirmation gates", () => {
  test("only resolved commit URLs can be used to download files", () => {
    const ref = new DatasetRef();
    expect(ref.requestedRef).toBe("main");
    const commit = "a".repeat(40);
    expect(new SnapshotRef(ref, commit).url("catalog.parquet").href).toBe(
      `https://huggingface.co/datasets/${DEFAULT_HF_REPO}/resolve/${commit}/catalog.parquet`,
    );
    expect(() => new SnapshotRef(ref, "main")).toThrow(/commit/);
    for (const repo of ["../x", "a/b?repo", "a/b/../c"]) {
      expect(() => new DatasetRef(repo)).toThrow(/owner\/name/);
    }
    for (const revision of ["../x", "/main", "main?other", ""]) {
      expect(() => new DatasetRef(DEFAULT_HF_REPO, revision)).toThrow(
        /revision/,
      );
    }
  });
  test("offline mode rejects missing catalog and FTS sqlite without network", async () => {
    const tmpBase = await fs.mkdtemp(
      path.join(process.cwd(), "renren-offline-"),
    );
    const ctx = {
      source: { kind: "local" as const },
      cacheDir: tmpBase,
      yes: true,
      offline: true,
      refresh: false,
    };
    try {
      await expect(ensureCatalogParquet(ctx)).rejects.toThrow(/Offline mode/i);
      await expect(ensureFtsSqlite(ctx)).rejects.toThrow(/Offline mode/i);
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });
});

describe("SQLite FTS5 quote search", () => {
  test("matches Traditional->Simplified Chinese, English phrases, short LIKE fallback, and safe operator escaping", async () => {
    const tmpDir = await fs.mkdtemp(path.join(process.cwd(), "renren-fts-"));
    const dbPath = path.join(tmpDir, "dialogue_fts.sqlite");

    const db = new Database(dbPath);
    db.exec(`
      PRAGMA synchronous = OFF;
      CREATE TABLE works (
        work_id INTEGER PRIMARY KEY,
        category TEXT NOT NULL,
        slug TEXT NOT NULL,
        title_en TEXT NOT NULL,
        title_zh TEXT NOT NULL,
        year INTEGER,
        season INTEGER,
        episode INTEGER,
        rep_file_id TEXT,
        release_id TEXT
      );
      CREATE TABLE files (
      work_id INTEGER,
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        category TEXT NOT NULL,
        slug TEXT NOT NULL,
        year INTEGER,
        season INTEGER,
        episode INTEGER,
        lang TEXT NOT NULL,
        zh_script TEXT NOT NULL,
        ext TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        line_count INTEGER NOT NULL
      );
      CREATE VIRTUAL TABLE dialogue_fts USING fts5(
        work_id UNINDEXED,
        title_en,
        title_zh,
        dialogue,
        tokenize='trigram'
      );
    `);

    db.run(
      `INSERT INTO works (work_id, category, slug, title_en, title_zh, year, season, episode, rep_file_id)
       VALUES (1, 'tv', 'breaking-bad', 'Breaking Bad', '绝命毒师', 2008, 4, 6, 'f1')`,
    );
    db.run(
      `INSERT INTO files (work_id, id, path, category, slug, year, season, episode, lang, zh_script, ext, size_bytes, line_count)
       VALUES (1, 'f1', 'tv/B/breaking-bad/season-04/breaking-bad.S04E06.ass', 'tv', 'breaking-bad', 2008, 4, 6, 'zh-en', 'chs', '.ass', 42000, 620)`,
    );
    db.run(
      `INSERT INTO dialogue_fts (work_id, title_en, title_zh, dialogue)
       VALUES (1, 'Breaking Bad', '绝命毒师', '我不是身处危险之中，我就是危险本身。I am the one who knocks!')`,
    );
    db.close();

    try {
      await fs.copyFile(
        path.join(fixtures, CATALOG_FILENAME),
        path.join(tmpDir, CATALOG_FILENAME),
      );
      const result = spawnSync(
        process.execPath,
        [
          cli,
          "--offline",
          "--cache-dir",
          tmpDir,
          "--json",
          "pull",
          "--status",
          "--catalog",
          "--fts",
        ],
        { encoding: "utf8" },
      );
      expect(result.status).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report.downloaded).toEqual([]);
      expect(report.reused).toEqual([
        path.join(tmpDir, CATALOG_FILENAME),
        dbPath,
      ]);
      expect(report.status.source.kind).toBe("local");
      expect(report.status.files.length).toBe(2);
      const zhHits = await searchQuotesSqlite(dbPath, "危險本身", 5);
      expect(zhHits.length).toBe(1);
      expect(zhHits[0].slug).toBe("breaking-bad");
      expect(zhHits[0].files[0].id).toBe("f1");

      const enHits = await searchQuotesSqlite(dbPath, "one who knocks", 5);
      expect(enHits.length).toBe(1);

      // 2-char Chinese falls back to LIKE safely
      const shortHits = await searchQuotesSqlite(dbPath, "危險", 5);
      expect(shortHits.length).toBe(1);

      // Malicious FTS5 boolean/wildcard operators must behave as literal text (0 hits, no syntax error)
      const injHits = await searchQuotesSqlite(dbPath, "knocks OR *", 5);
      expect(injHits.length).toBe(0);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
