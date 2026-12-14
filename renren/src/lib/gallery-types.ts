import type { ArchivePath } from "./subtitle-path";

export type WorkCategory =
  "tv" | "movies" | "animation" | "documentaries" | "variety" | "courses";

export const WORK_CATEGORIES: readonly WorkCategory[] = [
  "tv",
  "movies",
  "animation",
  "documentaries",
  "variety",
  "courses",
];

export function isValidCategory(value: string): value is WorkCategory {
  return (WORK_CATEGORIES as readonly string[]).includes(value);
}

export interface FeaturedQuote {
  zh: string;
  en: string;
  sourceFile: string;
  locator?: string;
}

export interface GalleryWork {
  id: string;
  category: WorkCategory;
  slug: string;
  relPath: ArchivePath;
  titleZh: string;
  titleEn: string;
  originalTitle?: string | null;
  aliases?: string[];
  year: number | null;
  endYear?: number | null;
  genresZh: string[];
  genresEn: string[];
  originCountries: string[];
  overviewZh: string | null;
  overviewEn: string | null;
  tagline?: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  voteAverage: number | null;
  tmdbType?: "movie" | "tv" | null;
  tmdbId?: number | null;
  imdbId?: string | null;
  seasonCount: number;
  subtitleCount: number;
  isHeroFeatured?: boolean;
  featuredQuote?: FeaturedQuote | null;
  fetchedAt: string;
}

export interface GalleryDataset {
  snapshotId: string;
  generatedAt: string;
  totalArchiveWorks: number;
  totalArchiveSubtitles: number;
  works: GalleryWork[];
}

export const GALLERY_SORT_KEYS = [
  "curated",
  "rating",
  "newest",
  "subtitles",
  "shuffle",
] as const;

export type GallerySortKey = (typeof GALLERY_SORT_KEYS)[number];

export interface GalleryPageResponse {
  snapshotId: string;
  items: GalleryWork[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  categoryCounts: Record<WorkCategory, number>;
  totalCatalogWorks: number;
  totalArchiveWorks: number;
  totalArchiveSubtitles: number;
}

export type SubtitleLanguageCode = "bilingual" | "chs" | "cht" | "en" | "other";

export interface SubtitleLanguageInfo {
  code: SubtitleLanguageCode;
  labelZh: string;
  labelEn: string;
  priority: number;
}

export interface SubtitleFileMeta {
  id: string;
  name: string;
  relPath: ArchivePath;
  ext: string;
  langCode: SubtitleLanguageCode;
  langLabelZh: string;
  langLabelEn: string;
  priority: number;
  sizeBytes: number;
}

export interface EpisodeGroup {
  episodeKey: string;
  episodeNumber: number | null;
  labelZh: string;
  labelEn: string;
  files: SubtitleFileMeta[];
}

export interface SeasonGroup {
  seasonKey: string;
  seasonNumber: number | null;
  labelZh: string;
  labelEn: string;
  fileCount: number;
  episodes: EpisodeGroup[];
}

export interface WorkSubtitleTree {
  totalFiles: number;
  seasons: SeasonGroup[];
}
