import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type EpisodeGroup,
  type GalleryDataset,
  type GalleryWork,
  isValidCategory,
  type SeasonGroup,
  type SubtitleFileMeta,
  type WorkCategory,
  type WorkSubtitleTree,
} from "./gallery-types";
import { detectSubtitleLanguage } from "./subtitle-meta";

export type {
  EpisodeGroup,
  FeaturedQuote,
  GalleryDataset,
  GalleryWork,
  SeasonGroup,
  SubtitleFileMeta,
  SubtitleLanguageCode,
  SubtitleLanguageInfo,
  WorkCategory,
  WorkSubtitleTree,
} from "./gallery-types";
export { isValidCategory, WORK_CATEGORIES } from "./gallery-types";
export { detectSubtitleLanguage } from "./subtitle-meta";

const DEFAULT_SUBTITLE_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "../subtitle-backup-organized",
);

const DEFAULT_GALLERY_DATA_PATH = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "data/gallery-pilot.json",
);

const SUBTITLE_EXTENSIONS = new Set([".ass", ".srt", ".ssa", ".sub", ".vtt"]);

interface DatasetCache {
  filePath: string;
  mtimeMs: number;
  data: GalleryDataset;
}

let datasetCache: DatasetCache | null = null;

function getSubtitleRoot(customRoot?: string): string {
  return customRoot ?? process.env.SUBTITLE_DIR ?? DEFAULT_SUBTITLE_DIR;
}

function getDatasetPath(): string {
  return process.env.GALLERY_DATA_PATH ?? DEFAULT_GALLERY_DATA_PATH;
}

/**
 * Load the local TMDB pilot dataset with mtime invalidation so refreshes apply automatically.
 */
export async function getGalleryDataset(): Promise<GalleryDataset> {
  const filePath = getDatasetPath();
  try {
    const stats = await fs.stat(filePath);
    if (
      datasetCache &&
      datasetCache.filePath === filePath &&
      datasetCache.mtimeMs === stats.mtimeMs
    ) {
      return datasetCache.data;
    }
    const raw = await fs.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as GalleryDataset;
    datasetCache = {
      filePath,
      mtimeMs: stats.mtimeMs,
      data: parsed,
    };
    return parsed;
  } catch {
    return {
      generatedAt: "",
      totalArchiveWorks: 5810,
      totalArchiveSubtitles: 317906,
      works: [],
    };
  }
}

export async function getGalleryWork(
  category: string,
  slug: string,
): Promise<GalleryWork | null> {
  if (!isValidCategory(category)) {
    return null;
  }
  const dataset = await getGalleryDataset();
  return (
    dataset.works.find(
      (work) => work.category === category && work.slug === slug,
    ) ?? null
  );
}

/**
 * Select related works prioritizing same category, overlapping genres, and available posters.
 */
export async function getRelatedWorks(
  work: GalleryWork,
  limit = 6,
): Promise<GalleryWork[]> {
  const dataset = await getGalleryDataset();
  const targetGenres = new Set(work.genresEn);

  const scored = dataset.works
    .filter((candidate) => candidate.id !== work.id)
    .map((candidate) => {
      let score = 0;
      if (candidate.category === work.category) score += 10;
      if (candidate.posterPath) score += 3;
      for (const genre of candidate.genresEn) {
        if (targetGenres.has(genre)) score += 2;
      }
      if (
        work.year !== null &&
        candidate.year !== null &&
        Math.abs(work.year - candidate.year) <= 5
      ) {
        score += 1;
      }
      return { candidate, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.candidate.voteAverage ?? 0) - (a.candidate.voteAverage ?? 0);
    });

  return scored.slice(0, limit).map((item) => item.candidate);
}

/**
 * Look up a Gallery work matching a directory path relative to SUBTITLE_DIR.
 */
export async function findGalleryWorkByRelPath(
  relPath: string,
): Promise<GalleryWork | null> {
  const normalized = relPath.replace(/^\/+|\/+$/g, "");
  if (!normalized) {
    return null;
  }
  const dataset = await getGalleryDataset();
  return dataset.works.find((work) => work.relPath === normalized) ?? null;
}

/**
 * Extract normalized season and episode/lecture identifiers from a work-relative path.
 */
