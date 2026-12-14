"use client";

import Link from "next/link";
import { useState } from "react";
import type { WorkSubtitleTree } from "@/lib/gallery";

type Props = {
  tree: WorkSubtitleTree;
  lang: "en" | "zh";
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function encodeFileSegments(relPath: string): string {
  return relPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function SubtitleArchiveBrowser({ tree, lang }: Props) {
  const [activeSeasonKey, setActiveSeasonKey] = useState<string>(
    tree.seasons[0]?.seasonKey ?? "",
  );

  if (tree.seasons.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-6 py-10 text-center text-sm text-[var(--gallery-text-secondary)]">
        {lang === "zh"
          ? "当前作品目录下未检测到可预览的字幕文件，可点击右上角前往目录浏览原始文件。"
          : "No subtitle files detected directly in this work directory. Try opening Directory view."}
      </div>
    );
  }

  const activeSeason =
    tree.seasons.find((s) => s.seasonKey === activeSeasonKey) ??
    tree.seasons[0];
  const fileViewBase = lang === "zh" ? "/zh/file" : "/file";

  return (
    <div className="space-y-5">
      {/* Season tabs when multiple seasons exist */}
      {tree.seasons.length > 1 && (
        <div
          role="tablist"
          aria-label={lang === "zh" ? "分季选择" : "Seasons"}
          className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1"
        >
          {tree.seasons.map((season) => {
            const isActive = season.seasonKey === activeSeason.seasonKey;
            return (
              <button
                key={season.seasonKey}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSeasonKey(season.seasonKey)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-medium transition-colors ${
                  isActive
                    ? "border-[var(--gallery-accent-warm)] bg-[var(--gallery-accent-warm)] text-white"
                    : "border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-secondary)] hover:text-[var(--gallery-text-primary)]"
                }`}
              >
                <span>{lang === "zh" ? season.labelZh : season.labelEn}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isActive
                      ? "text-white/85"
                      : "text-[var(--gallery-text-muted)]"
                  }`}
                >
                  {season.fileCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Episodes & subtitle file rows */}
      <div className="overflow-hidden rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]">
        {activeSeason.episodes.map((episode, epIdx) => (
          <div
            key={episode.episodeKey}
            className={
              epIdx > 0 ? "border-t border-[var(--gallery-border)]" : undefined
            }
          >
            <div className="flex items-center justify-between bg-[var(--gallery-bg-surface)]/75 px-4 py-2.5 sm:px-6">
              <div className="flex items-center gap-2.5">
                {episode.episodeKey !== "General" &&
                  episode.episodeKey !== "Feature" && (
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--gallery-accent-warm)]">
                      {episode.episodeKey}
                    </span>
                  )}
                <span className="text-xs font-medium text-[var(--gallery-text-primary)]">
                  {lang === "zh" ? episode.labelZh : episode.labelEn}
                </span>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                {episode.files.length}{" "}
                {lang === "zh"
                  ? "个文件"
                  : episode.files.length === 1
                    ? "file"
                    : "files"}
              </span>
            </div>

            <ul className="divide-y divide-[var(--gallery-border)]/70">
              {episode.files.map((file) => {
                const encodedRel = encodeFileSegments(file.relPath);
                const readHref = `${fileViewBase}/${encodedRel}`;
                const downloadHref = `/api/download/${encodedRel}`;
                const isBilingual = file.langCode === "bilingual";

                return (
                  <li
                    key={file.relPath}
                    className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-[var(--gallery-bg-surface)]/45 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${
                            isBilingual
                              ? "bg-[var(--gallery-accent-subtitle-soft)] text-[var(--gallery-accent-subtitle)]"
                              : "border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] text-[var(--gallery-text-secondary)]"
                          }`}
                        >
                          {lang === "zh" ? file.langLabelZh : file.langLabelEn}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-[var(--gallery-border)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--gallery-text-muted)]">
                          {file.ext}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                          {formatFileSize(file.sizeBytes)}
                        </span>
                      </div>
                      <p className="truncate font-mono text-xs text-[var(--gallery-text-primary)]">
                        {file.name}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Link
                        href={readHref}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/50 hover:text-[var(--gallery-accent-warm)]"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.75}
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        >
                          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                        <span>{lang === "zh" ? "在线阅读" : "Read"}</span>
                      </Link>
                      <a
                        href={downloadHref}
                        download={file.name}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--gallery-accent-warm)] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.75}
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" x2="12" y1="15" y2="3" />
                        </svg>
                        <span>{lang === "zh" ? "下载" : "Download"}</span>
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
