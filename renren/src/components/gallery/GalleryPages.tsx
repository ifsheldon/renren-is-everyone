import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  GalleryUnavailableError,
  getGalleryDataset,
  getGalleryHomeBootstrap,
  getGalleryWork,
  getRelatedWorks,
  getWorkSubtitleTree,
} from "@/lib/gallery";
import { type Locale, pageMetadata } from "@/lib/site";
import { Breadcrumbs, Website } from "../StructuredData";
import { CATEGORY_META } from "./categoryMeta";
import { GalleryBrowser } from "./GalleryBrowser";
import { GalleryTopBar } from "./GalleryTopBar";
import { WorkDetailView } from "./WorkDetailView";
export type WorkPageProps = {
  params: Promise<{ category: string; slug: string }>;
};

function unavailable(lang: Locale) {
  return lang === "zh" ? "画廊暂时不可用" : "Gallery temporarily unavailable";
}

/** Search and the directory remain usable when only the gallery is unavailable. */
export async function archiveSummary(lang: Locale) {
  try {
    const { totalArchiveWorks, totalArchiveSubtitles } =
      await getGalleryDataset();
    const releases = totalArchiveWorks.toLocaleString("en-US");
    const subtitles = totalArchiveSubtitles.toLocaleString("en-US");
    if (lang === "zh") return `${releases} 部作品 · ${subtitles} 份字幕`;
    return `${releases} ${totalArchiveWorks === 1 ? "release" : "releases"} · ${subtitles} ${totalArchiveSubtitles === 1 ? "subtitle" : "subtitles"}`;
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return unavailable(lang);
  }
}

export function GalleryOutage({ lang }: { lang: Locale }) {
  return (
    <>
      <Website />
      <GalleryTopBar lang={lang} currentPath="/" />
      <main className="mx-auto max-w-5xl px-4 py-12 text-[var(--gallery-text-primary)]">
        <h1 className="font-display text-3xl">{unavailable(lang)}</h1>
        <p className="mt-4 text-sm">
          {lang === "zh"
            ? "请稍后重试，或通过目录浏览字幕。"
            : "Please try again later or browse subtitles in the directory."}
        </p>
      </main>
    </>
  );
}

export async function homeMetadata(lang: Locale): Promise<Metadata> {
  try {
    const dataset = await getGalleryDataset();
    const count = dataset.totalArchiveSubtitles.toLocaleString("en-US");
    return lang === "zh"
      ? pageMetadata(
          lang,
          "/",
          "人人字幕存档与台词搜索",
          `浏览人人影视字幕组保存的 ${count} 份字幕。按片名或台词查找电影、剧集和公开课，在线阅读或下载原始字幕文件。`,
        )
      : pageMetadata(
          lang,
          "/",
          "RenRen subtitle archive and dialogue search",
          `Search ${count} subtitles from RenRen YingShi by title or dialogue. Browse movies, TV series and courses, read subtitles online or download the original files.`,
        );
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return { title: unavailable(lang), robots: { index: false } };
  }
}

export async function galleryHome(lang: Locale) {
  try {
    const { heroPool, initialPage } = await getGalleryHomeBootstrap();
    return (
      <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)]">
        <Website />
        <GalleryTopBar lang={lang} currentPath="/" />
        <GalleryBrowser
          heroPool={heroPool}
          initialPage={initialPage}
          lang={lang}
        />
      </div>
    );
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return <GalleryOutage lang={lang} />;
  }
}

export async function workMetadata(
  { params }: WorkPageProps,
  lang: Locale,
): Promise<Metadata> {
  const { category, slug } = await params;
  try {
    const work = await getGalleryWork(category, slug);
    if (!work)
      return {
        robots: { index: false },
        title:
          lang === "zh"
            ? "未找到作品 — RenRen is Everyone"
            : "Not Found — RenRen is Everyone",
      };
    const zh = lang === "zh";
    const title = zh ? work.titleZh : work.titleEn;
    const other = zh ? work.titleEn : work.titleZh;
    const year = work.year ? ` (${work.year})` : "";
    const details = [
      other && other.toLowerCase() !== title.toLowerCase() ? other : null,
      work.year,
    ].filter(Boolean);
    const info = details.length
      ? zh
        ? `（${details.join("，")}）`
        : ` (${details.join(", ")})`
      : "";
    const count = work.subtitleCount;
    const seasons =
      work.seasonCount > 1
        ? zh
          ? `，共 ${work.seasonCount} 季`
          : ` across ${work.seasonCount} seasons`
        : "";
    // Image paths have already been validated against the gallery artwork format.
    const art = work.backdropPath
      ? `w1280${work.backdropPath}`
      : work.posterPath
        ? `w500${work.posterPath}`
        : null;
    return pageMetadata(
      lang,
      `/gallery/${work.category}/${work.slug}`,
      zh ? `${title}${year} 字幕下载` : `${title}${year} subtitles`,
      zh
        ? `《${title}》${info}收录了 ${count} 份字幕${seasons}。可按版本选择字幕，在线阅读或下载原始文件。`
        : `Browse ${count} subtitle ${count === 1 ? "file" : "files"} for ${title}${info}${seasons}. Read subtitles online or download the original files.`,
      art ? new URL(art, "https://image.tmdb.org/t/p/") : undefined,
    );
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return { title: unavailable(lang), robots: { index: false } };
  }
}

export async function galleryDetail({ params }: WorkPageProps, lang: Locale) {
  const { category, slug } = await params;
  try {
    // Route slugs are allocated from lowercase ASCII letters, digits and hyphens.
    const work = await getGalleryWork(category, slug);
    if (!work) notFound();
    const [tree, related] = await Promise.all([
      getWorkSubtitleTree(work),
      getRelatedWorks(work),
    ]);
    const categoryMeta = CATEGORY_META[work.category];
    return (
      <>
        <Breadcrumbs
          lang={lang}
          items={[
            { name: lang === "zh" ? "画廊" : "Gallery", path: "/" },
            {
              name: lang === "zh" ? categoryMeta.labelZh : categoryMeta.labelEn,
              path: `/gallery/${work.category}`,
            },
            {
              name: lang === "zh" ? work.titleZh : work.titleEn,
              path: `/gallery/${work.category}/${work.slug}`,
            },
          ]}
        />
        <WorkDetailView work={work} tree={tree} related={related} lang={lang} />
      </>
    );
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return <GalleryOutage lang={lang} />;
  }
}