export function parseSeasonEpisode(
  relPathFromWork: string,
  category: WorkCategory,
): {
  seasonKey: string;
  seasonNumber: number | null;
  episodeKey: string;
  episodeNumber: number | null;
} {
  const parts = relPathFromWork.split("/").filter(Boolean);
  const filename = parts[parts.length - 1] ?? "";

  let seasonNumber: number | null = null;
  for (const segment of parts.slice(0, -1)) {
    const dirMatch = segment.match(/^(?:season|series|s)[-_\s.]*(\d{1,2})$/i);
    if (dirMatch) {
      seasonNumber = Number.parseInt(dirMatch[1], 10);
      break;
    }
  }

  let episodeNumber: number | null = null;

  // Match S01E02 or S1E12
  const sxeMatch = filename.match(/(?:^|[^a-z0-9])S(\d{1,2})E(\d{1,3})/i);
  if (sxeMatch) {
    if (seasonNumber === null) {
      seasonNumber = Number.parseInt(sxeMatch[1], 10);
    }
    episodeNumber = Number.parseInt(sxeMatch[2], 10);
  }

  // Match 1x02 format
  if (episodeNumber === null) {
    const xMatch = filename.match(
      /(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?:[^0-9]|$)/i,
    );
    if (xMatch) {
      if (seasonNumber === null) {
        seasonNumber = Number.parseInt(xMatch[1], 10);
      }
      episodeNumber = Number.parseInt(xMatch[2], 10);
    }
  }

  // Match standalone EP03 / E03 / Lecture 01 / Part 02
  if (episodeNumber === null) {
    const epMatch = filename.match(
      /(?:^|[._\-\s])(?:EP|E|Lecture|Lec|Part|Session)[._\-\s]*(\d{1,3})(?:[._\-\s]|$)/i,
    );
    if (epMatch) {
      episodeNumber = Number.parseInt(epMatch[1], 10);
    }
  }

  // For courses without explicit "Lecture N", look for leading number like "01.intro.srt"
  if (episodeNumber === null && category === "courses") {
    const leadNum = filename.match(/^(?:L|Lec)?0*(\d{1,3})(?:[._\-\s])/i);
    if (leadNum) {
      episodeNumber = Number.parseInt(leadNum[1], 10);
    }
  }

  const isMovie = category === "movies";
  const seasonKey =
    seasonNumber !== null
      ? `S${String(seasonNumber).padStart(2, "0")}`
      : isMovie
        ? "Movie"
        : "Others";

  let episodeKey = "General";
  if (episodeNumber !== null) {
    episodeKey =
      category === "courses"
        ? `L${String(episodeNumber).padStart(2, "0")}`
        : `E${String(episodeNumber).padStart(2, "0")}`;
  } else if (isMovie) {
    episodeKey = "Feature";
  } else if (/special|ova|extra|making|behind/i.test(relPathFromWork)) {
    episodeKey = "Special";
  }

  return {
    seasonKey,
    seasonNumber,
    episodeKey,
    episodeNumber,
  };
}

/**
 * Reject empty segments, explicit traversal dots ("." / ".."), path separators, NULs, and dotfiles.
 * Allows legitimate consecutive dots inside a filename (e.g. "x....ass").
 */
export function isUnsafePathSegment(segment: string): boolean {
  return (
    !segment ||
    segment === "." ||
    segment === ".." ||
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("\0") ||
    segment.startsWith(".") ||
    segment === ".DS_Store"
  );
}

/**
 * Safely resolve URL path segments inside the subtitle root, blocking traversal and symlinks.
 */
export async function resolveSafeSubtitlePath(
  segments: string[],
  customRoot?: string,
): Promise<string | null> {
  if (segments.length === 0) {
    return null;
  }

  for (const segment of segments) {
    if (isUnsafePathSegment(segment)) {
      return null;
    }
  }

  const rootDir = path.resolve(getSubtitleRoot(customRoot));
  const candidate = path.resolve(rootDir, ...segments);
  if (candidate !== rootDir && !candidate.startsWith(`${rootDir}${path.sep}`)) {
    return null;
  }

  try {
    const realRoot = fsSync.realpathSync(rootDir);
    const realTarget = await fs.realpath(candidate);
    if (
      realTarget !== realRoot &&
      !realTarget.startsWith(`${realRoot}${path.sep}`)
    ) {
      return null;
    }
    return realTarget;
  } catch {
    return null;
  }
}

/**
 * Walk a work directory and organize all subtitle files by season and episode/lecture.
 */
