"use client";

import Link from "next/link";
import { useState } from "react";
import {
  detectSubtitleLanguage,
  encodePathSegments,
} from "@/lib/subtitle-meta";
import { getDirectoryDisplayName } from "./gallery/categoryMeta";
import { ArrowLeftIcon } from "./gallery/GalleryIcons";
import { GalleryTopBar } from "./gallery/GalleryTopBar";

type Props = {
  content: string;
  relativePath: string;
  segments: string[];
  lang: "en" | "zh";
};

function formatByteLength(text: string): string {
  const bytes = new Blob([text]).size;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function SubtitleReaderView({
  content,
  relativePath,
  segments,
  lang,
}: Props) {
  const [copied, setCopied] = useState(false);

  const fileName = segments[segments.length - 1] ?? relativePath;
  const parentSegments = segments.slice(0, -1);
  const parentPath = parentSegments.join("/");
  const fileBase = lang === "zh" ? "/zh/file" : "/file";
  const dirRoot = lang === "zh" ? "/zh/directory" : "/directory";
  const encodedFull = encodePathSegments(relativePath);
  const backHref = parentPath
    ? `${fileBase}/${encodePathSegments(parentPath)}`
    : dirRoot;
  const downloadHref = `/api/download/${encodedFull}`;

  const langInfo = detectSubtitleLanguage(fileName);
  const dotIdx = fileName.lastIndexOf(".");
  const ext = dotIdx > 0 ? fileName.slice(dotIdx + 1).toUpperCase() : "TEXT";
  const lineCount = content ? content.split(/\r?\n/).length : 0;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar
        lang={lang}
        currentPath={`/file/${encodedFull}`}
        activeTab="directory"
      />

      <main className="mx-auto max-w-6xl space-y-5 px-4 pb-12 pt-6 sm:px-8">
        {/* Warm breadcrumb navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <nav
            aria-label={lang === "zh" ? "文件路径导航" : "File breadcrumb"}
            className="flex flex-wrap items-center gap-1.5 text-[var(--gallery-text-secondary)]"
          >
            <Link
              href={backHref}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-1 font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
            >
              <ArrowLeftIcon />
              <span>{lang === "zh" ? "返回目录" : "Back to Folder"}</span>
            </Link>

            <span className="text-[var(--gallery-text-muted)]">/</span>
            <Link
              href={dirRoot}
              className="hover:text-[var(--gallery-accent-warm)] hover:underline"
            >
              {lang === "zh" ? "目录" : "Directory"}
            </Link>

            {parentSegments.map((seg, idx) => {
              const partial = parentSegments.slice(0, idx + 1).join("/");
              const displaySeg =
                idx === 0 ? getDirectoryDisplayName(seg, lang) : seg;
              return (
                <span
                  key={partial}
                  className="inline-flex items-center gap-1.5"
                >
                  <span className="text-[var(--gallery-text-muted)]">/</span>
                  <Link
                    href={`${fileBase}/${encodePathSegments(partial)}`}
                    className="hover:text-[var(--gallery-accent-warm)] hover:underline"
                  >
                    {displaySeg}
                  </Link>
                </span>
              );
            })}
          </nav>
        </div>

        {/* File header & actions */}
        <header className="flex flex-col gap-4 rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1 className="break-all font-mono text-sm font-semibold text-[var(--gallery-text-primary)] sm:text-base">
              {fileName}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  langInfo.code === "bilingual"
                    ? "bg-[var(--gallery-accent-subtitle-soft)] text-[var(--gallery-accent-subtitle)]"
                    : "border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-secondary)]"
                }`}
              >
                {lang === "zh" ? langInfo.labelZh : langInfo.labelEn}
              </span>
              <span className="rounded-md border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--gallery-text-muted)]">
                {ext}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
                {lineCount.toLocaleString()} {lang === "zh" ? "行" : "lines"} ·{" "}
                {formatByteLength(content)}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-4 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45"
            >
              <span>
                {copied
                  ? lang === "zh"
                    ? "已复制"
                    : "Copied"
                  : lang === "zh"
                    ? "复制全文"
                    : "Copy Text"}
              </span>
            </button>
            <a
              href={downloadHref}
              download={fileName}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--gallery-accent-warm)] px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
              <span>{lang === "zh" ? "下载原文件" : "Download"}</span>
            </a>
          </div>
        </header>

        <section
          aria-label={lang === "zh" ? "字幕文本内容" : "Subtitle content"}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard readers need focus here to scroll the subtitle without moving the whole page.
          tabIndex={0}
          className="h-[72vh] min-h-[460px] w-full resize-y overflow-auto rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-5 text-[var(--gallery-text-primary)] focus:border-[var(--gallery-accent-warm)] focus:outline-none sm:p-6"
        >
          <pre className="select-text whitespace-pre-wrap wrap-anywhere font-mono text-[13px] leading-relaxed">
            {content}
          </pre>
        </section>
      </main>
    </div>
  );
}
