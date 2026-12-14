import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import {
  fetchSubtitleByEntry,
  findCatalogEntry,
  searchCatalogParquet,
} from "./catalog.js";

import { DatasetRef, SnapshotRef } from "./snapshot.js";

// Tiny synthetic Parquet files mirror the archive's UTF-8 and binary columns.
const cacheDir = path.join(import.meta.dirname, "fixtures");
const catalog = path.join(cacheDir, "catalog.parquet");
const offline = {
  source: { kind: "local" as const },
  cacheDir,
  offline: true,
  yes: false,
  refresh: false,
};

describe("Parquet catalog and fetch", () => {
  test("complete variants precede marked fragments and templates across row groups before limiting", async () => {
    for (const query of ["Drama", "戏剧", "dram", "Serie"]) {
      const hits = await searchCatalogParquet(catalog, {
        query,
        season: 1,
        limit: 1,
      });
      expect(hits.map((h) => h.path)).toEqual(["tv/drama/Drama.srt"]);
    }
    const all = await searchCatalogParquet(catalog, {
      query: "Drama",
      limit: 5,
    });
    expect(all.map((h) => h.path)).toEqual([
      "tv/drama/Drama.srt",
      "tv/drama/Drama.ass",
      "tv/drama/Drama.blank-timeline.srt",
      "tv/drama/Drama.broadcast-fragment.srt",
      "tv/drama/Drama.fragment.ass",
    ]);
    const english = await searchCatalogParquet(catalog, {
      query: "Drama",
      script: "none",
      limit: 1,
    });
    expect(english[0].path).toBe("tv/drama/Drama.ass");
  });

  test("canonical titles beat aliases, prefixes and unidentified files before applying the limit", async () => {
    const hits = await searchCatalogParquet(catalog, {
      query: "dark",
      limit: 4,
    });
    expect(hits.map((row) => row.path)).toEqual([
      "tv/dark/Dark.x....srt",
      "tv/dark/Dark.sup",
      "tv/dark/unknown.srt",
      "tv/darker/intro.srt",
    ]);
    const alias = await searchCatalogParquet(catalog, {
      query: "黑暗",
      limit: 1,
    });
    expect(alias[0].slug).toBe("dark");
  });

  test("title projections retain filters and expand to filenames when the limit exceeds exact hits", async () => {
    const options = { query: "dark", season: 1, episode: 1 };
    const exact = await searchCatalogParquet(catalog, { ...options, limit: 1 });
    expect(exact.map((row) => row.path)).toEqual(["tv/dark/Dark.x....srt"]);
    const expanded = await searchCatalogParquet(catalog, {
      ...options,
      limit: 3,
    });
    expect(expanded.map((row) => row.path)).toEqual([
      "tv/dark/Dark.x....srt",
      "tv/dark/Dark.sup",
      "tv/darker/intro.srt",
    ]);
    const mixed = await searchCatalogParquet(catalog, {
      query: "dark INTRO",
      limit: 1,
    });
    expect(mixed[0].path).toBe("tv/darker/intro.srt");
  });

  test("lookups by path and ID preserve the BOM, CRLF and arbitrary .sup bytes", async () => {
    const text = await findCatalogEntry(catalog, "tv/dark/Dark.x....srt");
    if (!text) throw new Error("Missing text subtitle");
    expect((await fetchSubtitleByEntry(text, offline)).textContent).toBe(
      "\ufeff1\r\n00:00:01,000 --> 00:00:02,000\r\n你好\r\n",
    );
    const sup = await findCatalogEntry(catalog, "tv/dark/Dark.sup");
    if (!sup) throw new Error("Missing binary subtitle");
    const byId = await findCatalogEntry(catalog, sup.id);
    if (!byId) throw new Error("Missing ID");
    const binary = await fetchSubtitleByEntry(byId, offline);
    expect(Array.from(binary.binaryBytes ?? [])).toEqual([
      0x50, 0x47, 0, 255, 254, 128, 1, 224, 0,
    ]);
  });

  test("ambiguous digest prefixes require a longer match", async () => {
    const intro = await findCatalogEntry(catalog, "tv/darker/intro.srt");
    if (!intro) throw new Error("Missing subtitle");
    await expect(
      findCatalogEntry(catalog, intro.sha256.slice(0, 8)),
    ).rejects.toThrow(/ambiguous/i);
    const byDigest = await findCatalogEntry(catalog, intro.sha256.slice(0, 16));
    expect(byDigest?.path).toBe(intro.path);
  });

  test("stale shard coordinates and corrupted payloads cannot return the wrong subtitle", async () => {
    const entry = await findCatalogEntry(catalog, "tv/dark/Dark.x....srt");
    if (!entry) throw new Error("Missing subtitle");
    await expect(
      fetchSubtitleByEntry({ ...entry, row_in_shard: 0 }, offline),
    ).rejects.toThrow(/ID mismatch/i);
    await expect(
      fetchSubtitleByEntry({ ...entry, sha256: "0".repeat(64) }, offline),
    ).rejects.toThrow(/SHA-256 mismatch/i);
  });

  test("remote fetch refuses a server that ignores Range instead of reading a whole shard", async () => {
    const entry = await findCatalogEntry(catalog, "tv/dark/Dark.x....srt");
    if (!entry) throw new Error("Missing subtitle");
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (_, init) => {
        if (init?.method === "HEAD") {
          return new Response(null, {
            headers: { "Content-Length": "10000000" },
          });
        }
        expect(new Headers(init?.headers).has("range")).toBe(true);
        return new Response("full shard", { status: 200 });
      };
      await expect(
        fetchSubtitleByEntry(entry, {
          ...offline,
          cacheDir: path.join(cacheDir, "missing"),
          source: new SnapshotRef(new DatasetRef(), "a".repeat(40)),
          offline: false,
          yes: true,
        }),
      ).rejects.toThrow(/HTTP Range/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("shards cannot escape the cache or follow symlinks", async () => {
    const entry = await findCatalogEntry(catalog, "tv/dark/Dark.x....srt");
    if (!entry) throw new Error("Missing subtitle");
    const tmp = await fs.mkdtemp(path.join(process.cwd(), ".catalog-test-"));
    const ctx = { ...offline, cacheDir: tmp };
    try {
      for (const shard of [
        "../src/fixtures/data/tv-D.parquet",
        "/data/tv-D.parquet",
        "data/../data/tv-D.parquet",
        "data/tv-D.parquet?x",
        "data\\tv-D.parquet",
      ]) {
        await expect(
          fetchSubtitleByEntry({ ...entry, shard }, ctx),
        ).rejects.toThrow(/invalid shard/i);
      }
      await fs.symlink(
        path.join(cacheDir, "data"),
        path.join(tmp, "data"),
        "dir",
      );
      await expect(fetchSubtitleByEntry(entry, ctx)).rejects.toThrow(
        /symlink/i,
      );
      await fs.unlink(path.join(tmp, "data"));
      await fs.mkdir(path.join(tmp, "data"));
      await fs.symlink(
        path.join(cacheDir, entry.shard),
        path.join(tmp, entry.shard),
      );
      await expect(fetchSubtitleByEntry(entry, ctx)).rejects.toThrow(
        /symlink/i,
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
