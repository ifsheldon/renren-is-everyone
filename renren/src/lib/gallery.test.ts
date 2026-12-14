import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  detectSubtitleLanguage,
  parseSeasonEpisode,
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
