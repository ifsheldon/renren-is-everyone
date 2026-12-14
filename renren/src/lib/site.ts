import type { Metadata } from "next";

export const SITE_ORIGIN = "https://renren.alittlemagic.studio";
export const SITE_NAME = "RenRen is Everyone";
export const LOCALE_HEADER = "x-renren-locale";
export type Locale = "en" | "zh";
export type PagePath = `/${string}`;

/** Callers supply only the encoded, locale-independent path. Never trust the request Host. */
export function pageUrl(lang: Locale, path: PagePath): URL {
  const suffix = lang === "en" ? path : path === "/" ? "/zh" : `/zh${path}`;
  return new URL(SITE_ORIGIN + suffix);
}

export function pageMetadata(
  lang: Locale,
  path: PagePath,
  heading: string,
  description: string,
  image?: URL,
): Metadata {
  // Next treats URL objects in alternates as bases and substitutes the current pathname.
  // Pass the final href strings so each translation keeps its own path.
  const en = pageUrl("en", path).href;
  const zh = pageUrl("zh", path).href;
  const canonical = lang === "zh" ? zh : en;
  const title = `${heading} | ${SITE_NAME}`;
  const images = image ? [{ url: image, alt: heading }] : undefined;
  return {
    title,
    description,
    alternates: {
      canonical,
      languages: { en, "zh-Hans": zh, "x-default": en },
    },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      url: canonical,
      locale: lang === "zh" ? "zh_CN" : "en_US",
      alternateLocale: lang === "zh" ? "en_US" : "zh_CN",
      title,
      description,
      images,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title,
      description,
      images,
    },
  };
}

/** Index the search form, without publishing queries in page titles or previews. */
export function searchMetadata(
  lang: Locale,
  params: Record<string, string | string[] | undefined>,
): Metadata {
  const title =
    lang === "zh" ? "片名与台词搜索" : "Search subtitles and dialogue";
  if (
    ["q", "mode", "lang", "category"].some((key) => Object.hasOwn(params, key))
  ) {
    return { title, robots: { index: false, follow: true } };
  }
  return pageMetadata(
    lang,
    "/search",
    title,
    lang === "zh"
      ? "按片名、季数或集数查找人人字幕组的字幕，也可以用记得的一句中英文台词反查电影和剧集。"
      : "Find subtitle files by title, season and episode, or identify a movie or TV episode from a line of dialogue in English or Chinese.",
  );
}
