import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type EpisodeGroup,
  type GalleryDataset,
  type GalleryPageResponse,
  type GallerySortKey,
  type GalleryWork,
  isValidCategory,
  type SeasonGroup,
  type SubtitleFileMeta,
  type WorkCategory,
  type WorkSubtitleTree,
} from "./gallery-types";
import { tradToSimp } from "./normalize";
import { detectSubtitleLanguage } from "./subtitle-meta";

export type {
  EpisodeGroup,
  FeaturedQuote,
  GalleryDataset,
  GalleryPageResponse,
  GallerySortKey,
  GalleryWork,
  SeasonGroup,
  SubtitleFileMeta,
  SubtitleLanguageCode,
  SubtitleLanguageInfo,
  WorkCategory,
  WorkSubtitleTree,
} from "./gallery-types";
export {
  GALLERY_SORT_KEYS,
  isValidCategory,
  WORK_CATEGORIES,
} from "./gallery-types";
export { detectSubtitleLanguage } from "./subtitle-meta";

const DEFAULT_SUBTITLE_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "../subtitle-backup-organized",
);

const DEFAULT_GALLERY_CATALOG_PATH = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "data/gallery-catalog.json",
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
  byKey: Map<string, GalleryWork>;
  byRelPath: Map<string, GalleryWork>;
  byCategory: Record<WorkCategory, GalleryWork[]>;
  categoryCounts: Record<WorkCategory, number>;
  heroPool: GalleryWork[];
  searchHaystacks: string[];
}

let datasetCache: DatasetCache | null = null;

function getSubtitleRoot(customRoot?: string): string {
  return customRoot ?? process.env.SUBTITLE_DIR ?? DEFAULT_SUBTITLE_DIR;
}

function getDatasetPath(): string {
  if (process.env.GALLERY_DATA_PATH) {
    return process.env.GALLERY_DATA_PATH;
  }
  if (
    fsSync.existsSync(/*turbopackIgnore: true*/ DEFAULT_GALLERY_CATALOG_PATH)
  ) {
    return DEFAULT_GALLERY_CATALOG_PATH;
  }
  return DEFAULT_GALLERY_DATA_PATH;
}

function emptyCategoryCounts(): Record<WorkCategory, number> {
  return {
    tv: 0,
    movies: 0,
    animation: 0,
    documentaries: 0,
    variety: 0,
    courses: 0,
  };
}

function emptyCategoryBuckets(): Record<WorkCategory, GalleryWork[]> {
  return {
    tv: [],
    movies: [],
    animation: [],
    documentaries: [],
    variety: [],
    courses: [],
  };
}

function buildDatasetCache(
  filePath: string,
  mtimeMs: number,
  data: GalleryDataset,
): DatasetCache {
  const byKey = new Map<string, GalleryWork>();
  const byRelPath = new Map<string, GalleryWork>();
  const byCategory = emptyCategoryBuckets();
  const categoryCounts = emptyCategoryCounts();
  const featuredHero: GalleryWork[] = [];
  const backdropFallback: GalleryWork[] = [];
  const searchHaystacks: string[] = new Array(data.works.length);

  for (let i = 0; i < data.works.length; i += 1) {
    const w = data.works[i];
    byKey.set(`${w.category}/${w.slug}`, w);
    if (w.relPath) {
      byRelPath.set(w.relPath, w);
    }
    if (isValidCategory(w.category)) {
      byCategory[w.category].push(w);
      categoryCounts[w.category] += 1;
    }
    if (w.backdropPath) {
      if (w.isHeroFeatured && featuredHero.length < 30) {
        featuredHero.push(w);
      } else if (backdropFallback.length < 10) {
        backdropFallback.push(w);
      }
    }
    const raw = [
      w.titleZh,
      w.titleEn,
      w.originalTitle ?? "",
      w.slug,
      ...(w.aliases ?? []),
      ...w.genresZh,
      ...w.genresEn,
    ]
      .join(" ")
      .toLowerCase();
    searchHaystacks[i] = tradToSimp(raw);
  }

  const heroPool =
    featuredHero.length > 0
      ? featuredHero
      : backdropFallback.length > 0
        ? backdropFallback
        : data.works.slice(0, 10);

  return {
    filePath,
    mtimeMs,
    data,
    byKey,
    byRelPath,
    byCategory,
    categoryCounts,
    heroPool,
    searchHaystacks,
  };
}

async function loadDatasetCache(): Promise<DatasetCache> {
  const filePath = getDatasetPath();
  try {
    const stats = await fs.stat(/*turbopackIgnore: true*/ filePath);
    if (
      datasetCache &&
      datasetCache.filePath === filePath &&
      datasetCache.mtimeMs === stats.mtimeMs
    ) {
      return datasetCache;
    }
    const raw = await fs.readFile(/*turbopackIgnore: true*/ filePath, "utf-8");
    const parsed = JSON.parse(raw) as GalleryDataset;
    const built = buildDatasetCache(filePath, stats.mtimeMs, parsed);
    datasetCache = built;
    return built;
  } catch {
    const fallback: GalleryDataset = {
      generatedAt: "",
      totalArchiveWorks: 5810,
      totalArchiveSubtitles: 317940,
      works: [],
    };
    return buildDatasetCache(filePath, 0, fallback);
  }
}

