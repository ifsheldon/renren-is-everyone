"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isValidCategory, WORK_CATEGORIES } from "@/lib/gallery-types";
import type { MetadataResult, QuoteResult } from "@/lib/search";
import { splitQuoteSnippet } from "@/lib/search-highlight";
import { CATEGORY_META } from "./gallery/categoryMeta";
import { ArrowRightIcon, CloseIcon, SearchIcon } from "./gallery/GalleryIcons";

export type SearchMode = "all" | "meta" | "quote";

interface SearchApiResponse {
  mode: SearchMode;
  query: string;
  meta: MetadataResult[];
  quotes: QuoteResult[];
}

type Props = {
  lang: "en" | "zh";
  variant: "modal" | "page";
  initialQuery?: string;
  initialMode?: SearchMode;
  initialCategory?: string;
  initialLang?: string;
  autoFocus?: boolean;
  onNavigate?: () => void;
};

const SAMPLE_QUERIES = [
  "绝命毒师",
  "Top Gear",
  "凜冬將至",
  "winter is coming",
  "I am the one who knocks",
] as const;

const LANG_OPTIONS = [
  { value: "", labelZh: "全部语言", labelEn: "All languages" },
  { value: "zh-en", labelZh: "中英双语 (zh-en)", labelEn: "Bilingual (zh-en)" },
  { value: "zh", labelZh: "中文 (zh)", labelEn: "Chinese (zh)" },
  { value: "en", labelZh: "英文 (en)", labelEn: "English (en)" },
  { value: "ja", labelZh: "日语 (ja)", labelEn: "Japanese (ja)" },
  { value: "ko", labelZh: "韩语 (ko)", labelEn: "Korean (ko)" },
  { value: "de", labelZh: "德语 (de)", labelEn: "German (de)" },
  { value: "fr", labelZh: "法语 (fr)", labelEn: "French (fr)" },
] as const;

