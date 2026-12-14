"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  type GalleryPageResponse,
  type GallerySortKey,
  type GalleryWork,
  WORK_CATEGORIES,
  type WorkCategory,
} from "@/lib/gallery-types";
import { CATEGORY_META, formatSubtitleCount } from "./categoryMeta";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  CloseIcon,
  RefreshIcon,
  SearchIcon,
  StarIcon,
} from "./GalleryIcons";
import { PosterCard } from "./PosterCard";

type Props = {
  heroPool: GalleryWork[];
  initialPage: GalleryPageResponse;
  lang: "en" | "zh";
};

type SortKey = GallerySortKey;

const PAGE_SIZE = 48;

export function GalleryBrowser({ heroPool, initialPage, lang }: Props) {
  const [heroIndex, setHeroIndex] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<
    "all" | WorkCategory
  >("all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("curated");
  const [shuffleSeed, setShuffleSeed] = useState(1);

  const [items, setItems] = useState<GalleryWork[]>(initialPage.items);
  const [totalMatches, setTotalMatches] = useState(initialPage.total);
  const [currentPage, setCurrentPage] = useState(initialPage.page);
  const [hasMore, setHasMore] = useState(initialPage.hasMore);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const hasInteractedRef = useRef(false);
  const prevQueryRef = useRef("");

  const heroWork = heroPool[heroIndex % Math.max(heroPool.length, 1)] ?? null;
  const { categoryCounts, totalCatalogWorks, totalArchiveSubtitles } =
    initialPage;

  useEffect(() => {
    const queryChanged = prevQueryRef.current !== query;
    prevQueryRef.current = query;

    const isDefaultState =
      selectedCategory === "all" && query === "" && sortBy === "curated";

    if (!hasInteractedRef.current) {
      if (isDefaultState) {
        return;
      }
      hasInteractedRef.current = true;
    }

    const controller = new AbortController();
    const delay = queryChanged && query.trim().length > 0 ? 220 : 0;

    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams({
          category: selectedCategory,
          sort: sortBy,
          page: "1",
          pageSize: String(PAGE_SIZE),
        });
        const trimmed = query.trim();
        if (trimmed) {
          params.set("q", trimmed);
        }
        if (sortBy === "shuffle") {
          params.set("seed", String(shuffleSeed));
        }

        const resp = await fetch(`/api/gallery?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!resp.ok) {
          return;
        }
        const data = (await resp.json()) as GalleryPageResponse;
        setItems(data.items);
        setTotalMatches(data.total);
        setCurrentPage(data.page);
        setHasMore(data.hasMore);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          // Keep current list on transient network error
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedCategory, query, sortBy, shuffleSeed]);

  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = currentPage + 1;
      const params = new URLSearchParams({
        category: selectedCategory,
        sort: sortBy,
        page: String(nextPage),
        pageSize: String(PAGE_SIZE),
      });
      const trimmed = query.trim();
      if (trimmed) {
        params.set("q", trimmed);
      }
      if (sortBy === "shuffle") {
        params.set("seed", String(shuffleSeed));
      }
      const resp = await fetch(`/api/gallery?${params.toString()}`);
      if (!resp.ok) {
        return;
      }
      const data = (await resp.json()) as GalleryPageResponse;
      setItems((prev) => {
        const seen = new Set(prev.map((w) => w.id));
        const next = data.items.filter((w) => !seen.has(w.id));
        return [...prev, ...next];
      });
      setTotalMatches(data.total);
      setCurrentPage(data.page);
      setHasMore(data.hasMore);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const galleryBase = lang === "zh" ? "/zh/gallery" : "/gallery";

  const handleHeroCycle = () => {
    if (heroPool.length <= 1) return;
    setHeroIndex((prev) => (prev + 1) % heroPool.length);
  };

  const handleSortChange = (nextSort: SortKey) => {
    setSortBy(nextSort);
    if (nextSort === "shuffle") {
      setShuffleSeed((s) => s + 1);
    }
  };

  const heroTitle = heroWork
    ? lang === "zh"
      ? heroWork.titleZh
      : heroWork.titleEn
    : "";
  const heroSubtitle = heroWork
    ? lang === "zh"
      ? heroWork.titleEn
      : heroWork.titleZh
    : "";
  const heroOverview = heroWork
    ? lang === "zh"
      ? (heroWork.overviewZh ?? heroWork.overviewEn)
      : (heroWork.overviewEn ?? heroWork.overviewZh)
    : null;

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <main className="mx-auto max-w-7xl px-4 pb-20 pt-5 sm:px-8 sm:pt-7">
        {/* Quiet memorial preamble */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--gallery-text-secondary)]">
          <p className="leading-relaxed">
            {lang === "zh"
              ? "致敬曾用热爱翻译世界的每一位人人字幕组志愿者 · 把好故事继续留在亮灯的放映室里"
              : "A warm memorial archive honoring the volunteer translators & timers of RenRen YingShi"}
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-3 py-1 font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
            <span
              className="h-1.5 w-1.5 rounded-full bg-[var(--gallery-accent-warm)]"
              aria-hidden="true"
            />
            {totalCatalogWorks >= 1000
              ? lang === "zh"
                ? `全库馆藏 ${totalCatalogWorks.toLocaleString()} 部作品 · ${totalArchiveSubtitles.toLocaleString()} 份字幕`
                : `Full Archive ${totalCatalogWorks.toLocaleString()} Works · ${totalArchiveSubtitles.toLocaleString()} Subtitles`
              : lang === "zh"
                ? `精选实验墙 ${totalCatalogWorks} 部 · 总馆藏 ${initialPage.totalArchiveWorks.toLocaleString()} 部 / ${totalArchiveSubtitles.toLocaleString()} 份字幕`
                : `Curated Preview ${totalCatalogWorks} Works · Archive ${initialPage.totalArchiveWorks.toLocaleString()} / ${totalArchiveSubtitles.toLocaleString()} subs`}
          </span>
        </div>

        {/* Warm Curated Hero */}
        {heroWork && (
          <section
            aria-label={lang === "zh" ? "精选推荐" : "Curated Spotlight"}
            className="relative mb-8 overflow-hidden rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)]"
            style={{ boxShadow: "var(--gallery-shadow-card)" }}
          >
            {/* Rich backdrop image + responsive editorial scrim keeping right side vivid */}
            {heroWork.backdropPath && (
              <div className="absolute inset-0">
                <Image
                  unoptimized
                  src={`https://image.tmdb.org/t/p/w1280${heroWork.backdropPath}`}
                  alt={heroTitle}
                  fill
                  priority
                  sizes="(max-width: 1280px) 100vw, 1280px"
                  className="object-cover object-center transition-opacity duration-700"
                />
                {/* Mobile scrim */}
                <div
                  className="absolute inset-0 md:hidden"
                  style={{
                    background:
                      "linear-gradient(180deg, color-mix(in srgb, var(--gallery-bg-canvas) 78%, transparent) 0%, color-mix(in srgb, var(--gallery-bg-canvas) 94%, transparent) 46%, var(--gallery-bg-canvas) 100%)",
                  }}
                />
                {/* Desktop left-to-right scrim letting right photography shine */}
                <div
                  className="hidden md:block absolute inset-0"
                  style={{
                    background:
                      "linear-gradient(95deg, var(--gallery-bg-canvas) 0%, color-mix(in srgb, var(--gallery-bg-canvas) 93%, transparent) 34%, color-mix(in srgb, var(--gallery-bg-canvas) 44%, transparent) 58%, color-mix(in srgb, var(--gallery-bg-canvas) 8%, transparent) 82%, transparent 100%)",
                  }}
                />
                <div
                  className="hidden md:block absolute inset-0"
                  style={{
                    background:
                      "linear-gradient(0deg, color-mix(in srgb, var(--gallery-bg-canvas) 78%, transparent) 0%, color-mix(in srgb, var(--gallery-bg-canvas) 16%, transparent) 28%, transparent 55%)",
                  }}
                />
              </div>
            )}

            {/* Subtle warm tungsten glow */}
            <div
              className="pointer-events-none absolute -left-20 -top-20 h-72 w-72 rounded-full blur-3xl"
              style={{ background: "var(--gallery-glow)" }}
              aria-hidden="true"
            />

            <div className="relative z-10 flex min-h-[340px] flex-col justify-end p-6 sm:min-h-[390px] sm:p-9 lg:max-w-2xl">
              <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--gallery-text-secondary)]">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: CATEGORY_META[heroWork.category].colorVar,
                  }}
                  aria-hidden="true"
                />
                <span>
                  {lang === "zh"
                    ? CATEGORY_META[heroWork.category].labelZh
                    : CATEGORY_META[heroWork.category].labelEn}
                </span>
                {heroWork.year && (
                  <span className="font-mono tabular-nums text-[var(--gallery-text-muted)]">
                    · {heroWork.year}
                    {heroWork.endYear && heroWork.endYear !== heroWork.year
                      ? `–${heroWork.endYear}`
                      : ""}
                  </span>
                )}
                {heroWork.voteAverage !== null && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[var(--gallery-text-muted)]">
                    <span>·</span>
                    <StarIcon className="h-3 w-3 text-[var(--gallery-accent-subtitle)]" />
                    <span>{heroWork.voteAverage.toFixed(1)}</span>
                  </span>
                )}
              </div>

              <h1 className="font-display text-3xl leading-tight tracking-tight text-[var(--gallery-text-primary)] sm:text-5xl">
                {heroTitle}
              </h1>
              {heroSubtitle &&
                heroSubtitle.toLowerCase() !== heroTitle.toLowerCase() && (
                  <p className="mt-1 text-sm font-medium text-[var(--gallery-text-secondary)] sm:text-base">
                    {heroSubtitle}
                  </p>
                )}

              {heroOverview && (
                <p className="mt-3 line-clamp-2 max-w-xl text-sm leading-relaxed text-[var(--gallery-text-secondary)]">
                  {heroOverview}
                </p>
              )}

              {/* Authentic bilingual subtitle quote honoring translator craft */}
              {heroWork.featuredQuote && (
                <blockquote className="mt-4 max-w-xl rounded-r-xl border border-[var(--gallery-border)] border-l-[3px] border-l-[var(--gallery-accent-subtitle)] bg-[var(--gallery-bg-card)]/90 px-4 py-3 backdrop-blur-sm">
                  <p className="text-sm font-medium leading-snug text-[var(--gallery-accent-subtitle)]">
                    “{heroWork.featuredQuote.zh}”
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                    {heroWork.featuredQuote.en}
                  </p>
                  <footer className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--gallery-text-muted)]">
                    <span className="truncate">
                      {heroWork.featuredQuote.sourceFile}
                    </span>
                    {heroWork.featuredQuote.locator && (
                      <span className="shrink-0 tabular-nums">
                        {heroWork.featuredQuote.locator}
                      </span>
                    )}
                  </footer>
                </blockquote>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link
                  href={`${galleryBase}/${heroWork.category}/${encodeURIComponent(heroWork.slug)}`}
                  className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--gallery-accent-warm)] px-5 text-xs font-semibold leading-none text-white shadow-sm transition-transform duration-200 hover:brightness-105 active:scale-[0.98]"
                >
                  <span>
                    {lang === "zh"
                      ? `查看全部 ${heroWork.subtitleCount} 份字幕`
                      : `Explore ${formatSubtitleCount(heroWork.subtitleCount, lang)}`}
                  </span>
                  <ArrowRightIcon />
                </Link>
                <button
                  type="button"
                  onClick={handleHeroCycle}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]/92 px-4 text-xs font-medium leading-none text-[var(--gallery-text-primary)] backdrop-blur-sm transition-colors hover:border-[var(--gallery-accent-warm)]/45 hover:bg-[var(--gallery-bg-surface)]"
                >
                  <span>{lang === "zh" ? "换一部看看" : "Next Spotlight"}</span>
                  <RefreshIcon />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Sticky Filter & Search Control Bar */}
        <section
          aria-label={lang === "zh" ? "筛选与搜索" : "Filter and search"}
          className="sticky top-14 z-30 mb-7 border-b border-[var(--gallery-border)] bg-[var(--gallery-bg-canvas)]/92 py-3 backdrop-blur-md transition-colors duration-300"
        >
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            {/* Scrollbar-free category pills */}
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`shrink-0 cursor-pointer rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  selectedCategory === "all"
                    ? "border-[var(--gallery-accent-warm)] bg-[var(--gallery-accent-warm-soft)] text-[var(--gallery-text-primary)]"
                    : "border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
                }`}
              >
                {lang === "zh" ? "全部" : "All"}{" "}
                <span className="ml-1 font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                  {totalCatalogWorks.toLocaleString()}
                </span>
              </button>

              {WORK_CATEGORIES.map((cat) => {
                const meta = CATEGORY_META[cat];
                const isActive = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? "bg-[var(--gallery-bg-card)] text-[var(--gallery-text-primary)]"
                        : "border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]/70 text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
                    }`}
                    style={
                      isActive
                        ? {
                            borderColor: meta.colorVar,
                            backgroundColor: `color-mix(in srgb, ${meta.colorVar} 14%, var(--gallery-bg-card))`,
                          }
                        : undefined
                    }
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: meta.colorVar }}
                      aria-hidden="true"
                    />
                    <span>{lang === "zh" ? meta.labelZh : meta.labelEn}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                      {categoryCounts[cat].toLocaleString()}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search + Custom Sort */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="relative flex-1 sm:w-64 xl:w-44 2xl:w-52 xl:flex-initial">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gallery-text-muted)]" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    lang === "zh"
                      ? "搜片名、译名或类型…"
                      : "Filter title, genre…"
                  }
                  aria-label={
                    lang === "zh" ? "筛选画廊作品" : "Filter gallery works"
                  }
                  className="h-9 w-full rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] pl-8 pr-8 text-xs text-[var(--gallery-text-primary)] placeholder:text-[var(--gallery-text-muted)] focus:border-[var(--gallery-accent-warm)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label={lang === "zh" ? "清空搜索" : "Clear search"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-full p-0.5 text-[var(--gallery-text-muted)] transition-colors hover:text-[var(--gallery-text-primary)]"
                  >
                    <CloseIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="relative shrink-0">
                <select
                  value={sortBy}
                  onChange={(e) => handleSortChange(e.target.value as SortKey)}
                  aria-label={lang === "zh" ? "排序方式" : "Sort order"}
                  className="h-9 cursor-pointer appearance-none rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] pl-3.5 pr-9 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/40 focus:border-[var(--gallery-accent-warm)] focus:outline-none"
                >
                  <option value="curated">
                    {lang === "zh" ? "排序：策展精选" : "Sort: Curated"}
                  </option>
                  <option value="rating">
                    {lang === "zh" ? "排序：TMDB 评分" : "Sort: Top Rated"}
                  </option>
                  <option value="newest">
                    {lang === "zh" ? "排序：年份从新到旧" : "Sort: Newest"}
                  </option>
                  <option value="subtitles">
                    {lang === "zh" ? "排序：字幕最多" : "Sort: Most Subtitles"}
                  </option>
                  <option value="shuffle">
                    {lang === "zh" ? "排序：随机漫游" : "Sort: Shuffle"}
                  </option>
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gallery-text-muted)]" />
              </div>
            </div>
          </div>
        </section>

        {/* Poster Wall Grid */}
        {items.length === 0 && !isLoading ? (
          <div className="rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-6 py-16 text-center">
            <p className="font-display text-2xl text-[var(--gallery-text-primary)]">
              {lang === "zh"
                ? "画廊元数据中未找到匹配作品"
                : "No matching works in gallery catalog"}
            </p>
            <p className="mt-2 text-sm text-[var(--gallery-text-secondary)]">
              {lang === "zh"
                ? "试试重置筛选，或通过全库搜索按字幕文件名与台词全文查找。"
                : "Reset filters or search all 317,940 subtitle files and dialogue quotes."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory("all");
                  setQuery("");
                }}
                className="cursor-pointer rounded-full bg-[var(--gallery-accent-warm)] px-5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                {lang === "zh" ? "重置筛选" : "Reset Filters"}
              </button>
              {query.trim().length > 0 && (
                <Link
                  href={`${lang === "zh" ? "/zh/search" : "/search"}?q=${encodeURIComponent(query.trim())}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-5 py-2 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
                >
                  <span>
                    {lang === "zh"
                      ? "在台词与全库文件名中搜索"
                      : "Search subtitles & quotes"}
                  </span>
                  <ArrowRightIcon />
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              className={`grid grid-cols-2 gap-x-4 gap-y-7 transition-opacity duration-200 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 ${
                isLoading ? "opacity-60" : "opacity-100"
              }`}
            >
              {items.map((work, idx) => (
                <PosterCard
                  key={work.id}
                  work={work}
                  lang={lang}
                  priority={idx < 6}
                />
              ))}
            </div>

            <div className="mt-10 flex flex-col items-center gap-3 border-t border-[var(--gallery-border)] pt-7">
              <p className="font-mono text-xs tabular-nums text-[var(--gallery-text-muted)]">
                {lang === "zh"
                  ? `已显示 ${items.length.toLocaleString()} / ${totalMatches.toLocaleString()} 部`
                  : `Showing ${items.length.toLocaleString()} of ${totalMatches.toLocaleString()} works`}
              </p>
              {hasMore && (
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-6 py-2.5 text-xs font-semibold text-[var(--gallery-text-primary)] shadow-xs transition-all hover:border-[var(--gallery-accent-warm)]/50 hover:bg-[var(--gallery-bg-surface)] disabled:cursor-wait disabled:opacity-60"
                >
                  {isLoadingMore
                    ? lang === "zh"
                      ? "正在加载更多…"
                      : "Loading more…"
                    : lang === "zh"
                      ? `加载更多（剩余 ${(totalMatches - items.length).toLocaleString()} 部）`
                      : `Load More (${(totalMatches - items.length).toLocaleString()} remaining)`}
                </button>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
