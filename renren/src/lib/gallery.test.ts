import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { GET as galleryApiGet } from "@/app/api/gallery/route";
import { closeIndex } from "./database";
import {
  detectSubtitleLanguage,
  findGalleryWorkByRelPath,
  getGalleryWork,
  getWorkSubtitleTree,
  parseSeasonEpisode,
  queryGalleryWorks,
  resetGalleryCacheForTest,
} from "./gallery";
import type {
  GalleryDataset,
  GalleryWork,
  WorkCategory,
} from "./gallery-types";
import { encodePathSegments, isLetterBucketList } from "./subtitle-meta";
import { parseArchivePath } from "./subtitle-path";

function temporaryDirectory() {
  const root = path.resolve("../.search-work");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "gallery-test-"));
}

describe("detectSubtitleLanguage", () => {
  test("prioritizes explicit bilingual tracks", () => {
    const info = detectSubtitleLanguage(
      "Pulp.Fiction.1994.720p.HDTV.x264-THOR.chs.eng.ass",
    );
    expect(info.code).toBe("bilingual");
    expect(info.priority).toBe(0);
    expect(info.labelZh).toBe("中英双语");
  });

  test("recognizes simplified, traditional, and English tracks", () => {
    expect(detectSubtitleLanguage("Breaking.Bad.S01E01.chs.srt").code).toBe(
      "chs",
    );
    expect(detectSubtitleLanguage("Breaking.Bad.S01E01.cht.ass").code).toBe(
      "cht",
    );
    expect(detectSubtitleLanguage("Breaking.Bad.S01E01.eng.srt").code).toBe(
      "en",
    );
    expect(detectSubtitleLanguage("episode.01.vtt").code).toBe("other");
  });
});

describe("parseSeasonEpisode", () => {
  test("extracts season directory and episode number", () => {
    const parsed = parseSeasonEpisode(
      "season-04/Breaking.Bad.S04E06.720p.ass",
      "tv",
    );
    expect(parsed.seasonKey).toBe("S04");
    expect(parsed.seasonNumber).toBe(4);
    expect(parsed.episodeKey).toBe("E06");
    expect(parsed.episodeNumber).toBe(6);
  });

  test("handles 1x02 notation and movie defaults", () => {
    const tvParsed = parseSeasonEpisode("Friends.1x09.chs.srt", "tv");
    expect(tvParsed.seasonKey).toBe("S01");
    expect(tvParsed.episodeKey).toBe("E09");

    const movieParsed = parseSeasonEpisode(
      "Pulp.Fiction.1994.chs.eng.ass",
      "movies",
    );
    expect(movieParsed.seasonKey).toBe("Movie");
    expect(movieParsed.episodeKey).toBe("Feature");
  });

  test("handles open course lecture numbers", () => {
    const courseParsed = parseSeasonEpisode(
      "03.Justice.Harvard.chs.srt",
      "courses",
    );
    expect(courseParsed.episodeKey).toBe("L03");
    expect(courseParsed.episodeNumber).toBe(3);
  });
});

describe("subtitle-meta helpers", () => {
  test("detects A-Z and 0-9 letter bucket directories", () => {
    expect(
      isLetterBucketList(["0-9", "A", "B", "C", "D", "E", "F", "G", "H", "I"]),
    ).toBe(true);
    expect(isLetterBucketList(["season-01", "season-02"])).toBe(false);
    expect(isLetterBucketList(["A", "B", "C"])).toBe(false);
  });

  test("encodes each segment safely", () => {
    expect(encodePathSegments("tv/B/breaking bad/ep 1.ass")).toBe(
      "tv/B/breaking%20bad/ep%201.ass",
    );
  });
});

function release(
  category: WorkCategory,
  folder: string,
  slug: string,
  year: number,
  subtitleCount: number,
  seasonCount = 0,
): GalleryWork {
  const id = parseArchivePath([category, ...folder.split("/")]);
  if (!id) throw new Error("Bad fixture directory");
  return {
    id,
    category,
    relPath: id,
    slug,
    year,
    subtitleCount,
    seasonCount,
    titleZh: slug === "breaking-bad" ? "绝命毒师" : slug,
    titleEn: slug,
    genresEn: [],
    genresZh: [],
    originCountries: [],
    overviewEn: null,
    overviewZh: null,
    posterPath: null,
    backdropPath: null,
    voteAverage: null,
    fetchedAt: "2026-12-15T00:00:00Z",
  };
}