function formatEpisodeTag(
  season: number | null,
  episode: number | null,
): string {
  if (season === null && episode === null) return "";
  const s = season !== null ? `S${String(season).padStart(2, "0")}` : "";
  const e = episode !== null ? `E${String(episode).padStart(2, "0")}` : "";
  return `${s}${e}`;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

function localizeFileHref(fileUrl: string, lang: "en" | "zh"): string {
  if (fileUrl.startsWith("/api/")) {
    return fileUrl;
  }
  return lang === "zh" ? `/zh${fileUrl}` : fileUrl;
}

/**
 * Shared global archive & dialogue search view supporting both the ⌘K modal
 * and dedicated `/search` & `/zh/search` pages backed by `/api/search`.
 */
export function SearchExperience({
  lang,
  variant,
  initialQuery = "",
  initialMode = "all",
  initialCategory = "",
  initialLang = "",
  autoFocus = false,
  onNavigate,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<SearchMode>(initialMode);
  const [category, setCategory] = useState(initialCategory);
  const [trackLang, setTrackLang] = useState(initialLang);

  const [results, setResults] = useState<SearchApiResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitTick, setSubmitTick] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
    }
  }, [autoFocus]);

  useEffect(() => {
    if (variant !== "page" || typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams();
    const trimmed = query.trim();
    if (trimmed) params.set("q", trimmed);
    if (mode !== "all") params.set("mode", mode);
    if (category) params.set("category", category);
    if (trackLang) params.set("lang", trackLang);
    const qs = params.toString();
    const base = lang === "zh" ? "/zh/search" : "/search";
    window.history.replaceState(null, "", qs ? `${base}?${qs}` : base);
  }, [variant, lang, query, mode, category, trackLang]);

  const trimmed = query.trim();
  const charCount = [...trimmed].length;
  const minChars = mode === "quote" ? 3 : 2;
  const tooShort = charCount > 0 && charCount < minChars;

  useEffect(() => {
    if (charCount === 0 || charCount < minChars) {
      setResults(null);
      setErrorMsg(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    const delay = submitTick > 0 ? 0 : 280;

    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const params = new URLSearchParams({
          q: trimmed,
          mode,
          limit: variant === "page" ? "20" : "10",
        });
        if (category) params.set("category", category);
        if (trackLang) params.set("lang", trackLang);

        const resp = await fetch(`/api/search?${params.toString()}`, {
          signal: controller.signal,
        });

        if (!resp.ok) {
          if (resp.status === 429) {
            setErrorMsg(
              lang === "zh"
                ? "请求过于频繁，请稍等几秒再试。"
                : "Too many search requests. Please retry in a few seconds.",
            );
          } else if (resp.status === 503) {
            setErrorMsg(
              lang === "zh"
                ? "全文索引暂不可用（SQLite 未挂载或并发繁忙），请稍后再试。"
                : "Search index is temporarily unavailable or busy. Please retry shortly.",
            );
          } else {
            const body = (await resp.json().catch(() => null)) as {
              error?: string;
            } | null;
            setErrorMsg(
              body?.error ??
                (lang === "zh"
                  ? `搜索失败（HTTP ${resp.status}）`
                  : `Search failed (HTTP ${resp.status})`),
            );
          }
          setResults(null);
          return;
        }

        const data = (await resp.json()) as SearchApiResponse;
        setResults(data);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setErrorMsg(
            lang === "zh"
              ? "网络请求失败，请检查连接后重试。"
              : "Network error while searching. Please try again.",
          );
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
  }, [
    trimmed,
    charCount,
    minChars,
    mode,
    category,
    trackLang,
    variant,
    lang,
    submitTick,
  ]);

  const galleryBase = lang === "zh" ? "/zh/gallery" : "/gallery";
  const fullPageParams = new URLSearchParams();
  if (trimmed) fullPageParams.set("q", trimmed);
  if (mode !== "all") fullPageParams.set("mode", mode);
  if (category) fullPageParams.set("category", category);
  if (trackLang) fullPageParams.set("lang", trackLang);
  const fullSearchHref = `${lang === "zh" ? "/zh/search" : "/search"}${
    fullPageParams.toString() ? `?${fullPageParams.toString()}` : ""
  }`;

  const quotes = results?.quotes ?? [];
  const meta = results?.meta ?? [];
  const hasAnyResults = quotes.length > 0 || meta.length > 0;

  return (
    <div className="space-y-5">
      {/* Search Input & Mode Tabs */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitTick((t) => t + 1);
        }}
        className="space-y-3"
      >
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gallery-text-muted)]" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setSubmitTick(0);
              setQuery(e.target.value);
            }}
            placeholder={
              lang === "zh"
                ? "搜索全库 5,810 部片名、317,940 份字幕，或输入经典台词反查…"
                : "Search 5,810 titles, 317,940 subtitles, or dialogue quotes (e.g. winter is coming)…"
            }
            aria-label={
              lang === "zh" ? "全库检索输入框" : "Archive search query"
            }
            className="h-11 w-full rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] pl-10 pr-10 text-sm text-[var(--gallery-text-primary)] placeholder:text-[var(--gallery-text-muted)] focus:border-[var(--gallery-accent-warm)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={lang === "zh" ? "清空关键词" : "Clear query"}
              className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer rounded-full p-1 text-[var(--gallery-text-muted)] transition-colors hover:text-[var(--gallery-text-primary)]"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="tablist"
            aria-label={lang === "zh" ? "检索模式" : "Search mode"}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-0.5 text-xs font-medium"
          >
            {(
              [
                { key: "all", zh: "全部", en: "All" },
                { key: "meta", zh: "片名 / 字幕文件", en: "Titles & Files" },
                { key: "quote", zh: "台词反查", en: "Dialogue Quotes" },
              ] as const
            ).map((tab) => {
              const active = mode === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMode(tab.key)}
                  className={`cursor-pointer rounded-full px-3 py-1 transition-colors ${
                    active
                      ? "bg-[var(--gallery-bg-card)] text-[var(--gallery-text-primary)] shadow-xs"
                      : "text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
                  }`}
                >
                  {lang === "zh" ? tab.zh : tab.en}
                </button>
              );
            })}
          </div>

          {variant === "page" && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label={lang === "zh" ? "按分类筛选" : "Filter category"}
                className="h-8 cursor-pointer rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 text-xs text-[var(--gallery-text-primary)] focus:border-[var(--gallery-accent-warm)] focus:outline-none"
              >
                <option value="">
                  {lang === "zh" ? "全部分类" : "All categories"}
                </option>
                {WORK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {lang === "zh"
                      ? CATEGORY_META[cat].labelZh
                      : CATEGORY_META[cat].labelEn}
                  </option>
                ))}
              </select>

              <select
                value={trackLang}
                onChange={(e) => setTrackLang(e.target.value)}
                aria-label={lang === "zh" ? "按语言筛选" : "Filter language"}
                className="h-8 cursor-pointer rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 text-xs text-[var(--gallery-text-primary)] focus:border-[var(--gallery-accent-warm)] focus:outline-none"
              >
                {LANG_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {lang === "zh" ? opt.labelZh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </form>

      {/* Prompting & Hint States */}
      {charCount === 0 && (
        <div className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
          <p className="text-xs font-medium text-[var(--gallery-text-secondary)]">
            {lang === "zh"
              ? "支持繁简互通与中英台词三元全文检索。点击示例快速体验："
              : "Supports Traditional/Simplified Chinese normalization & full-text dialogue lookup. Try an example:"}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {SAMPLE_QUERIES.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setSubmitTick((t) => t + 1);
                  setQuery(sample);
                }}
                className="cursor-pointer rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-1 text-xs text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>
      )}

      {tooShort && (
        <p className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-4 py-3 text-xs text-[var(--gallery-text-secondary)]">
          {mode === "quote"
            ? lang === "zh"
              ? "台词全文检索至少需要输入 3 个字符。"
              : "Dialogue quote search requires at least 3 characters."
            : lang === "zh"
              ? "请至少输入 2 个字符以开始检索。"
              : "Enter at least 2 characters to search."}
        </p>
      )}

      {mode === "all" && charCount === 2 && (
        <p className="text-[11px] text-[var(--gallery-text-muted)]">
          {lang === "zh"
            ? "当前为 2 个字符，已搜索片名与文件名；再输入第 3 个字符即可同时开启台词全文反查。"
            : "Searching titles & filenames at 2 characters; add a 3rd character to also match dialogue lines."}
        </p>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-[var(--gallery-text-primary)]">
          {errorMsg}
        </div>
      )}

      {isLoading && (
        <div className="py-6 text-center font-mono text-xs text-[var(--gallery-text-muted)]">
          {lang === "zh" ? "正在检索全库索引…" : "Searching full archive…"}
        </div>
      )}

      {!isLoading && results && !hasAnyResults && !errorMsg && (
        <div className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-4 py-8 text-center">
          <p className="text-sm font-medium text-[var(--gallery-text-primary)]">
            {lang === "zh"
              ? `未找到与「${results.query}」匹配的片名或台词`
              : `No matches found for "${results.query}"`}
          </p>
          <p className="mt-1 text-xs text-[var(--gallery-text-secondary)]">
            {lang === "zh"
              ? "可尝试改用中文/英文原片名，或缩短台词关键词后再试。"
              : "Try an alternate Chinese/English title or a shorter dialogue phrase."}
          </p>
        </div>
      )}

      {/* Dialogue Quote Matches */}
      {!isLoading && quotes.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--gallery-text-muted)]">
              {lang === "zh"
                ? `台词全文反查 (${quotes.length})`
                : `Dialogue Matches (${quotes.length})`}
            </h3>
          </div>
          <div className="space-y-3">
            {quotes.map((match) => {
              const title =
                lang === "zh"
                  ? match.titleZh || match.titleEn
                  : match.titleEn || match.titleZh;
              const se = formatEpisodeTag(match.season, match.episode);
              const catMeta = isValidCategory(match.category)
                ? CATEGORY_META[match.category]
                : null;
              const workHref = isValidCategory(match.category)
                ? `${galleryBase}/${match.category}/${encodeURIComponent(match.slug)}`
                : null;
              const segments = splitQuoteSnippet(match.snippet);

              return (
                <article
                  key={`${match.workId}-${match.slug}-${match.season ?? ""}-${match.episode ?? ""}`}
                  className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {catMeta && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: catMeta.colorVar }}
                          aria-hidden="true"
                        />
                      )}
                      {workHref ? (
                        <Link
                          href={workHref}
                          onClick={onNavigate}
                          className="truncate text-sm font-semibold text-[var(--gallery-text-primary)] hover:text-[var(--gallery-accent-warm)]"
                        >
                          {title}
                        </Link>
                      ) : (
                        <span className="truncate text-sm font-semibold text-[var(--gallery-text-primary)]">
                          {title}
                        </span>
                      )}
                      {se && (
                        <span className="rounded-md bg-[var(--gallery-bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--gallery-accent-warm)]">
                          {se}
                        </span>
                      )}
                      {match.year && (
                        <span className="font-mono text-[11px] text-[var(--gallery-text-muted)]">
                          {match.year}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-[var(--gallery-text-muted)]">
                      {catMeta
                        ? lang === "zh"
                          ? catMeta.labelZh
                          : catMeta.labelEn
                        : match.category}
                    </span>
                  </div>

                  <blockquote className="mt-2.5 rounded-r-lg border border-[var(--gallery-border)] border-l-[3px] border-l-[var(--gallery-accent-subtitle)] bg-[var(--gallery-bg-card)] px-3 py-2 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                    {segments.map((seg) =>
                      seg.match ? (
                        <mark
                          key={seg.start}
                          className="rounded bg-[var(--gallery-accent-subtitle)]/25 px-0.5 font-semibold text-[var(--gallery-accent-subtitle)]"
                        >
                          {seg.text}
                        </mark>
                      ) : (
                        <span key={seg.start}>{seg.text}</span>
                      ),
                    )}
                  </blockquote>

                  {match.files.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {match.files.slice(0, 3).map((file) => (
                        <Link
                          key={file.id}
                          href={localizeFileHref(file.fileUrl, lang)}
                          onClick={onNavigate}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2.5 py-1 font-mono text-[11px] text-[var(--gallery-text-secondary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45 hover:text-[var(--gallery-text-primary)]"
                        >
                          <span>
                            {file.lang}/{file.zhScript}
                          </span>
                          <span className="text-[var(--gallery-text-muted)]">
                            {file.ext} · {file.lineCount}L
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Title & Filename Metadata Matches */}
      {!isLoading && meta.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--gallery-text-muted)]">
            {lang === "zh"
              ? `片名与字幕文件 (${meta.length})`
              : `Titles & Subtitle Files (${meta.length})`}
          </h3>
          <div className="divide-y divide-[var(--gallery-border)] overflow-hidden rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)]">
            {meta.map((item) => {
              const title =
                lang === "zh"
                  ? item.titleZh || item.titleEn
                  : item.titleEn || item.titleZh;
              const se = formatEpisodeTag(item.season, item.episode);
              const catMeta = isValidCategory(item.category)
                ? CATEGORY_META[item.category]
                : null;
              const workHref = isValidCategory(item.category)
                ? `${galleryBase}/${item.category}/${encodeURIComponent(item.slug)}`
                : null;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {catMeta && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: catMeta.colorVar }}
                          aria-hidden="true"
                        />
                      )}
                      {workHref ? (
                        <Link
                          href={workHref}
                          onClick={onNavigate}
                          className="truncate text-sm font-medium text-[var(--gallery-text-primary)] hover:text-[var(--gallery-accent-warm)]"
                        >
                          {title}
                        </Link>
                      ) : (
                        <span className="truncate text-sm font-medium text-[var(--gallery-text-primary)]">
                          {title}
                        </span>
                      )}
                      {se && (
                        <span className="rounded bg-[var(--gallery-bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--gallery-accent-warm)]">
                          {se}
                        </span>
                      )}
                      {item.year && (
                        <span className="font-mono text-[11px] text-[var(--gallery-text-muted)]">
                          {item.year}
                        </span>
                      )}
                    </div>
                    <p className="truncate font-mono text-[11px] text-[var(--gallery-text-muted)]">
                      {item.path}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-[var(--gallery-text-muted)]">
                      {item.lang}/{item.zhScript} · {item.ext} ·{" "}
                      {formatSize(item.sizeBytes)}
                    </span>
                    <Link
                      href={localizeFileHref(item.fileUrl, lang)}
                      onClick={onNavigate}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-1 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
                    >
                      <span>
                        {item.ext.toLowerCase() === ".sup"
                          ? lang === "zh"
                            ? "下载"
                            : "Download"
                          : lang === "zh"
                            ? "阅读"
                            : "Open"}
                      </span>
                      <ArrowRightIcon className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Modal Footer Link to Full Search Page */}
      {variant === "modal" && trimmed.length > 0 && (
        <div className="flex justify-end border-t border-[var(--gallery-border)] pt-3">
          <Link
            href={fullSearchHref}
            onClick={onNavigate}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gallery-accent-warm)] hover:underline"
          >
            <span>
              {lang === "zh"
                ? "在完整搜索页打开更多结果"
                : "Open full search page"}
            </span>
            <ArrowRightIcon />
          </Link>
        </div>
      )}
    </div>
  );
}
