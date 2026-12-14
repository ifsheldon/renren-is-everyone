"use client";

import { useState } from "react";
import { ActionModal, CopyButton } from "./ActionModal";
import { ExternalLinkIcon } from "./gallery/GalleryIcons";

type Props = {
  lang?: "en" | "zh";
};

const HF_URL =
  "https://huggingface.co/datasets/renren-archive/renren-subtitles";
const DUCKDB_SNIPPET = `SELECT id, path, title_zh, title_en, season, episode, lang
FROM 'hf://datasets/renren-archive/renren-subtitles/catalog.parquet'
WHERE title_zh LIKE '%绝命毒师%'
ORDER BY season, episode;`;

const CLI_SNIPPET = `# Search titles & season/episode (~20 MiB catalog.parquet on first run)
bunx renren-sub-search --yes search "绝命毒师" --season 1 --episode 3

# Search dialogue quotes & download one file via HTTP Range (~1-2 MiB)
bunx renren-sub-search --yes quote "winter is coming"
bunx renren-sub-search --yes fetch <id_or_path> -o subtitle.ass`;

const RESILIO_CLEANED = "BFPXVGTDY2PK5PPYKP4HCN6CYG5JYFQGE";
const RESILIO_ORIGINAL = "BNMCIUVQAKGNAQITZOJSERISPZHZWA2X7";

export function DownloadInfo({ lang = "en" }: Props) {
  const [isOpen, setIsOpen] = useState(false);

  const isZh = lang === "zh";
  const title = isZh ? "数据集与批量下载指南" : "Dataset & Bulk Download Guide";
  const subtitle = isZh
    ? "支持 Hugging Face Parquet/DuckDB、CLI 单集按需拉取，以及 Resilio Sync 全量同步。"
    : "Access all 317,940 subtitles via Hugging Face Parquet/DuckDB, CLI Range fetch, or Resilio Sync.";
  const copyLabel = isZh ? "复制" : "Copy";
  const copiedLabel = isZh ? "已复制" : "Copied";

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
        <span className="hidden md:inline">{isZh ? "下载说明" : "Guide"}</span>
      </button>

      <ActionModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        titleId="download-guide-title"
        title={title}
        subtitle={subtitle}
        closeLabel={isZh ? "关闭弹窗" : "Close modal"}
      >
        <div className="space-y-4">
          {/* 1. Hugging Face + DuckDB */}
          <section className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
                  {isZh
                    ? "Hugging Face 数据集（Parquet + 全文索引）"
                    : "Hugging Face Dataset (Parquet + FTS5)"}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                  {isZh
                    ? "含 catalog.parquet（~20 MiB）、61 个 Zstd 数据分片与台词全文索引。"
                    : "Includes catalog.parquet (~20 MiB), 61 Zstd shards, and SQLite FTS5 dialogue index."}
                </p>
              </div>
              <a
                href={HF_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--gallery-accent-warm)]/40 bg-[var(--gallery-accent-warm)]/12 px-3 py-1 text-xs font-medium text-[var(--gallery-accent-warm)] transition-colors hover:bg-[var(--gallery-accent-warm)]/20"
              >
                <span>renren-archive/renren-subtitles</span>
                <ExternalLinkIcon className="h-3 w-3" />
              </a>
            </div>
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--gallery-text-muted)]">
                  {isZh ? "DuckDB 直查目录示例" : "DuckDB Direct Query"}
                </span>
                <CopyButton
                  text={DUCKDB_SNIPPET}
                  label={copyLabel}
                  copiedLabel={copiedLabel}
                />
              </div>
              <pre className="overflow-x-auto rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gallery-text-secondary)]">
                {DUCKDB_SNIPPET}
              </pre>
            </div>
          </section>

          {/* 2. CLI */}
          <section className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
                  {isZh
                    ? "命令行工具（bunx / npx 免编译）"
                    : "CLI Tool (bunx / npx)"}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                  {isZh
                    ? "按片名/台词搜索，并通过 HTTP Range 仅拉取单集（~1–2 MiB）。"
                    : "Search titles or quotes and fetch single subtitles via HTTP Range (~1–2 MiB)."}
                </p>
              </div>
              <CopyButton
                text={CLI_SNIPPET}
                label={copyLabel}
                copiedLabel={copiedLabel}
              />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gallery-text-secondary)]">
              {CLI_SNIPPET}
            </pre>
          </section>

          {/* 3. Resilio Sync */}
          <section className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
            <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
              {isZh
                ? "Resilio Sync（P2P 全量同步密钥）"
                : "Resilio Sync (Full Archive Keys)"}
            </h3>
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[var(--gallery-text-muted)]">
                    {isZh
                      ? "整理清洗版字幕（推荐）"
                      : "Cleaned & Organized Subtitles"}
                  </div>
                  <code className="break-all font-mono text-xs text-[var(--gallery-text-primary)]">
                    {RESILIO_CLEANED}
                  </code>
                </div>
                <CopyButton
                  text={RESILIO_CLEANED}
                  label={copyLabel}
                  copiedLabel={copiedLabel}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[var(--gallery-text-muted)]">
                    {isZh
                      ? "原始未清洗字幕备份"
                      : "Original Raw Subtitle Backup"}
                  </div>
                  <code className="break-all font-mono text-xs text-[var(--gallery-text-primary)]">
                    {RESILIO_ORIGINAL}
                  </code>
                </div>
                <CopyButton
                  text={RESILIO_ORIGINAL}
                  label={copyLabel}
                  copiedLabel={copiedLabel}
                />
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <a
              href="/download-instruction.md"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--gallery-text-muted)] underline-offset-4 hover:text-[var(--gallery-text-primary)] hover:underline"
            >
              <span>
                {isZh
                  ? "查看纯文本下载指南（download-instruction.md）"
                  : "View raw Markdown guide (download-instruction.md)"}
              </span>
              <ExternalLinkIcon className="h-3 w-3" />
            </a>
          </div>
        </div>
      </ActionModal>
    </>
  );
}
