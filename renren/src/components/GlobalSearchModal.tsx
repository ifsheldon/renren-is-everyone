"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { ActionModal } from "./ActionModal";
import { SearchIcon } from "./gallery/GalleryIcons";
import { SearchExperience } from "./SearchExperience";

type Props = {
  lang: "en" | "zh";
};

/**
 * Top bar global search trigger (`⌘K` / `Ctrl+K`) opening an instant portal modal
 * connected to `/api/search` for full-archive title & dialogue lookup.
 */
export function GlobalSearchModal({ lang }: Props) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        !e.repeat &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Keep keyboard users at the invoking control after Escape or dismissal.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [isOpen]);

  const titleId = `global-search-modal-title-${lang}`;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={
          lang === "zh"
            ? "打开全库与台词搜索 (⌘K)"
            : "Open global archive search (⌘K)"
        }
        title={lang === "zh" ? "全库与台词搜索 (⌘K)" : "Global Search (⌘K)"}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-2 text-xs font-medium text-[var(--gallery-text-secondary)] transition-colors hover:border-[var(--gallery-accent-warm)]/40 hover:text-[var(--gallery-text-primary)] sm:px-3"
      >
        <SearchIcon className="h-3.5 w-3.5 text-[var(--gallery-accent-warm)]" />
        <span className="hidden sm:inline">
          {lang === "zh" ? "搜全库" : "Search"}
        </span>
        <kbd className="hidden rounded border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-1 py-0.5 font-mono text-[10px] leading-none text-[var(--gallery-text-muted)] md:inline-block">
          ⌘K
        </kbd>
      </button>

      <ActionModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        titleId={titleId}
        title={
          lang === "zh" ? "全库与台词搜索" : "Search All Subtitles & Quotes"
        }
        subtitle={
          lang === "zh"
            ? "实时检索全部 5,810 部作品、317,940 份字幕文件与中英台词对白。"
            : "Query all 5,810 works, 317,940 subtitle tracks, and full-text dialogue across the archive."
        }
        closeLabel={lang === "zh" ? "关闭搜索窗口" : "Close search modal"}
      >
        <SearchExperience
          lang={lang}
          variant="modal"
          autoFocus
          onNavigate={() => setIsOpen(false)}
        />
      </ActionModal>
    </>
  );
}
