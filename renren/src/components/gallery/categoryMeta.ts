import { isValidCategory, type WorkCategory } from "@/lib/gallery-types";

export interface CategoryMeta {
  key: WorkCategory;
  labelZh: string;
  labelEn: string;
  colorVar: string;
  bookplateTagEn: string;
  bookplateTagZh: string;
}

export const CATEGORY_META: Record<WorkCategory, CategoryMeta> = {
  tv: {
    key: "tv",
    labelZh: "剧集",
    labelEn: "TV Series",
    colorVar: "var(--gallery-cat-tv)",
    bookplateTagEn: "TV ARCHIVE",
    bookplateTagZh: "剧集档案",
  },
  movies: {
    key: "movies",
    labelZh: "电影",
    labelEn: "Movies",
    colorVar: "var(--gallery-cat-movies)",
    bookplateTagEn: "FEATURE FILM",
    bookplateTagZh: "电影胶片",
  },
  animation: {
    key: "animation",
    labelZh: "动画",
    labelEn: "Animation",
    colorVar: "var(--gallery-cat-animation)",
    bookplateTagEn: "ANIMATION",
    bookplateTagZh: "动画作品",
  },
  documentaries: {
    key: "documentaries",
    labelZh: "纪录片",
    labelEn: "Documentaries",
    colorVar: "var(--gallery-cat-documentaries)",
    bookplateTagEn: "DOCUMENTARY",
    bookplateTagZh: "纪实影像",
  },
  variety: {
    key: "variety",
    labelZh: "综艺",
    labelEn: "Variety",
    colorVar: "var(--gallery-cat-variety)",
    bookplateTagEn: "VARIETY",
    bookplateTagZh: "舞台综艺",
  },
  courses: {
    key: "courses",
    labelZh: "公开课",
    labelEn: "Open Courses",
    colorVar: "var(--gallery-cat-courses)",
    bookplateTagEn: "OPEN COURSE",
    bookplateTagZh: "大学公开课",
  },
};

export function formatSubtitleCount(
  count: number,
  lang: "en" | "zh",
  compact = false,
): string {
  if (lang === "zh") {
    return `${count} 份字幕`;
  }
  if (compact) {
    return count === 1 ? "1 sub" : `${count} subs`;
  }
  return count === 1 ? "1 subtitle" : `${count} subtitles`;
}

export function formatSeasonCount(count: number, lang: "en" | "zh"): string {
  if (lang === "zh") {
    return `${count} 季`;
  }
  return count === 1 ? "1 Season" : `${count} Seasons`;
}

export const SPECIAL_FOLDER_LABELS: Record<string, { zh: string; en: string }> =
  {
    _unidentified_md5: {
      zh: "待归档校验文件",
      en: "Unidentified MD5",
    },
    other: {
      zh: "其他杂项",
      en: "Other Archives",
    },
  };

export function getDirectoryDisplayName(
  segment: string,
  lang: "en" | "zh",
): string {
  if (isValidCategory(segment)) {
    return lang === "zh"
      ? CATEGORY_META[segment].labelZh
      : CATEGORY_META[segment].labelEn;
  }
  const special = SPECIAL_FOLDER_LABELS[segment];
  if (special) {
    return lang === "zh" ? special.zh : special.en;
  }
  return segment;
}