export async function getWorkSubtitleTree(
  work: GalleryWork,
  customRoot?: string,
): Promise<WorkSubtitleTree> {
  const rootDir = path.resolve(getSubtitleRoot(customRoot));
  const workDir = path.resolve(rootDir, work.relPath);
  if (workDir !== rootDir && !workDir.startsWith(`${rootDir}${path.sep}`)) {
    return { totalFiles: 0, seasons: [] };
  }

  const rawFiles: {
    relFromWork: string;
    meta: SubtitleFileMeta;
  }[] = [];

  async function walk(currentDir: string, prefixRel: string): Promise<void> {
    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === ".DS_Store") {
        continue;
      }
      const nextRel = prefixRel ? `${prefixRel}/${entry.name}` : entry.name;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, nextRel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUBTITLE_EXTENSIONS.has(ext) && work.category !== "courses") {
          continue;
        }
        try {
          const stat = await fs.stat(fullPath);
          const langInfo = detectSubtitleLanguage(entry.name);
          rawFiles.push({
            relFromWork: nextRel,
            meta: {
              name: entry.name,
              relPath: `${work.relPath}/${nextRel}`,
              ext: ext.replace(/^\./, "").toUpperCase() || "FILE",
              langCode: langInfo.code,
              langLabelZh: langInfo.labelZh,
              langLabelEn: langInfo.labelEn,
              priority: langInfo.priority,
              sizeBytes: stat.size,
            },
          });
        } catch {
          // Ignore unreadable individual file entries
        }
      }
    }
  }

  await walk(workDir, "");

  const seasonMap = new Map<
    string,
    {
      seasonNumber: number | null;
      episodes: Map<
        string,
        {
          episodeNumber: number | null;
          files: SubtitleFileMeta[];
        }
      >;
    }
  >();

  for (const item of rawFiles) {
    const parsed = parseSeasonEpisode(item.relFromWork, work.category);
    let seasonBucket = seasonMap.get(parsed.seasonKey);
    if (!seasonBucket) {
      seasonBucket = {
        seasonNumber: parsed.seasonNumber,
        episodes: new Map(),
      };
      seasonMap.set(parsed.seasonKey, seasonBucket);
    }
    let episodeBucket = seasonBucket.episodes.get(parsed.episodeKey);
    if (!episodeBucket) {
      episodeBucket = {
        episodeNumber: parsed.episodeNumber,
        files: [],
      };
      seasonBucket.episodes.set(parsed.episodeKey, episodeBucket);
    }
    episodeBucket.files.push(item.meta);
  }

  const seasons: SeasonGroup[] = [];
  for (const [seasonKey, bucket] of seasonMap.entries()) {
    const episodes: EpisodeGroup[] = [];
    let fileCount = 0;

    for (const [episodeKey, epBucket] of bucket.episodes.entries()) {
      epBucket.files.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.name.localeCompare(b.name);
      });
      fileCount += epBucket.files.length;

      let labelZh = episodeKey;
      let labelEn = episodeKey;
      if (epBucket.episodeNumber !== null) {
        if (work.category === "courses") {
          labelZh = `第 ${epBucket.episodeNumber} 讲`;
          labelEn = `Lecture ${epBucket.episodeNumber}`;
        } else {
          labelZh = `第 ${epBucket.episodeNumber} 集`;
          labelEn = `Episode ${epBucket.episodeNumber}`;
        }
      } else if (episodeKey === "Feature") {
        labelZh = "正片字幕";
        labelEn = "Feature Film Subtitles";
      } else if (episodeKey === "Special") {
        labelZh = "特别篇 / 花絮";
        labelEn = "Specials & Extras";
      } else {
        labelZh = "全部字幕文件";
        labelEn = "Subtitle Files";
      }

      episodes.push({
        episodeKey,
        episodeNumber: epBucket.episodeNumber,
        labelZh,
        labelEn,
        files: epBucket.files,
      });
    }

    episodes.sort((a, b) => {
      if (a.episodeNumber !== null && b.episodeNumber !== null) {
        return a.episodeNumber - b.episodeNumber;
      }
      if (a.episodeNumber !== null) return -1;
      if (b.episodeNumber !== null) return 1;
      return a.episodeKey.localeCompare(b.episodeKey);
    });

    let labelZh = seasonKey;
    let labelEn = seasonKey;
    if (bucket.seasonNumber !== null) {
      labelZh = `第 ${bucket.seasonNumber} 季`;
      labelEn = `Season ${bucket.seasonNumber}`;
    } else if (seasonKey === "Movie") {
      labelZh = "电影正片";
      labelEn = "Feature Film";
    } else if (work.category === "courses") {
      labelZh = "课程讲次";
      labelEn = "Lectures";
    } else {
      labelZh = seasonMap.size === 1 ? "正片与收录字幕" : "其他 / 合集";
      labelEn = seasonMap.size === 1 ? "Subtitles" : "Others & Packs";
    }

    seasons.push({
      seasonKey,
      seasonNumber: bucket.seasonNumber,
      labelZh,
      labelEn,
      fileCount,
      episodes,
    });
  }

  seasons.sort((a, b) => {
    if (a.seasonNumber !== null && b.seasonNumber !== null) {
      return a.seasonNumber - b.seasonNumber;
    }
    if (a.seasonNumber !== null) return -1;
    if (b.seasonNumber !== null) return 1;
    return a.seasonKey.localeCompare(b.seasonKey);
  });

  return {
    totalFiles: rawFiles.length,
    seasons,
  };
}
