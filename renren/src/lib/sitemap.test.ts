import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GET as sitemapIndexGet } from "@/app/sitemap.xml/route";
import { GET as sitemapShardGet } from "@/app/sitemaps/[name]/route";
import { resetSearchStateForTest } from "./search";
import {
  escapeXml,
  getFilesSitemapXml,
  parseSitemapChunkName,
} from "./sitemap";

async function createSitemapFixtures(): Promise<{
  tmpDir: string;
  dbPath: string;
  galleryPath: string;
}> {
  const tmpDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "renren-sitemap-test-"),
  );
  const dbPath = path.join(tmpDir, "subtitles.sqlite");
  const galleryPath = path.join(tmpDir, "gallery-pilot.json");

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO metadata VALUES ('snapshot_id','fixture');
    CREATE TABLE releases(release_id TEXT PRIMARY KEY,category TEXT,route_slug TEXT);
    INSERT INTO releases VALUES ('tv/B/breaking-bad','tv','breaking-bad');
    CREATE TABLE files (
      release_id TEXT,
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      category TEXT NOT NULL,
      slug TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_zh TEXT NOT NULL,
      year INTEGER,
      season INTEGER,
      episode INTEGER,
      lang TEXT NOT NULL,
      zh_script TEXT NOT NULL,
      ext TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      line_count INTEGER NOT NULL,
      work_id INTEGER
    );
  `);
  db.run(
    `INSERT INTO files (id, path, category, slug, title_en, title_zh, year, season, episode, lang, zh_script, ext, size_bytes, line_count, work_id)
     VALUES
     ('f1', 'tv/B/breaking-bad/season-03/Breaking.Bad.S03E01.720p.x....简体&英文.ass', 'tv', 'breaking-bad', 'Breaking Bad', '绝命毒师', 2008, 3, 1, 'zh-en', 'chs', '.ass', 4200, 200, 1),
     ('f2', 'movies/F/foo/bar 100%.srt', 'movies', 'foo', 'Foo', '测试', 2020, NULL, NULL, 'en', 'none', '.srt', 1000, 50, 2),
     ('f3', 'movies/B/bluray/movie.sup', 'movies', 'bluray', 'BluRay', '蓝光', 2021, NULL, NULL, 'zh', 'chs', '.sup', 1024, 0, 3)`,
  );
  db.run("UPDATE files SET release_id='tv/B/breaking-bad' WHERE id='f1'");
  db.close();

  await fs.writeFile(
    galleryPath,
    JSON.stringify({
      generatedAt: "2026-12-14T00:00:00Z",
      snapshotId: "fixture",
      totalArchiveWorks: 1,
      totalArchiveSubtitles: 3,
      works: [
        {
          id: "tv/B/breaking-bad",
          relPath: "tv/B/breaking-bad",
          fetchedAt: "2026-12-14",
          originCountries: [],
          category: "tv",
          slug: "breaking-bad",
          titleEn: "Breaking Bad",
          titleZh: "绝命毒师",
          year: 2008,
          tagline: null,
          overviewZh: null,
          overviewEn: null,
          genresZh: [],
          genresEn: [],
          posterPath: null,
          backdropPath: null,
          voteAverage: 9.5,
          tmdbId: 1396,
          subtitleCount: 1,
          seasonCount: 1,
          featuredQuote: null,
        },
      ],
    }),
    "utf-8",
  );

  return { tmpDir, dbPath, galleryPath };
}

describe("sitemap helpers", () => {
  test("escapeXml escapes all XML special characters", () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe(
      "a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;",
    );
  });

  test("parseSitemapChunkName validates core and numbered shards strictly", () => {
    expect(parseSitemapChunkName("sitemap-core.xml")).toEqual({ kind: "core" });
    expect(parseSitemapChunkName("sitemap-files-1.xml")).toEqual({
      kind: "files",
      index: 1,
    });
    expect(parseSitemapChunkName("sitemap-files-12.xml")).toEqual({
      kind: "files",
      index: 12,
    });
    expect(parseSitemapChunkName("sitemap-files-0.xml")).toBeNull();
    expect(parseSitemapChunkName("sitemap-files-01.xml")).toBeNull();
    expect(parseSitemapChunkName("../sitemap-core.xml")).toBeNull();
    expect(parseSitemapChunkName("sitemap-1.xml")).toBeNull();
  });
});

describe("dynamic sitemap route handlers", () => {
  test("serves sitemap index, core sitemap, and SQLite file shards with proper escaping", async () => {
    const prevDb = process.env.SUBTITLE_DB_PATH;
    const prevGallery = process.env.GALLERY_DATA_PATH;
    const { tmpDir, dbPath, galleryPath } = await createSitemapFixtures();

    try {
      resetSearchStateForTest();
      process.env.SUBTITLE_DB_PATH = dbPath;
      process.env.GALLERY_DATA_PATH = galleryPath;

      const indexResp = await sitemapIndexGet();
      expect(indexResp.status).toBe(200);
      expect(indexResp.headers.get("content-type")).toContain(
        "application/xml",
      );
      expect(indexResp.headers.get("cache-control")).toContain(
        "s-maxage=604800",
      );
      const indexXml = await indexResp.text();
      // Every child must sit at the site root so it can cover unrelated URL trees.
      expect(
        Array.from(indexXml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]),
      ).toEqual([
        "https://renren.alittlemagic.studio/sitemap-core.xml",
        "https://renren.alittlemagic.studio/sitemap-files-1.xml",
      ]);

      const coreResp = await sitemapShardGet(new Request("http://localhost"), {
        params: Promise.resolve({ name: "sitemap-core.xml" }),
      });
      expect(coreResp.status).toBe(200);
      const coreXml = await coreResp.text();
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/zh</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/directory</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/search</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/zh/search</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/file/tv</loc>",
      );
      for (const prefix of ["", "/zh"]) {
        const base = `https://renren.alittlemagic.studio${prefix}/gallery`;
        expect(coreXml).toContain(`<loc>${base}/tv</loc>`);
        expect(coreXml.includes(`<loc>${base}/tv?page=`)).toBe(false);
        expect(coreXml.includes(`<loc>${base}/movies</loc>`)).toBe(false);
      }
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/gallery/tv/breaking-bad</loc>",
      );
      expect(coreXml).toContain(
        "<loc>https://renren.alittlemagic.studio/zh/gallery/tv/breaking-bad</loc>",
      );

      const shardResp = await sitemapShardGet(new Request("http://localhost"), {
        params: Promise.resolve({ name: "sitemap-files-1.xml" }),
      });
      expect(shardResp.status).toBe(200);
      const shardXml = await shardResp.text();
      expect(shardXml).toContain(
        "Breaking.Bad.S03E01.720p.x....%E7%AE%80%E4%BD%93%26%E8%8B%B1%E6%96%87.ass",
      );
      expect(shardXml).toContain("bar%20100%25.srt");
      expect(shardXml.includes("movie.sup")).toBe(false);

      const outOfRange = await sitemapShardGet(
        new Request("http://localhost"),
        {
          params: Promise.resolve({ name: "sitemap-files-99.xml" }),
        },
      );
      expect(outOfRange.status).toBe(404);

      const badName = await sitemapShardGet(new Request("http://localhost"), {
        params: Promise.resolve({ name: "invalid.xml" }),
      });
      expect(badName.status).toBe(404);
      await fs.writeFile(galleryPath, "{}");
      const missing = await sitemapShardGet(new Request("http://localhost"), {
        params: Promise.resolve({ name: "sitemap-core.xml" }),
      });
      expect(missing.status).toBe(503);
      expect(missing.headers.get("cache-control")).toBe("no-store");
    } finally {
      resetSearchStateForTest();
      if (prevDb === undefined) {
        delete process.env.SUBTITLE_DB_PATH;
      } else {
        process.env.SUBTITLE_DB_PATH = prevDb;
      }
      if (prevGallery === undefined) {
        delete process.env.GALLERY_DATA_PATH;
      } else {
        process.env.GALLERY_DATA_PATH = prevGallery;
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("degrades sitemap index gracefully and returns 503 on file shards when SQLite is missing", async () => {
    const prevDb = process.env.SUBTITLE_DB_PATH;
    try {
      resetSearchStateForTest();
      process.env.SUBTITLE_DB_PATH = "/nonexistent/missing-subtitles.sqlite";

      const indexResp = await sitemapIndexGet();
      expect(indexResp.status).toBe(200);
      expect(indexResp.headers.get("cache-control")).toBe("no-store");
      const indexXml = await indexResp.text();
      expect(indexXml).toContain("sitemap-core.xml");
      expect(indexXml.includes("sitemap-files-1.xml")).toBe(false);

      const shardResp = await sitemapShardGet(new Request("http://localhost"), {
        params: Promise.resolve({ name: "sitemap-files-1.xml" }),
      });
      expect(shardResp.status).toBe(503);
      expect(shardResp.headers.get("cache-control")).toBe("no-store");
    } finally {
      resetSearchStateForTest();
      if (prevDb === undefined) {
        delete process.env.SUBTITLE_DB_PATH;
      } else {
        process.env.SUBTITLE_DB_PATH = prevDb;
      }
    }
  });
});

test("replacing an index with equal mtime invalidates sitemap data", async () => {
  const { tmpDir, dbPath } = await createSitemapFixtures();
  const previous = process.env.SUBTITLE_DB_PATH;
  try {
    process.env.SUBTITLE_DB_PATH = dbPath;
    const stamp = new Date(1700000000000);
    await fs.utimes(dbPath, stamp, stamp);
    expect(await getFilesSitemapXml(4, 1)).toBeNull();
    const replacement = path.join(tmpDir, "new.sqlite");
    await fs.copyFile(dbPath, replacement);
    const db = new Database(replacement);
    db.run(
      "INSERT INTO files SELECT NULL,'f4','tv/new.srt',category,slug,title_en,title_zh,year,season,episode,lang,zh_script,ext,size_bytes,line_count,work_id FROM files WHERE id='f1'",
    );
    db.close();
    await fs.utimes(replacement, stamp, stamp);
    await fs.rename(replacement, dbPath);
    expect(await getFilesSitemapXml(4, 1)).toContain("tv/new.srt");
  } finally {
    resetSearchStateForTest();
    if (previous === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = previous;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
