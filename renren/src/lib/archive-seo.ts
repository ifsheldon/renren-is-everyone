import { createHash } from "node:crypto";
import type { Metadata } from "next";
import { getDirectoryDisplayName } from "@/components/gallery/categoryMeta";
import { getReadOnlyDbWithMeta, SearchIndexUnavailableError } from "./database";
import { type Locale, type PagePath, pageMetadata } from "./site";
import { encodePathSegments } from "./subtitle-meta";
import {
  type ArchivePath,
  parseArchivePath,
  resolveEntry,
} from "./subtitle-path";

type Track = {
  title_en: string;
  title_zh: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  lang: string;
  zh_script: string | null;
};

/** The catalog indexes the SHA-256 path prefix. Also check the path itself to reject stale or colliding IDs. */
async function indexedTrack(relative: ArchivePath) {
  const id = createHash("sha256").update(relative).digest("hex").slice(0, 16);
  try {
    const { db } = await getReadOnlyDbWithMeta();
    return db
      .query<Track>(
        "SELECT title_en, title_zh, year, season, episode, lang, zh_script FROM files WHERE id = ? AND path = ?",
      )
      .get(id, relative);
  } catch (error) {
    // Reading a subtitle only requires the archive. An unavailable or
    // unreadable SQLite index should cost us only the extra title details.
    if (
      error instanceof SearchIndexUnavailableError ||
      (error instanceof Error && error.name === "SQLiteError")
    )
      return null;
    throw error;
  }
}

function trackLanguage(track: Track, lang: Locale) {
  if (!/^[a-z]{2}(?:-[a-z]{2})?$/.test(track.lang)) return "";
  const names = new Intl.DisplayNames(lang, {
    type: "language",
    fallback: "none",
  });
  return track.lang
    .split("-")
    .map((code) => {
      if (code === "zh") {
        if (track.zh_script === "chs") return names.of("zh-Hans");
        if (track.zh_script === "cht") return names.of("zh-Hant");
      }
      return names.of(code);
    })
    .filter(Boolean)
    .join(" / ");
}

function trackTitle(track: Track, lang: Locale) {
  const name =
    lang === "zh"
      ? track.title_zh || track.title_en
      : track.title_en || track.title_zh;
  const year = track.year == null ? "" : ` (${track.year})`;
  const season =
    track.season == null ? "" : `S${String(track.season).padStart(2, "0")}`;
  const episode =
    track.episode == null ? "" : `E${String(track.episode).padStart(2, "0")}`;
  return [name + year, season + episode].filter(Boolean).join(" ");
}

/** Next supplies decoded metadata params. Never decode a literal percent sign twice. */
export async function archiveMetadata(
  segments: readonly string[],
  lang: Locale,
): Promise<Metadata> {
  const relative = parseArchivePath(segments);
  const entry = relative && (await resolveEntry(relative));
  if (!entry || entry.kind === "binary") return { robots: { index: false } };
  const path: PagePath = `/file/${encodePathSegments(entry.relative)}`;
  if (entry.kind === "directory") {
    const label = segments
      .map((segment, i) =>
        i === 0 ? getDirectoryDisplayName(segment, lang) : segment,
      )
      .join(" / ");
    return lang === "zh"
      ? pageMetadata(
          lang,
          path,
          `${label} 字幕目录`,
          `浏览${label}目录，在线阅读或下载原始字幕文件。`,
        )
      : pageMetadata(
          lang,
          path,
          `${label} subtitle directory`,
          `Browse the ${label} directory to read or download original subtitle files.`,
        );
  }
  const name = segments[segments.length - 1];
  const track = await indexedTrack(entry.relative);
  if (!track)
    return lang === "zh"
      ? pageMetadata(
          lang,
          path,
          `${name} 字幕`,
          `在线阅读或下载原始字幕文件 ${name}。`,
        )
      : pageMetadata(
          lang,
          path,
          `${name} subtitles`,
          `Read or download the original subtitle file ${name}.`,
        );
  const work = trackTitle(track, lang);
  const format = name.slice(name.lastIndexOf(".") + 1).toUpperCase();
  const variant = [trackLanguage(track, lang), format]
    .filter(Boolean)
    .join(" ");
  return lang === "zh"
    ? pageMetadata(
        lang,
        path,
        `${work} · ${variant} 字幕`,
        `在线阅读《${work}》的${variant} 字幕，或下载原文件 ${name}。`,
      )
    : pageMetadata(
        lang,
        path,
        `${work} · ${variant} subtitles`,
        `Read ${variant} subtitles for ${work} or download the original file ${name}.`,
      );
}

export function archiveBreadcrumbs(segments: readonly string[], lang: Locale) {
  const items: { name: string; path: PagePath }[] = [
    { name: lang === "zh" ? "目录" : "Directory", path: "/directory" },
  ];
  for (const [i, segment] of segments.entries()) {
    items.push({
      name: i === 0 ? getDirectoryDisplayName(segment, lang) : segment,
      path: `/file/${encodePathSegments(segments.slice(0, i + 1).join("/"))}`,
    });
  }
  return items;
}