const series = release("tv", "B/breaking-bad", "breaking-bad", 2008, 3, 1);
const first = release("movies", "L/collection/1994-lion", "lion-1994", 1994, 2);
const second = release(
  "movies",
  "L/collection/2019-lion",
  "lion-2019",
  2019,
  1,
);
const course = release("courses", "intro", "intro", 2020, 1);

async function withGallery(
  run: (catalog: GalleryDataset, file: string, dbPath: string) => Promise<void>,
) {
  const root = temporaryDirectory();
  const file = path.join(root, "gallery-catalog.json");
  const dbPath = path.join(root, "subtitles.sqlite");
  const previousCatalog = process.env.GALLERY_DATA_PATH;
  const previousDb = process.env.SUBTITLE_DB_PATH;
  const catalog = {
    snapshotId: "a".repeat(64),
    generatedAt: "2026-12-15T00:00:00Z",
    totalArchiveWorks: 4,
    totalArchiveSubtitles: 8,
    works: [series, first, second, course],
  };
  const db = new Database(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
      CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE releases(release_id TEXT PRIMARY KEY,category TEXT,route_slug TEXT);
      CREATE TABLE files(id TEXT PRIMARY KEY,path TEXT,release_id TEXT,season INTEGER,episode INTEGER,ext TEXT,size_bytes INTEGER);
    `);
    db.run("INSERT INTO metadata VALUES ('snapshot_id',?)", catalog.snapshotId);
    for (const work of catalog.works)
      db.run(
        "INSERT INTO releases VALUES (?,?,?)",
        work.id,
        work.category,
        work.slug,
      );
    function subtitle(
      id: string,
      release: GalleryWork | null,
      relative: string,
      season: number | null = null,
      episode: number | null = null,
    ) {
      db.run(
        "INSERT INTO files VALUES (?,?,?,?,?,?,?)",
        id,
        `${release?.id ?? "other"}/${relative}`,
        release?.id ?? null,
        season,
        episode,
        path.extname(relative),
        12,
      );
    }
    subtitle("A", first, "feature.ass");
    subtitle("B", first, "image.sup");
    subtitle("C", second, "feature.ass");
    subtitle("D", series, "episode.202.english.srt", 2, 2);
    subtitle("E", series, "misleading.S01E06.ass", 2, 2);
    subtitle("F", series, "special.S04E01.ass", 0, 1);
    subtitle("G", course, "03.intro.srt");
    subtitle("H", null, "loose.srt");
    db.close();
    fs.writeFileSync(file, JSON.stringify(catalog));
    process.env.GALLERY_DATA_PATH = file;
    process.env.SUBTITLE_DB_PATH = dbPath;
    await run(catalog, file, dbPath);
  } finally {
    resetGalleryCacheForTest();
    closeIndex();
    if (previousCatalog === undefined) delete process.env.GALLERY_DATA_PATH;
    else process.env.GALLERY_DATA_PATH = previousCatalog;
    if (previousDb === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = previousDb;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("indexed gallery", () => {
  test("a release owns only its own files, including download-only tracks", () =>
    withGallery(async () => {
      const film = await getGalleryWork("movies", "lion-1994");
      if (!film) throw new Error("Missing release");
      const tree = await getWorkSubtitleTree(film);
      expect(tree.totalFiles).toBe(2);
      expect(
        tree.seasons
          .flatMap((s) => s.episodes.flatMap((e) => e.files.map((f) => f.id)))
          .sort(),
      ).toEqual(["A", "B"]);
      expect((await findGalleryWorkByRelPath(second.id))?.slug).toBe(
        "lion-2019",
      );
      expect(await findGalleryWorkByRelPath("movies/L/collection")).toBeNull();
      expect(await getGalleryWork("movies", "lion")).toBeNull();
    }));

  test("indexed episodes override filenames, season zero stays separate, unnumbered lectures use their filename", () =>
    withGallery(async () => {
      const tv = await getGalleryWork("tv", "breaking-bad");
      const intro = await getGalleryWork("courses", "intro");
      if (!tv || !intro) throw new Error("Missing TV or course");
      const tree = await getWorkSubtitleTree(tv);
      expect(tv.seasonCount).toBe(1);
      expect(tree.seasons.map((s) => s.seasonKey)).toEqual(["S02", "S00"]);
      expect(tree.seasons[0].episodes[0].episodeNumber).toBe(2);
      expect(tree.seasons[0].episodes[0].files.map((f) => f.id).sort()).toEqual(
        ["D", "E"],
      );
      expect(tree.seasons[1].labelEn).toBe("Specials");
      expect(tree.seasons[1].episodes[0].files[0].id).toBe("F");
      expect(
        (await getWorkSubtitleTree(intro)).seasons[0].episodes[0].episodeKey,
      ).toBe("L03");
    }));

  test("normalizes Traditional Chinese, sorts, paginates and validates API parameters", () =>
    withGallery(async () => {
      const page = await queryGalleryWorks({ pageSize: 2 });
      expect(page.hasMore).toBe(true);
      expect(page.totalArchiveSubtitles).toBe(8);
      expect(page.items.map((w) => w.slug)).toEqual([
        "breaking-bad",
        "lion-1994",
      ]);
      expect(
        (await queryGalleryWorks({ q: "絕命毒師" })).items.map((w) => w.id),
      ).toEqual([series.id]);
      expect(
        (
          await queryGalleryWorks({ category: "movies", sort: "newest" })
        ).items.map((w) => w.year),
      ).toEqual([2019, 1994]);
      const shuffle = async () =>
        (await queryGalleryWorks({ sort: "shuffle", seed: 7 })).items.map(
          (w) => w.id,
        );
      expect(await shuffle()).toEqual(await shuffle());
      const get = (qs: string) =>
        galleryApiGet(new Request(`http://localhost/api/gallery?${qs}`));
      const response = await get("category=movies&sort=rating");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("s-maxage=3600");
      expect((await get("page=0")).status).toBe(400);
      expect((await get("category=invalid")).status).toBe(400);
    }));

  test("missing, malformed, partial, or inconsistent catalogs never produce cacheable results", () =>
    withGallery(async (catalog, file) => {
      const get = () =>
        galleryApiGet(new Request("http://localhost/api/gallery"));
      expect((await get()).status).toBe(200);
      for (const invalid of [
        "{",
        { ...catalog, snapshotId: "other" },
        { ...catalog, totalArchiveSubtitles: 7 },
        { ...catalog, works: [series] },
        { ...catalog, works: [series, first, first, course] },
        {
          ...catalog,
          works: [series, first, { ...second, slug: first.slug }, course],
        },
        {
          ...catalog,
          works: [
            series,
            { ...first, relPath: "movies/L/collection" },
            second,
            course,
          ],
        },
        {
          ...catalog,
          works: [{ ...series, seasonCount: 2 }, first, second, course],
        },
        {
          ...catalog,
          works: [series, { ...first, subtitleCount: 1 }, second, course],
        },
        {
          ...catalog,
          works: [{ ...series, genresZh: "bad" }, first, second, course],
        },
        {
          ...catalog,
          works: [
            series,
            {
              ...first,
              featuredQuote: {
                zh: "台词",
                en: "quote",
                sourceFile: `${second.id}/feature.ass`,
              },
            },
            second,
            course,
          ],
        },
        null,
      ]) {
        if (invalid === null) fs.unlinkSync(file);
        else
          fs.writeFileSync(
            file,
            typeof invalid === "string" ? invalid : JSON.stringify(invalid),
          );
        const response = await get();
        expect(response.status).toBe(503);
        expect(response.headers.get("cache-control")).toBe("no-store");
      }
    }));

  test("a database swap invalidates the cached gallery even when JSON is unchanged", () =>
    withGallery(async (_catalog, _file, dbPath) => {
      const get = () =>
        galleryApiGet(new Request("http://localhost/api/gallery"));
      expect((await get()).status).toBe(200);
      const next = `${dbPath}.new`;
      fs.copyFileSync(dbPath, next);
      const replacement = new Database(next);
      replacement.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;");
      replacement.run("UPDATE metadata SET value = 'different'");
      replacement.close();
      fs.renameSync(next, dbPath);
      expect((await get()).status).toBe(503);
    }));
});
test("stale page requests fail uncached and only explicit development pilots may omit releases", () =>
  withGallery(async (catalog, file) => {
    const get = (suffix = "") =>
      galleryApiGet(new Request(`http://localhost/api/gallery${suffix}`));
    const stale = await get("?snapshot=earlier");
    expect(stale.status).toBe(503);
    expect(stale.headers.get("cache-control")).toBe("no-store");
    const pilot = path.join(path.dirname(file), "gallery-pilot.json");
    fs.writeFileSync(pilot, JSON.stringify({ ...catalog, works: [series] }));
    fs.unlinkSync(file);
    expect((await get()).status).toBe(503);
    process.env.GALLERY_DATA_PATH = pilot;
    const response = await get();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.total).toBe(1);
    expect(data.snapshotId).toBe(catalog.snapshotId);
  }));

