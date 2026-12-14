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
import { GalleryBrowser } from "./GalleryBrowser";
import { GalleryTopBar } from "./GalleryTopBar";
import { WorkDetailView } from "./WorkDetailView";

type Locale = "en" | "zh";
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

function GalleryOutage({ lang }: { lang: Locale }) {
  return (
    <>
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

export async function galleryHome(lang: Locale) {
  try {
    const { heroPool, initialPage } = await getGalleryHomeBootstrap();
    return (
      <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)]">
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
        title:
          lang === "zh"
            ? "未找到作品 — RenRen is Everyone"
            : "Not Found — RenRen is Everyone",
      };
    const year = work.year ? ` (${work.year})` : "";
    return {
      title: `${lang === "zh" ? work.titleZh : work.titleEn}${year} — RenRen is Everyone`,
      description:
        lang === "zh"
          ? (work.overviewZh ??
            work.overviewEn ??
            `《${work.titleZh}》字幕存档`)
          : (work.overviewEn ??
            work.overviewZh ??
            `Subtitles for ${work.titleEn}`),
    };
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
    return (
      <WorkDetailView work={work} tree={tree} related={related} lang={lang} />
    );
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return <GalleryOutage lang={lang} />;
  }
}
