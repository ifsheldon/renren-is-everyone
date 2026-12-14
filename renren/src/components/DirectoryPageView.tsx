import Link from "next/link";
import type { FileEntry } from "@/lib/files";
import {
  findGalleryWorkByRelPath,
  GalleryUnavailableError,
} from "@/lib/gallery";
import { encodePathSegments } from "@/lib/subtitle-meta";
import { FileExplorer } from "./FileExplorer";
import { getDirectoryDisplayName } from "./gallery/categoryMeta";
import { ArrowLeftIcon, ArrowRightIcon } from "./gallery/GalleryIcons";
import { archiveSummary } from "./gallery/GalleryPages";
import { GalleryTopBar } from "./gallery/GalleryTopBar";

type Props = {
  files: FileEntry[];
  currentPath?: string;
  segments?: string[];
  lang: "en" | "zh";
};

export async function DirectoryPageView({
  files,
  currentPath = "",
  segments = [],
  lang,
}: Props) {
  const isRoot = currentPath === "";
  const encodedPath = encodePathSegments(currentPath);
  const topBarPath = isRoot ? "/directory" : `/file/${encodedPath}`;
  const fileBase = lang === "zh" ? "/zh/file" : "/file";
  const dirRoot = lang === "zh" ? "/zh/directory" : "/directory";
  const galleryHome = lang === "zh" ? "/zh/gallery" : "/gallery";

  const parentSegments = segments.slice(0, -1);
  const parentHref =
    parentSegments.length > 0
      ? `${fileBase}/${encodePathSegments(parentSegments.join("/"))}`
      : dirRoot;

  const matchingWork = isRoot
    ? null
    : await findGalleryWorkByRelPath(currentPath).catch((error) => {
        if (!(error instanceof GalleryUnavailableError)) throw error;
        return null;
      });

  const currentSegment = segments[segments.length - 1] ?? currentPath;
  const currentTitle = isRoot
    ? lang === "zh"
      ? "人人字幕档案目录"
      : "RenRen Archive Directory"
    : segments.length === 1
      ? getDirectoryDisplayName(currentSegment, lang)
      : currentSegment;

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar
        lang={lang}
        currentPath={topBarPath}
        activeTab="directory"
      />

      <main className="mx-auto max-w-7xl px-4 pb-20 pt-6 sm:px-8 sm:pt-9">
        {isRoot ? (
          <header className="mb-10 rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-6 py-8 sm:px-9 sm:py-10">
            <div className="max-w-2xl space-y-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-1 font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--gallery-accent-subtitle)]"
                  aria-hidden="true"
                />
                {await archiveSummary(lang)}
              </span>
              <h1 className="font-display text-3xl leading-tight tracking-tight text-[var(--gallery-text-primary)] sm:text-5xl">
                {currentTitle}
              </h1>
              <p className="text-sm leading-relaxed text-[var(--gallery-text-secondary)]">
                {lang === "zh"
                  ? "按照影视类型、首字母与季/集整理的全部字幕档案。"
                  : "All preserved subtitle files organized by media shelf, index drawer, and season."}
              </p>
            </div>
          </header>
        ) : (
          <header className="mb-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <nav
                aria-label={
                  lang === "zh" ? "目录面包屑" : "Directory breadcrumb"
                }
                className="flex flex-wrap items-center gap-1.5 text-[var(--gallery-text-secondary)]"
              >
                <Link
                  href={parentHref}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-1 font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
                >
                  <ArrowLeftIcon />
                  <span>{lang === "zh" ? "返回上一级" : "Up One Level"}</span>
                </Link>

                <span className="text-[var(--gallery-text-muted)]">/</span>
                <Link
                  href={dirRoot}
                  className="hover:text-[var(--gallery-accent-warm)] hover:underline"
                >
                  {lang === "zh" ? "根目录" : "Root"}
                </Link>

                {segments.map((seg, idx) => {
                  const isLast = idx === segments.length - 1;
                  const partial = segments.slice(0, idx + 1).join("/");
                  const displaySeg =
                    idx === 0 ? getDirectoryDisplayName(seg, lang) : seg;
                  return (
                    <span
                      key={partial}
                      className="inline-flex items-center gap-1.5"
                    >
                      <span className="text-[var(--gallery-text-muted)]">
                        /
                      </span>
                      {isLast ? (
                        <span className="font-medium text-[var(--gallery-text-primary)]">
                          {displaySeg}
                        </span>
                      ) : (
                        <Link
                          href={`${fileBase}/${encodePathSegments(partial)}`}
                          className="hover:text-[var(--gallery-accent-warm)] hover:underline"
                        >
                          {displaySeg}
                        </Link>
                      )}
                    </span>
                  );
                })}
              </nav>

              {matchingWork && (
                <Link
                  href={`${galleryHome}/${matchingWork.category}/${encodeURIComponent(matchingWork.slug)}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--gallery-accent-warm)] px-4 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <span>
                    {lang === "zh"
                      ? "在画廊查看海报与简介"
                      : "View Poster & Story in Gallery"}
                  </span>
                  <ArrowRightIcon />
                </Link>
              )}
            </div>

            <div className="border-b border-[var(--gallery-border)] pb-5">
              <h1 className="font-display break-words text-3xl tracking-tight text-[var(--gallery-text-primary)] sm:text-4xl">
                {matchingWork
                  ? lang === "zh"
                    ? matchingWork.titleZh
                    : matchingWork.titleEn
                  : currentTitle}
              </h1>
            </div>
          </header>
        )}

        <FileExplorer files={files} currentPath={currentPath} lang={lang} />
      </main>
    </div>
  );
}
