"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { FileEntry } from "@/lib/files";
import { isValidCategory } from "@/lib/gallery-types";
import {
  buildFileUrl,
  detectSubtitleLanguage,
  encodePathSegments,
  isLetterBucketList,
} from "@/lib/subtitle-meta";
import { CATEGORY_META } from "./gallery/categoryMeta";
import { ArrowRightIcon, CloseIcon, SearchIcon } from "./gallery/GalleryIcons";

type Props = {
  files: FileEntry[];
  currentPath?: string;
  lang?: "en" | "zh";
};

const SPECIAL_ROOT_META: Record<
  string,
  { labelZh: string; labelEn: string; descZh: string; descEn: string }
> = {
  _unidentified_md5: {
    labelZh: "待归档校验文件",
    labelEn: "Unidentified MD5",
    descZh: "保留的原始散列命名字幕档案",
    descEn: "Preserved hash-named subtitle files pending identification",
  },
  other: {
    labelZh: "其他杂项",
    labelEn: "Other Archives",
    descZh: "未列入标准影视分类的零散字幕",
    descEn: "Miscellaneous subtitles outside standard media shelves",
  },
};

const CATEGORY_DESC: Record<string, { zh: string; en: string }> = {
  tv: {
    zh: "美剧、英剧、日剧、韩剧多季归档",
    en: "Multi-season series & dramas",
  },
  movies: {
    zh: "院线电影、文艺经典与剧场版",
    en: "Feature films & cinema classics",
  },
  animation: { zh: "动画番剧与动画长片", en: "Animated series & features" },
  documentaries: {
    zh: "自然、人文、历史与科学纪录片",
    en: "Nature, history & non-fiction",
  },
  variety: {
    zh: "访谈、真人秀与颁奖礼舞台",
    en: "Talk shows, reality & live stages",
  },
  courses: {
    zh: "哈佛、耶鲁、MIT 等高校公开课",
    en: "University open lectures & courses",
  },
};

function FolderIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.75}
      stroke="currentColor"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
      />
    </svg>
  );
}

function FileTextIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.75}
      stroke="currentColor"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
      />
    </svg>
  );
}