/** Reset cached gallery catalog state cleanly for isolated unit tests. */
export function resetGalleryCacheForTest(): void {
  datasetCache = null;
}

/**
 * Load the local TMDB gallery dataset with mtime invalidation so refreshes apply automatically.
 */
export async function getGalleryDataset(): Promise<GalleryDataset> {
  const cache = await loadDatasetCache();
  return cache.data;
}

export async function getGalleryWork(
  category: string,
  slug: string,
): Promise<GalleryWork | null> {
  if (!isValidCategory(category)) {
    return null;
  }
  const cache = await loadDatasetCache();
  return cache.byKey.get(`${category}/${slug}`) ?? null;
}

/**
 * Select related works prioritizing same category, overlapping genres, and available posters.
 */
export async function getRelatedWorks(
  work: GalleryWork,
  limit = 6,
): Promise<GalleryWork[]> {
  const cache = await loadDatasetCache();
  const targetGenres = new Set(work.genresEn);

  const scoreCandidate = (candidate: GalleryWork): number => {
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
    return score;
  };

  // Prefer scanning the target work's own category first so 5,700+ work catalogs stay fast
  const sameCategory = cache.byCategory[work.category];
  const pool =
    sameCategory.length > limit + 1 ? sameCategory : cache.data.works;

  const scored: { candidate: GalleryWork; score: number }[] = [];
  for (const candidate of pool) {
    if (candidate.id === work.id) continue;
    scored.push({ candidate, score: scoreCandidate(candidate) });
  }

  // Top up from remaining works only when the same-category pool was smaller than limit
  if (scored.length < limit && pool !== cache.data.works) {
    for (const candidate of cache.data.works) {
      if (candidate.id === work.id || candidate.category === work.category) {
        continue;
      }
      scored.push({ candidate, score: scoreCandidate(candidate) });
    }
  }

  scored.sort((a, b) => {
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
  const cache = await loadDatasetCache();
  return cache.byRelPath.get(normalized) ?? null;
}

export interface GalleryQueryParams {
  category?: "all" | WorkCategory;
  q?: string;
  sort?: GallerySortKey;
  seed?: number;
  page?: number;
  pageSize?: number;
}

/** Query paginated gallery works with Traditional->Simplified filtering and deterministic shuffle. */
export async function queryGalleryWorks(
  params: GalleryQueryParams = {},
): Promise<GalleryPageResponse> {
  const cache = await loadDatasetCache();
  const category = params.category ?? "all";
  const sort = params.sort ?? "curated";
  const pageSize = Math.min(Math.max(params.pageSize ?? 48, 1), 96);
  const page = Math.max(params.page ?? 1, 1);
  const needle = tradToSimp((params.q ?? "").trim().toLowerCase());

  let filtered: GalleryWork[];
  if (!needle && category === "all") {
    filtered = cache.data.works;
  } else if (!needle && category !== "all") {
    filtered = cache.byCategory[category];
  } else {
    filtered = [];
    for (let i = 0; i < cache.data.works.length; i += 1) {
      const w = cache.data.works[i];
      if (category !== "all" && w.category !== category) {
        continue;
      }
      if (needle && !cache.searchHaystacks[i].includes(needle)) {
        continue;
      }
      filtered.push(w);
    }
  }

  let ordered = filtered;
  if (sort !== "curated") {
    ordered = [...filtered];
    if (sort === "rating") {
      ordered.sort((a, b) => (b.voteAverage ?? 0) - (a.voteAverage ?? 0));
    } else if (sort === "newest") {
      ordered.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    } else if (sort === "subtitles") {
      ordered.sort((a, b) => b.subtitleCount - a.subtitleCount);
    } else if (sort === "shuffle") {
      const seedInput =
        params.seed !== undefined && Number.isSafeInteger(params.seed)
          ? Math.max(1, params.seed)
          : 1;
      let seed = seedInput * 9301 + 49297;
      for (let i = ordered.length - 1; i > 0; i -= 1) {
        seed = (seed * 16807) % 2147483647;
        const j = seed % (i + 1);
        const temp = ordered[i];
        ordered[i] = ordered[j];
        ordered[j] = temp;
      }
    }
  }

  const total = ordered.length;
  const start = (page - 1) * pageSize;
  const items = ordered.slice(start, start + pageSize);

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: start + items.length < total,
    categoryCounts: cache.categoryCounts,
    totalCatalogWorks: cache.data.works.length,
    totalArchiveWorks: cache.data.totalArchiveWorks,
    totalArchiveSubtitles: cache.data.totalArchiveSubtitles,
  };
}

/** Return initial Hero spotlight pool and first paginated gallery slice for fast SSR. */
export async function getGalleryHomeBootstrap(pageSize = 48): Promise<{
  heroPool: GalleryWork[];
  initialPage: GalleryPageResponse;
}> {
  const cache = await loadDatasetCache();
  const initialPage = await queryGalleryWorks({ page: 1, pageSize });
  return {
    heroPool: cache.heroPool,
    initialPage,
  };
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
