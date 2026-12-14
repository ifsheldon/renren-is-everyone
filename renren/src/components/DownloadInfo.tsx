"use client";

import { useEffect, useState } from "react";
import { CloseIcon } from "./gallery/GalleryIcons";

type Props = {
  lang?: "en" | "zh";
};

export function DownloadInfo({ lang = "en" }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [content, setContent] = useState("");

  useEffect(() => {
    if (isOpen && !content) {
      fetch("/download-instruction.md")
        .then((res) => res.text())
        .then((text) => setContent(text))
        .catch((err) => console.error("Failed to load instructions:", err));
    }
  }, [isOpen, content]);

  const title = lang === "zh" ? "批量下载与命令行指南" : "Bulk Download Guide";

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:border-[var(--gallery-accent-warm)]/40 hover:text-[var(--gallery-text-primary)] md:px-2.5"
        title={title}
        aria-label={title}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.75}
          stroke="currentColor"
          className="h-3.5 w-3.5 shrink-0"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
          />
        </svg>
        <span className="hidden md:inline">
          {lang === "zh" ? "下载说明" : "Guide"}
        </span>
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="download-guide-title"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
        >
          <button
            type="button"
            className="absolute inset-0 h-full w-full cursor-default bg-black/55 backdrop-blur-xs"
            onClick={() => setIsOpen(false)}
            aria-label={lang === "zh" ? "关闭弹窗" : "Close modal"}
          />
          <div
            className="relative z-10 w-full max-w-lg rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-6 text-[var(--gallery-text-primary)]"
            style={{ boxShadow: "var(--gallery-shadow-card)" }}
          >
            <div className="mb-4 flex items-center justify-between gap-4 border-b border-[var(--gallery-border)] pb-3">
              <h2 id="download-guide-title" className="font-display text-2xl">
                {title}
              </h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={lang === "zh" ? "关闭" : "Close"}
                className="cursor-pointer rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-1.5 text-[var(--gallery-text-secondary)] transition-colors hover:text-[var(--gallery-text-primary)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            {content ? (
              <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4 font-mono text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                {content}
              </div>
            ) : (
              <div className="flex justify-center py-8">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--gallery-border)] border-t-[var(--gallery-accent-warm)]" />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
