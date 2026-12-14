import Image from "next/image";
import Link from "next/link";
import type { GalleryWork, WorkSubtitleTree } from "@/lib/gallery";
import { encodePathSegments } from "@/lib/subtitle-meta";
import {
  CATEGORY_META,
  formatSeasonCount,
  formatSubtitleCount,
} from "./categoryMeta";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  StarIcon,
} from "./GalleryIcons";
import { GalleryTopBar } from "./GalleryTopBar";
import { BookplatePoster, PosterCard } from "./PosterCard";
import { SubtitleArchiveBrowser } from "./SubtitleArchiveBrowser";

type Props = {
  work: GalleryWork;
  tree: WorkSubtitleTree;
  related: GalleryWork[];
  lang: "en" | "zh";
};

export function WorkDetailView({ work, tree, related, lang }: Props) {
  const meta = CATEGORY_META[work.category];
  const galleryHome = lang === "zh" ? "/zh" : "/";
  const fileBase = lang === "zh" ? "/zh/file" : "/file";
  const directoryHref = `${fileBase}/${encodePathSegments(work.relPath)}`;

  const primaryTitle = lang === "zh" ? work.titleZh : work.titleEn;
  const secondaryTitle = lang === "zh" ? work.titleEn : work.titleZh;
  const showSecondary =
    secondaryTitle &&
    secondaryTitle.toLowerCase() !== primaryTitle.toLowerCase();

  const genres = lang === "zh" ? work.genresZh : work.genresEn;
  const preferredOverview = lang === "zh" ? work.overviewZh : work.overviewEn;
  const fallbackOverview = lang === "zh" ? work.overviewEn : work.overviewZh;
  const overview = preferredOverview ?? fallbackOverview;
  const usedFallbackOverview = !preferredOverview && Boolean(fallbackOverview);

  const tmdbUrl =
    work.tmdbType && work.tmdbId
      ? `https://www.themoviedb.org/${work.tmdbType}/${work.tmdbId}`
      : null;
  const imdbUrl = work.imdbId
    ? `https://www.imdb.com/title/${work.imdbId}/`
    : null;

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar
        lang={lang}
        currentPath={`/gallery/${work.category}/${encodeURIComponent(work.slug)}`}
      />

      {/* Soft Backdrop Banner */}
      <div className="relative overflow-hidden border-b border-[var(--gallery-border)]">
        {work.backdropPath ? (
          <div className="absolute inset-0">
            <Image
              unoptimized
              src={`https://image.tmdb.org/t/p/w1280${work.backdropPath}`}
              alt={primaryTitle}
              fill
              priority
              sizes="100vw"
              className="object-cover object-center opacity-70"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(180deg, color-mix(in srgb, var(--gallery-bg-canvas) 58%, transparent) 0%, color-mix(in srgb, var(--gallery-bg-canvas) 88%, transparent) 58%, var(--gallery-bg-canvas) 100%)",
              }}
            />
          </div>
        ) : (
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(circle at 20% 20%, color-mix(in srgb, ${meta.colorVar} 14%, transparent), var(--gallery-bg-canvas) 75%)`,
            }}
            aria-hidden="true"
          />
        )}

        <div className="relative z-10 mx-auto max-w-7xl px-4 pb-10 pt-5 sm:px-8 sm:pb-12 sm:pt-7">
          {/* Breadcrumb + directory fallback */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 text-xs">
            <nav
              aria-label={lang === "zh" ? "面包屑导航" : "Breadcrumb"}
              className="flex flex-wrap items-center gap-2 text-[var(--gallery-text-secondary)]"
            >
              <Link
                href={galleryHome}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]/90 px-3 py-1 font-medium text-[var(--gallery-text-primary)] backdrop-blur-sm transition-colors hover:border-[var(--gallery-accent-warm)]/50"
              >
                <ArrowLeftIcon />
                <span>{lang === "zh" ? "返回画廊" : "Back to Gallery"}</span>
              </Link>
              <span className="text-[var(--gallery-text-muted)]">/</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: meta.colorVar }}
                  aria-hidden="true"
                />
                <Link
                  className="hover:underline"
                  href={`${lang === "zh" ? "/zh" : ""}/gallery/${work.category}`}
                >
                  {lang === "zh" ? meta.labelZh : meta.labelEn}
                </Link>
              </span>
              <span className="text-[var(--gallery-text-muted)]">/</span>
              <span className="truncate font-medium text-[var(--gallery-text-primary)]">
                {primaryTitle}
              </span>
            </nav>

            <Link
              href={directoryHref}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]/90 px-3.5 py-1 text-xs font-medium text-[var(--gallery-text-secondary)] backdrop-blur-sm transition-colors hover:text-[var(--gallery-text-primary)]"
            >
              <span>
                {lang === "zh" ? "在目录中浏览原始文件" : "Open Raw Directory"}
              </span>
              <ArrowUpRightIcon />
            </Link>
          </div>

          {/* Poster + Work Metadata Card */}
          <div className="grid grid-cols-1 gap-7 md:grid-cols-[240px_1fr] lg:grid-cols-[270px_1fr] lg:gap-10">
            <div className="mx-auto w-48 sm:w-56 md:mx-0 md:w-full">
              <div
                className="relative aspect-[2/3] w-full overflow-hidden rounded-[12px] border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)]"
                style={{ boxShadow: "var(--gallery-shadow-card)" }}
              >
                {work.posterPath ? (
                  <Image
                    unoptimized
                    src={`https://image.tmdb.org/t/p/w500${work.posterPath}`}
                    alt={primaryTitle}
                    fill
                    priority
                    sizes="(max-width: 768px) 224px, 270px"
                    className="object-cover"
                  />
                ) : (
                  <BookplatePoster work={work} lang={lang} large />
                )}
              </div>
            </div>

            <div className="flex flex-col justify-center space-y-4">
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-medium">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5"
                    style={{
                      borderColor: `color-mix(in srgb, ${meta.colorVar} 45%, transparent)`,
                      backgroundColor: `color-mix(in srgb, ${meta.colorVar} 12%, var(--gallery-bg-card))`,
                      color: meta.colorVar,
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: meta.colorVar }}
                      aria-hidden="true"
                    />
                    {lang === "zh" ? meta.labelZh : meta.labelEn}
                  </span>

                  {genres.map((genre) => (
                    <span
                      key={genre}
                      className="rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]/85 px-2.5 py-0.5 text-[var(--gallery-text-secondary)]"
                    >
                      {genre}
                    </span>
                  ))}
                </div>

                <h1 className="font-display text-3xl leading-tight tracking-tight text-[var(--gallery-text-primary)] sm:text-5xl">
                  {primaryTitle}
                </h1>
                {showSecondary && (
                  <p className="mt-1 text-base font-medium text-[var(--gallery-text-secondary)] sm:text-lg">
                    {secondaryTitle}
                  </p>
                )}
                {work.tagline && (
                  <p className="mt-2 font-display italic text-base text-[var(--gallery-text-secondary)]">
                    “{work.tagline}”
                  </p>
                )}
              </div>

              {/* Technical archive metrics */}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-mono text-xs tabular-nums text-[var(--gallery-text-secondary)]">
                {[
                  work.year
                    ? {
                        key: "year",
                        node: (
                          <span>
                            {work.year}
                            {work.endYear && work.endYear !== work.year
                              ? `–${work.endYear}`
                              : ""}
                          </span>
                        ),
                      }
                    : null,
                  work.originCountries.length > 0
                    ? {
                        key: "countries",
                        node: <span>{work.originCountries.join(" / ")}</span>,
                      }
                    : null,
                  work.voteAverage !== null
                    ? {
                        key: "rating",
                        node: (
                          <span className="inline-flex items-center gap-1 text-[var(--gallery-accent-subtitle)]">
                            <StarIcon className="h-3 w-3" />
                            <span>{work.voteAverage.toFixed(1)} TMDB</span>
                          </span>
                        ),
                      }
                    : null,
                  work.category !== "movies" &&
                  work.category !== "courses" &&
                  work.seasonCount > 0
                    ? {
                        key: "seasons",
                        node: (
                          <span>
                            {formatSeasonCount(work.seasonCount, lang)}
                          </span>
                        ),
                      }
                    : null,
                  {
                    key: "subtitles",
                    node: (
                      <span>{formatSubtitleCount(tree.totalFiles, lang)}</span>
                    ),
                  },
                ]
                  .filter((entry) => entry !== null)
                  .map((entry, idx) => (
                    <span
                      key={entry.key}
                      className="inline-flex items-center gap-2.5"
                    >
                      {idx > 0 && (
                        <span
                          className="text-[var(--gallery-text-muted)]"
                          aria-hidden="true"
                        >
                          ·
                        </span>
                      )}
                      {entry.node}
                    </span>
                  ))}
              </div>

              {overview && (
                <div className="max-w-3xl space-y-1.5">
                  {usedFallbackOverview && (
                    <p className="text-[11px] text-[var(--gallery-text-muted)]">
                      {lang === "zh"
                        ? "暂无中文简介，以下为英文原版简介："
                        : "English overview unavailable; showing Chinese overview:"}
                    </p>
                  )}
                  <p className="text-sm leading-relaxed text-[var(--gallery-text-secondary)] sm:text-[15px]">
                    {overview}
                  </p>
                </div>
              )}

              {/* Featured bilingual subtitle quote */}
              {work.featuredQuote && (
                <blockquote className="max-w-2xl rounded-r-xl border border-[var(--gallery-border)] border-l-[3px] border-l-[var(--gallery-accent-subtitle)] bg-[var(--gallery-bg-card)]/90 px-4 py-3.5">
                  <p className="text-sm font-medium leading-snug text-[var(--gallery-accent-subtitle)]">
                    “{work.featuredQuote.zh}”
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                    {work.featuredQuote.en}
                  </p>
                  <footer className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--gallery-text-muted)]">
                    <span className="truncate">
                      {lang === "zh" ? "摘自字幕：" : "From subtitle: "}
                      {work.featuredQuote.sourceFile}
                    </span>
                    {work.featuredQuote.locator && (
                      <span className="shrink-0 tabular-nums">
                        {work.featuredQuote.locator}
                      </span>
                    )}
                  </footer>
                </blockquote>
              )}

              {(tmdbUrl || imdbUrl) && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {tmdbUrl && (
                    <Link
                      href={tmdbUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:text-[var(--gallery-text-primary)]"
                    >
                      <span>TMDB</span>
                      <ArrowUpRightIcon className="h-3 w-3" />
                    </Link>
                  )}
                  {imdbUrl && (
                    <Link
                      href={imdbUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:text-[var(--gallery-text-primary)]"
                    >
                      <span>IMDb</span>
                      <ArrowUpRightIcon className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Subtitle Archive Section */}
      <main className="mx-auto max-w-7xl space-y-14 px-4 py-10 sm:px-8 sm:py-12">
        <section aria-labelledby="subtitles-archive-heading">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2
                id="subtitles-archive-heading"
                className="font-display text-2xl text-[var(--gallery-text-primary)] sm:text-3xl"
              >
                {lang === "zh" ? "字幕遗产" : "Subtitle Archive"}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                {lang === "zh"
                  ? "按双语优先排列，支持在线阅读原文或直接下载字幕文件"
                  : "Bilingual tracks prioritized first. Read inline or download any file directly."}
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[var(--gallery-text-muted)]">
              {formatSubtitleCount(tree.totalFiles, lang)}
            </span>
          </div>

          <SubtitleArchiveBrowser tree={tree} lang={lang} />
        </section>

        {/* Related / Warm Exploration */}
        {related.length > 0 && (
          <section
            aria-labelledby="related-works-heading"
            className="border-t border-[var(--gallery-border)] pt-10"
          >
            <div className="mb-5 flex items-baseline justify-between">
              <h2
                id="related-works-heading"
                className="font-display text-2xl text-[var(--gallery-text-primary)]"
              >
                {lang === "zh" ? "同类作品" : "Related Works"}
              </h2>
              <Link
                href={galleryHome}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gallery-accent-warm)] hover:underline"
              >
                <span>{lang === "zh" ? "查看全部画廊" : "Browse all"}</span>
                <ArrowRightIcon />
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-6">
              {related.map((item) => (
                <PosterCard key={item.id} work={item} lang={lang} />
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
