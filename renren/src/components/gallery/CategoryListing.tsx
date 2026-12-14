import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Breadcrumbs } from "@/components/StructuredData";
import { CATEGORY_PAGE_SIZE, categoryPath } from "@/lib/category-pages";
import {
  GalleryUnavailableError,
  isValidCategory,
  queryGalleryWorks,
  type WorkCategory,
} from "@/lib/gallery";
import { type Locale, pageMetadata } from "@/lib/site";
import { CATEGORY_META } from "./categoryMeta";
import { GalleryOutage } from "./GalleryPages";
import { GalleryTopBar } from "./GalleryTopBar";
import { PosterCard } from "./PosterCard";

export type CategoryProps = {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

// Share one validated page between the document head and body within a request.
const readPage = cache(async (category: WorkCategory, page: number) => {
  try {
    const data = await queryGalleryWorks({
      category,
      page,
      pageSize: CATEGORY_PAGE_SIZE,
    });
    if (!data.items.length) notFound();
    return data;
  } catch (err) {
    if (!(err instanceof GalleryUnavailableError)) throw err;
    return null;
  }
});

async function resolveListing(
  { params, searchParams }: CategoryProps,
  lang: Locale,
) {
  const { category } = await params;
  const { page: raw = "1" } = await searchParams;
  if (
    !isValidCategory(category) ||
    typeof raw !== "string" ||
    !/^[1-9]\d*$/.test(raw)
  )
    notFound();
  const page = Number(raw);
  if (!Number.isSafeInteger(page)) notFound();
  const data = await readPage(category, page);
  if (!data) return null;
  const meta = CATEGORY_META[category];
  const label = lang === "zh" ? meta.labelZh : meta.labelEn;
  return {
    category,
    label,
    page,
    path: categoryPath(category, page),
    data,
    pageCount: Math.ceil(data.total / data.pageSize),
  };
}

export async function categoryMetadata(
  props: CategoryProps,
  lang: Locale,
): Promise<Metadata> {
  const listing = await resolveListing(props, lang);
  if (!listing) return { robots: { index: false } };
  const { label, page, path, data, pageCount } = listing;
  const zh = lang === "zh";
  const range = zh
    ? `第 ${page} 页，共 ${pageCount} 页`
    : `Page ${page} of ${pageCount}`;
  const title = zh ? `${label}字幕` : `Subtitles for ${label}`;
  const description = zh
    ? `浏览 ${data.total.toLocaleString("en-US")} 部${label}作品，选择版本并阅读或下载字幕。${range}。`
    : `Browse all ${data.total.toLocaleString("en-US")} titles in ${label}. Select a release to read or download subtitles. ${range}.`;
  return pageMetadata(
    lang,
    path,
    pageCount > 1 ? `${title} · ${range}` : title,
    description,
  );
}

export async function categoryListing(props: CategoryProps, lang: Locale) {
  const listing = await resolveListing(props, lang);
  if (!listing) return <GalleryOutage lang={lang} />;
  const { category, label, page, path, data, pageCount } = listing;
  const zh = lang === "zh";
  return (
    <>
      <Breadcrumbs
        lang={lang}
        items={[
          { name: zh ? "画廊" : "Gallery", path: "/" },
          { name: label, path },
        ]}
      />
      <GalleryTopBar lang={lang} currentPath={path} />
      <main className="mx-auto max-w-7xl px-4 py-8 text-[var(--gallery-text-primary)] sm:px-8">
        <Link
          href={zh ? "/zh" : "/"}
          className="text-sm text-[var(--gallery-text-secondary)] hover:underline"
        >
          {zh ? "返回画廊" : "Back to Gallery"}
        </Link>
        <header className="my-6 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-display text-3xl sm:text-5xl">
            {zh ? `${label}字幕` : label}
          </h1>
          <span className="text-sm text-[var(--gallery-text-secondary)]">
            {zh
              ? `共 ${data.total} 部作品 · 第 ${page} / ${pageCount} 页`
              : `${data.total} titles · Page ${page} of ${pageCount}`}
          </span>
        </header>
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {data.items.map((work, i) => (
            <PosterCard
              key={work.id}
              work={work}
              lang={lang}
              priority={i < 2}
            />
          ))}
        </div>
        {pageCount > 1 && (
          <nav
            aria-label={zh ? "作品分页" : "Gallery pages"}
            className="mt-10 flex flex-wrap justify-center gap-1.5 border-t border-[var(--gallery-border)] pt-6 text-sm tabular-nums"
          >
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <Link
                key={n}
                prefetch={false}
                aria-current={page === n ? "page" : undefined}
                aria-label={zh ? `第 ${n} 页` : `Page ${n}`}
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-[var(--gallery-border)] hover:border-[var(--gallery-accent-warm)] aria-[current=page]:bg-[var(--gallery-accent-warm)] aria-[current=page]:text-white"
                href={(zh ? "/zh" : "") + categoryPath(category, n)}
              >
                {n}
              </Link>
            ))}
          </nav>
        )}
      </main>
    </>
  );
}
