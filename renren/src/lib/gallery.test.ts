import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET as galleryApiGet } from "@/app/api/gallery/route";
import {
  detectSubtitleLanguage,
  getGalleryWork,
  parseSeasonEpisode,
  queryGalleryWorks,
  resetGalleryCacheForTest,
  resolveSafeSubtitlePath,
} from "./gallery";
import { encodePathSegments, isLetterBucketList } from "./subtitle-meta";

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

describe("resolveSafeSubtitlePath", () => {
  test("allows valid nested file and rejects traversal or dotfiles", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "renren-test-"));
    const movieDir = path.join(tmpRoot, "movies", "P", "pulp-fiction-1994");
    fs.mkdirSync(movieDir, { recursive: true });
    const subFile = path.join(movieDir, "sample.ass");
    fs.writeFileSync(subFile, "test");

    try {
      const valid = await resolveSafeSubtitlePath(
        ["movies", "P", "pulp-fiction-1994", "sample.ass"],
        tmpRoot,
      );
      expect(valid).toBe(fs.realpathSync(subFile));

      const dottedFile = path.join(
        movieDir,
        "Breaking.Bad.S03E01.720p.Bluray.DD.5.1.x....ass",
      );
      fs.writeFileSync(dottedFile, "test-dots");
      expect(
        await resolveSafeSubtitlePath(
          [
            "movies",
            "P",
            "pulp-fiction-1994",
            "Breaking.Bad.S03E01.720p.Bluray.DD.5.1.x....ass",
          ],
          tmpRoot,
        ),
      ).toBe(fs.realpathSync(dottedFile));

      expect(await resolveSafeSubtitlePath(["..", ".env"], tmpRoot)).toBeNull();
      expect(await resolveSafeSubtitlePath(["../.env"], tmpRoot)).toBeNull();
      expect(
        await resolveSafeSubtitlePath(["tv", "..", ".env"], tmpRoot),
      ).toBeNull();
      expect(
        await resolveSafeSubtitlePath(["movies", ".DS_Store"], tmpRoot),
      ).toBeNull();
      expect(
        await resolveSafeSubtitlePath(["movies", "P", "missing.srt"], tmpRoot),
      ).toBeNull();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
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

describe("paginated gallery catalog and /api/gallery", () => {
  test("filters, converts Traditional->Simplified queries, sorts, paginates, and rejects invalid API params", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "renren-gal-test-"));
    const catalogPath = path.join(tmpDir, "gallery-catalog.json");
    const prevPath = process.env.GALLERY_DATA_PATH;

    fs.writeFileSync(
      catalogPath,
      JSON.stringify({
        generatedAt: "2026-12-14T00:00:00Z",
        totalArchiveWorks: 3,
        totalArchiveSubtitles: 420,
        works: [
          {
            id: "tv/breaking-bad",
            category: "tv",
            slug: "breaking-bad",
            relPath: "tv/B/breaking-bad",
            titleZh: "绝命毒师",
            titleEn: "Breaking Bad",
            originalTitle: "Breaking Bad",
            aliases: ["制毒师"],
            year: 2008,
            genresZh: ["犯罪"],
            genresEn: ["Crime"],
            originCountries: ["US"],
            overviewZh: null,
            overviewEn: null,
            posterPath: "/poster-bb.jpg",
            backdropPath: "/back-bb.jpg",
            voteAverage: 9.5,
            seasonCount: 5,
            subtitleCount: 250,
            fetchedAt: "2026-12-14T00:00:00Z",
          },
          {
            id: "movies/pulp-fiction-1994",
            category: "movies",
            slug: "pulp-fiction-1994",
            relPath: "movies/P/pulp-fiction-1994",
            titleZh: "低俗小说",
            titleEn: "Pulp Fiction",
            year: 1994,
            genresZh: ["剧情"],
            genresEn: ["Drama"],
            originCountries: ["US"],
            overviewZh: null,
            overviewEn: null,
            posterPath: "/poster-pf.jpg",
            backdropPath: null,
            voteAverage: 8.9,
            seasonCount: 1,
            subtitleCount: 10,
            fetchedAt: "2026-12-14T00:00:00Z",
          },
          {
            id: "tv/friends",
            category: "tv",
            slug: "friends",
            relPath: "tv/F/friends",
            titleZh: "老友记",
            titleEn: "Friends",
            year: 1994,
            genresZh: ["喜剧"],
            genresEn: ["Comedy"],
            originCountries: ["US"],
            overviewZh: null,
            overviewEn: null,
            posterPath: null,
            backdropPath: null,
            voteAverage: 8.4,
            seasonCount: 10,
            subtitleCount: 160,
            fetchedAt: "2026-12-14T00:00:00Z",
          },
        ],
      }),
      "utf-8",
    );

    try {
      resetGalleryCacheForTest();
      process.env.GALLERY_DATA_PATH = catalogPath;

      const found = await getGalleryWork("tv", "breaking-bad");
      expect(found?.titleEn).toBe("Breaking Bad");

      const page1 = await queryGalleryWorks({ page: 1, pageSize: 2 });
      expect(page1.total).toBe(3);
      expect(page1.hasMore).toBe(true);
      expect(page1.items.map((w) => w.slug)).toEqual([
        "breaking-bad",
        "pulp-fiction-1994",
      ]);

      const chtQuery = await queryGalleryWorks({ q: "絕命毒師" });
      expect(chtQuery.total).toBe(1);
      expect(chtQuery.items[0]?.slug).toBe("breaking-bad");

      const tvBySubs = await queryGalleryWorks({
        category: "tv",
        sort: "subtitles",
      });
      expect(tvBySubs.items.map((w) => w.slug)).toEqual([
        "breaking-bad",
        "friends",
      ]);

      const shuffleA = await queryGalleryWorks({ sort: "shuffle", seed: 7 });
      const shuffleB = await queryGalleryWorks({ sort: "shuffle", seed: 7 });
      expect(shuffleA.items.map((w) => w.id)).toEqual(
        shuffleB.items.map((w) => w.id),
      );

      const okResp = await galleryApiGet(
        new Request("http://localhost/api/gallery?category=movies&sort=rating"),
      );
      expect(okResp.status).toBe(200);
      expect(okResp.headers.get("cache-control")).toContain("s-maxage=3600");

      const badCat = await galleryApiGet(
        new Request("http://localhost/api/gallery?category=invalid"),
      );
      expect(badCat.status).toBe(400);

      const badPage = await galleryApiGet(
        new Request("http://localhost/api/gallery?page=0"),
      );
      expect(badPage.status).toBe(400);
    } finally {
      resetGalleryCacheForTest();
      if (prevPath === undefined) {
        delete process.env.GALLERY_DATA_PATH;
      } else {
        process.env.GALLERY_DATA_PATH = prevPath;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