test("English and Chinese pages render current totals, release links, and localized outages", () =>
  withGallery(async (_catalog, file) => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { DirectoryPageView } = await import(
      "@/components/DirectoryPageView"
    );
    for (const [lang, home, detail, search] of [
      [
        "en",
        await import("@/app/page"),
        await import("@/app/gallery/[category]/[slug]/page"),
        await import("@/app/search/page"),
      ],
      [
        "zh",
        await import("@/app/zh/page"),
        await import("@/app/zh/gallery/[category]/[slug]/page"),
        await import("@/app/zh/search/page"),
      ],
    ] as const) {
      const root = renderToStaticMarkup(
        await DirectoryPageView({ files: [], lang }),
      );
      const hits = renderToStaticMarkup(
        await search.default({ searchParams: Promise.resolve({}) }),
      );
      for (const html of [root, hits]) {
        expect(html).toContain(lang === "en" ? "4 releases" : "4 部作品");
        expect(html).toContain(lang === "en" ? "8 subtitles" : "8 份字幕");
      }
      const nested = renderToStaticMarkup(
        await DirectoryPageView({
          files: [],
          lang,
          currentPath: first.id,
          segments: first.id.split("/"),
        }),
      );
      expect(nested).toContain(
        `href="${lang === "en" ? "" : "/zh"}/gallery/movies/lion-1994"`,
      );
      const backup = fs.readFileSync(file);
      fs.unlinkSync(file);
      const missing =
        lang === "en" ? "Gallery temporarily unavailable" : "画廊暂时不可用";
      expect(renderToStaticMarkup(await home.default())).toContain(missing);
      const params = Promise.resolve({ category: "movies", slug: "lion-1994" });
      expect(renderToStaticMarkup(await detail.default({ params }))).toContain(
        missing,
      );
      expect((await detail.generateMetadata({ params })).title).toContain(
        missing,
      );
      fs.writeFileSync(file, backup);
    }
  }));

