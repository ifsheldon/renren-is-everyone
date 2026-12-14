import type { SubtitleLanguageInfo } from "./gallery-types";

/**
 * Classify subtitle track language from filename markers and rank bilingual tracks first.
 * Safe for both client and server modules (no Node.js built-ins).
 */
export function detectSubtitleLanguage(filename: string): SubtitleLanguageInfo {
  const lower = filename.toLowerCase();

  const hasChs =
    /(?:^|[._\-[\]\s])(chs|sc|gb|简体)(?:[._\-[\]\s]|$)/.test(lower) ||
    lower.includes("简体");
  const hasCht =
    /(?:^|[._\-[\]\s])(cht|tc|big5|繁體|繁体)(?:[._\-[\]\s]|$)/.test(lower) ||
    lower.includes("繁体") ||
    lower.includes("繁體");
  const hasEng =
    /(?:^|[._\-[\]\s])(eng|en)(?:[._\-[\]\s]|$)/.test(lower) ||
    lower.includes("英文");
  const hasExplicitBilingual =
    lower.includes("双语") ||
    lower.includes("雙語") ||
    lower.includes("中英") ||
    lower.includes("chs.eng") ||
    lower.includes("cht.eng") ||
    lower.includes("chs&eng") ||
    lower.includes("cht&eng") ||
    lower.includes("chi_eng");

  if (hasExplicitBilingual || ((hasChs || hasCht) && hasEng)) {
    return {
      code: "bilingual",
      labelZh: "中英双语",
      labelEn: "Bilingual",
      priority: 0,
    };
  }
  if (hasChs) {
    return {
      code: "chs",
      labelZh: "简体中文",
      labelEn: "Simplified ZH",
      priority: 1,
    };
  }
  if (hasCht) {
    return {
      code: "cht",
      labelZh: "繁体中文",
      labelEn: "Traditional ZH",
      priority: 2,
    };
  }
  if (hasEng) {
    return {
      code: "en",
      labelZh: "英文",
      labelEn: "English",
      priority: 3,
    };
  }
  return {
    code: "other",
    labelZh: "字幕文件",
    labelEn: "Subtitle",
    priority: 4,
  };
}

/**
 * Percent-encode each slash-separated path segment for safe Next.js URLs.
 */
export function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Detect A-Z / 0-9 index bucket directories (e.g. inside tv/ or movies/).
 */
export function isLetterBucketList(names: string[]): boolean {
  if (names.length < 10) {
    return false;
  }
  return names.every((name) => /^(0-9|[A-Z])$/.test(name));
}

/** Binary subtitles have no text representation. */
export function buildFileUrl(
  relativePath: string,
  lang: "en" | "zh" = "en",
): string {
  const route = /\.sup$/i.test(relativePath)
    ? "/api/download"
    : lang === "zh"
      ? "/zh/file"
      : "/file";
  return `${route}/${encodePathSegments(relativePath)}`;
}