export function FileExplorer({ files, currentPath = "", lang = "en" }: Props) {
  const [filterQuery, setFilterQuery] = useState("");
  const baseUrl = lang === "zh" ? "/zh/file" : "/file";

  const isRoot = currentPath === "";
  const isLetterGrid =
    !isRoot &&
    files.every((f) => f.isDirectory) &&
    isLetterBucketList(files.map((f) => f.name));

  const filteredFiles = useMemo(() => {
    const trimmed = filterQuery.trim().toLowerCase();
    if (!trimmed) return files;
    return files.filter((f) => f.name.toLowerCase().includes(trimmed));
  }, [files, filterQuery]);

  if (files.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-6 py-16 text-center">
        <p className="font-display text-2xl text-[var(--gallery-text-primary)]">
          {lang === "zh" ? "此目录暂无文件" : "This directory is empty"}
        </p>
        <p className="mt-1.5 text-xs text-[var(--gallery-text-secondary)]">
          {lang === "zh"
            ? "请返回上一级继续浏览其他档案。"
            : "Return to the parent folder to keep browsing."}
        </p>
      </div>
    );
  }

  // 1. Root Category Shelf Cards (6 main media shelves first, archival special dirs at bottom)
  if (isRoot) {
    const ROOT_ORDER = [
      "tv",
      "movies",
      "animation",
      "documentaries",
      "variety",
      "courses",
      "other",
      "_unidentified_md5",
    ];
    const orderedRoot = [...files].sort((a, b) => {
      const ia = ROOT_ORDER.indexOf(a.name);
      const ib = ROOT_ORDER.indexOf(b.name);
      const ra = ia === -1 ? 999 : ia;
      const rb = ib === -1 ? 999 : ib;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });

    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {orderedRoot.map((entry) => {
          const href = `${baseUrl}/${encodePathSegments(entry.path)}`;
          if (isValidCategory(entry.name)) {
            const meta = CATEGORY_META[entry.name];
            const desc = CATEGORY_DESC[entry.name];
            return (
              <Link
                key={entry.path}
                href={href}
                className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-5 transition-all duration-300 hover:-translate-y-0.5 hover:border-[var(--gallery-accent-warm)]/45"
                style={{
                  boxShadow: "var(--gallery-shadow-card)",
                  backgroundImage: `radial-gradient(circle at 92% 12%, color-mix(in srgb, ${meta.colorVar} 14%, transparent), transparent 60%)`,
                }}
              >
                <div>
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)]"
                    style={{ color: meta.colorVar }}
                  >
                    <FolderIcon className="h-4.5 w-4.5" />
                  </span>
                </div>

                <div className="mt-5">
                  <h2 className="font-display text-2xl text-[var(--gallery-text-primary)] transition-colors group-hover:text-[var(--gallery-accent-warm)]">
                    {lang === "zh" ? meta.labelZh : meta.labelEn}
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                    {lang === "zh" ? desc.zh : desc.en}
                  </p>
                </div>

                <div className="mt-4 flex items-center gap-1.5 text-xs font-medium text-[var(--gallery-accent-warm)] opacity-85 transition-opacity group-hover:opacity-100">
                  <span>{lang === "zh" ? "打开书架" : "Open shelf"}</span>
                  <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            );
          }

          const special = SPECIAL_ROOT_META[entry.name];
          return (
            <Link
              key={entry.path}
              href={href}
              className="group flex flex-col justify-between rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)]/80 p-5 transition-colors hover:border-[var(--gallery-accent-warm)]/40 hover:bg-[var(--gallery-bg-card)]"
            >
              <div>
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-muted)]">
                  <FolderIcon className="h-4.5 w-4.5" />
                </span>
              </div>
              <div className="mt-5">
                <h2 className="font-display text-xl text-[var(--gallery-text-primary)] transition-colors group-hover:text-[var(--gallery-accent-warm)]">
                  {special
                    ? lang === "zh"
                      ? special.labelZh
                      : special.labelEn
                    : entry.name}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                  {special
                    ? lang === "zh"
                      ? special.descZh
                      : special.descEn
                    : lang === "zh"
                      ? "原始归档文件夹"
                      : "Archive directory"}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    );
  }

  // 2. Tactile A-Z / 0-9 Index Drawer Tiles
  if (isLetterGrid) {
    return (
      <div className="space-y-4">
        <p className="text-xs text-[var(--gallery-text-secondary)]">
          {lang === "zh"
            ? "按英文首字母索引柜检索档案"
            : "Browse works by alphabetical index drawer"}
        </p>
        <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-6 md:grid-cols-9 lg:grid-cols-10">
          {files.map((bucket) => (
            <Link
              key={bucket.path}
              href={`${baseUrl}/${encodePathSegments(bucket.path)}`}
              className="group flex aspect-[4/3] flex-col items-center justify-center rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--gallery-accent-warm)]/50"
              style={{ boxShadow: "var(--gallery-shadow-card)" }}
            >
              <span className="font-display text-2xl sm:text-3xl text-[var(--gallery-text-primary)] transition-colors group-hover:text-[var(--gallery-accent-warm)]">
                {bucket.name}
              </span>
            </Link>
          ))}
        </div>
      </div>
    );
  }

  // 3. Standard Folder & Subtitle File Listing with quick filter + direct Read/Download
  const dirs = filteredFiles.filter((f) => f.isDirectory);
  const subFiles = filteredFiles.filter((f) => !f.isDirectory);

  return (
    <div className="space-y-5">
      {files.length > 8 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gallery-text-muted)]" />
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={
                lang === "zh"
                  ? "筛选当前目录下的作品或文件名…"
                  : "Filter folders or filenames…"
              }
              aria-label={
                lang === "zh" ? "筛选当前目录" : "Filter current directory"
              }
              className="h-9 w-full rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] pl-8 pr-8 text-xs text-[var(--gallery-text-primary)] placeholder:text-[var(--gallery-text-muted)] focus:border-[var(--gallery-accent-warm)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {filterQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setFilterQuery("")}
                aria-label={lang === "zh" ? "清空筛选" : "Clear filter"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-full p-0.5 text-[var(--gallery-text-muted)] hover:text-[var(--gallery-text-primary)]"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <span className="font-mono text-xs tabular-nums text-[var(--gallery-text-muted)]">
            {filteredFiles.length} / {files.length}{" "}
            {lang === "zh" ? "项" : files.length === 1 ? "item" : "items"}
          </span>
        </div>
      )}

      {filteredFiles.length === 0 ? (
        <div className="rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-6 py-12 text-center">
          <p className="font-display text-xl text-[var(--gallery-text-primary)]">
            {lang === "zh"
              ? "没有匹配的文件或子目录"
              : "No matching entries in this folder"}
          </p>
          <button
            type="button"
            onClick={() => setFilterQuery("")}
            className="mt-4 cursor-pointer rounded-full bg-[var(--gallery-accent-warm)] px-4 py-1.5 text-xs font-semibold text-white"
          >
            {lang === "zh" ? "清空筛选" : "Clear filter"}
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {dirs.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {dirs.map((dir) => (
                <Link
                  key={dir.path}
                  href={`${baseUrl}/${encodePathSegments(dir.path)}`}
                  className="group flex items-center gap-3.5 rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-4 py-3.5 transition-all duration-200 hover:border-[var(--gallery-accent-warm)]/45"
                >
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--gallery-accent-subtitle-soft)] text-[var(--gallery-accent-subtitle)]">
                    <FolderIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-medium text-[var(--gallery-text-primary)] transition-colors group-hover:text-[var(--gallery-accent-warm)]">
                      {dir.name}
                    </h2>
                  </div>
                  <ArrowRightIcon className="h-3.5 w-3.5 text-[var(--gallery-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--gallery-accent-warm)]" />
                </Link>
              ))}
            </div>
          )}

          {subFiles.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)]">
              <ul className="divide-y divide-[var(--gallery-border)]/75">
                {subFiles.map((file) => {
                  const encodedRel = encodePathSegments(file.path);
                  const readHref = buildFileUrl(file.path, lang);
                  const downloadHref = `/api/download/${encodedRel}`;
                  const langInfo = detectSubtitleLanguage(file.name);
                  const dotIndex = file.name.lastIndexOf(".");
                  const ext =
                    dotIndex > 0
                      ? file.name.slice(dotIndex + 1).toUpperCase()
                      : "FILE";
                  const isBilingual = langInfo.code === "bilingual";

                  return (
                    <li
                      key={file.path}
                      className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-[var(--gallery-bg-surface)]/45 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                    >
                      <a
                        href={readHref}
                        className="group flex min-w-0 flex-1 items-center gap-3"
                      >
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] text-[var(--gallery-text-secondary)] group-hover:text-[var(--gallery-accent-warm)]">
                          <FileTextIcon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="truncate font-mono text-xs font-medium text-[var(--gallery-text-primary)] group-hover:text-[var(--gallery-accent-warm)]">
                            {file.name}
                          </p>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                isBilingual
                                  ? "bg-[var(--gallery-accent-subtitle-soft)] text-[var(--gallery-accent-subtitle)]"
                                  : "border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] text-[var(--gallery-text-secondary)]"
                              }`}
                            >
                              {lang === "zh"
                                ? langInfo.labelZh
                                : langInfo.labelEn}
                            </span>
                            <span className="rounded border border-[var(--gallery-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--gallery-text-muted)]">
                              {ext}
                            </span>
                          </div>
                        </div>
                      </a>

                      <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
                        {readHref !== downloadHref && (
                          <Link
                            href={readHref}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-3 py-1 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45 hover:text-[var(--gallery-accent-warm)]"
                          >
                            {lang === "zh" ? "阅读" : "Read"}
                          </Link>
                        )}
                        <a
                          href={downloadHref}
                          download={file.name}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--gallery-accent-warm)] px-3 py-1 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                        >
                          {lang === "zh" ? "下载" : "Download"}
                        </a>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
