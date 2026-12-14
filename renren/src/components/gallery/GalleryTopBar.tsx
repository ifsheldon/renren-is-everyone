"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AgentsInfo } from "@/components/AgentsInfo";
import { DownloadInfo } from "@/components/DownloadInfo";
import { GlobalSearchModal } from "@/components/GlobalSearchModal";
import type { Locale } from "@/lib/site";

type ThemeMode = "light" | "dark";

type Props = {
  lang: Locale;
  /** Path relative to the language root, e.g. "/gallery", "/", or "/file/tv" */
  currentPath: string;
  activeTab?: "gallery" | "directory" | "search";
};

const STORAGE_KEY = "renren-gallery-theme";

function detectCurrentTheme(): ThemeMode {
  if (typeof window === "undefined") {
    return "light";
  }
  const attr = document.documentElement.dataset.galleryTheme;
  if (attr === "light" || attr === "dark") {
    return attr;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function GalleryTopBar({
  lang,
  currentPath,
  activeTab = "gallery",
}: Props) {
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTheme(detectCurrentTheme());
    setMounted(true);

    // Follow OS theme changes live unless user manually picked a preference
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored !== "light" && stored !== "dark") {
        setTheme(media.matches ? "dark" : "light");
      }
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  const toggleTheme = () => {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.galleryTheme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  };

  const normalized = currentPath.startsWith("/")
    ? currentPath
    : `/${currentPath}`;
  const switchLangHref =
    lang === "en"
      ? normalized === "/"
        ? "/zh"
        : `/zh${normalized}`
      : normalized;

  const galleryHomeHref = lang === "zh" ? "/zh" : "/";
  const directoryHref = lang === "zh" ? "/zh/directory" : "/directory";
  const isGallery = activeTab === "gallery";

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--gallery-border)] bg-[var(--gallery-bg-canvas)]/90 backdrop-blur-md transition-colors duration-300">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-5">
          <Link
            href={galleryHomeHref}
            className="flex min-w-0 items-center gap-1.5 text-[var(--gallery-text-primary)] transition-opacity hover:opacity-85 sm:gap-2.5"
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--gallery-accent-subtitle)] sm:h-2.5 sm:w-2.5"
              aria-hidden="true"
            />
            <span className="truncate font-display text-[18px] tracking-tight sm:text-2xl">
              RenRen is Everyone
            </span>
          </Link>

          <nav
            aria-label={lang === "zh" ? "主导航" : "Primary navigation"}
            className="hidden items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-0.5 text-xs font-medium sm:flex"
          >
            <Link
              href={galleryHomeHref}
              className={`rounded-full px-3 py-1 transition-colors ${
                isGallery
                  ? "bg-[var(--gallery-bg-card)] text-[var(--gallery-text-primary)] shadow-xs"
                  : "text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
              }`}
            >
              {lang === "zh" ? "画廊" : "Gallery"}
            </Link>
            <Link
              href={directoryHref}
              className={`rounded-full px-3 py-1 transition-colors ${
                activeTab === "directory"
                  ? "bg-[var(--gallery-bg-card)] text-[var(--gallery-text-primary)] shadow-xs"
                  : "text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
              }`}
            >
              {lang === "zh" ? "目录" : "Directory"}
            </Link>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Link
            href={isGallery ? directoryHref : galleryHomeHref}
            className="rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2.5 py-1.5 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:text-[var(--gallery-text-primary)] sm:hidden"
          >
            {isGallery
              ? lang === "zh"
                ? "目录"
                : "Files"
              : lang === "zh"
                ? "画廊"
                : "Gallery"}
          </Link>

          <GlobalSearchModal lang={lang} />
          <AgentsInfo lang={lang} />
          <DownloadInfo lang={lang} />

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              lang === "zh"
                ? theme === "dark"
                  ? "切换为白昼书房亮色主题"
                  : "切换为深夜放映暗色主题"
                : theme === "dark"
                  ? "Switch to warm daylight theme"
                  : "Switch to warm screening room dark theme"
            }
            title={
              lang === "zh"
                ? theme === "dark"
                  ? "白昼书房"
                  : "深夜放映"
                : theme === "dark"
                  ? "Daylight Room"
                  : "Screening Room"
            }
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:border-[var(--gallery-accent-warm)]/40 hover:text-[var(--gallery-text-primary)] sm:px-3"
          >
            {mounted && theme === "dark" ? (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  className="h-3.5 w-3.5 text-[var(--gallery-accent-subtitle)]"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                </svg>
                <span className="hidden sm:inline">
                  {lang === "zh" ? "白昼" : "Light"}
                </span>
              </>
            ) : (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  className="h-3.5 w-3.5 text-[var(--gallery-accent-warm)]"
                  aria-hidden="true"
                >
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
                <span className="hidden sm:inline">
                  {lang === "zh" ? "深夜" : "Dark"}
                </span>
              </>
            )}
          </button>

          {activeTab === "search" ? (
            <SearchLanguageLink lang={lang} href={switchLangHref} />
          ) : (
            <LanguageLink lang={lang} href={switchLangHref} />
          )}
        </div>
      </div>
    </header>
  );
}

type LanguageProps = { lang: Props["lang"]; href: string };

function SearchLanguageLink({ lang, href }: LanguageProps) {
  // Next updates this hook after the search page replaces its URL.
  const qs = useSearchParams()?.toString();
  return <LanguageLink lang={lang} href={qs ? `${href}?${qs}` : href} />;
}

function LanguageLink({ lang, href }: LanguageProps) {
  // Changing language needs a fresh document because Next caches the root layout.
  const targetLanguage = lang === "en" ? "zh-Hans" : "en";
  return (
    <a
      href={href}
      hrefLang={targetLanguage}
      lang={targetLanguage}
      className="inline-flex h-8 items-center rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2.5 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/40 hover:bg-[var(--gallery-bg-surface)] sm:px-3.5"
    >
      <span className="sm:hidden">{lang === "en" ? "中" : "EN"}</span>
      <span className="hidden sm:inline">
        {lang === "en" ? "中文" : "English"}
      </span>
    </a>
  );
}