test("the gallery and its category pages link to distinct releases in both languages before hydration", () =>
  withGallery(async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { galleryHome, workMetadata } = await import(
      "@/components/gallery/GalleryPages"
    );
    const { categoryListing, categoryMetadata } = await import(
      "@/components/gallery/CategoryListing"
    );
    for (const lang of ["en", "zh"] as const) {
      const path = lang === "zh" ? "/zh/gallery/movies" : "/gallery/movies";
      const home = renderToStaticMarkup(await galleryHome(lang));
      expect(home).toContain(`href="${path}"`);
      const props = {
        params: Promise.resolve({ category: "movies" }),
        searchParams: Promise.resolve({}),
      };
      const body = renderToStaticMarkup(await categoryListing(props, lang));
      const m = await categoryMetadata(props, lang);
      expect(String(m.alternates?.canonical)).toBe(
        `https://renren.alittlemagic.studio${path}`,
      );
      for (const movie of [first, second]) {
        expect(body).toContain(`href="${path}/${movie.slug}"`);
        const detail = await workMetadata(
          { params: Promise.resolve({ category: "movies", slug: movie.slug }) },
          lang,
        );
        expect(String(detail.alternates?.canonical)).toBe(
          `https://renren.alittlemagic.studio${path}/${movie.slug}`,
        );
        expect(detail.title).toContain(String(movie.year));
        expect(detail.description).toContain(String(movie.subtitleCount));
      }
      for (const page of ["2", "0", "01", "1e2", ["1", "2"]]) {
        const invalid = { ...props, searchParams: Promise.resolve({ page }) };
        await expect(categoryListing(invalid, lang)).rejects.toThrow("404");
      }
    }
  }));
