"use client";

import { useState } from "react";
import { ActionModal, CopyButton } from "./ActionModal";
import { SparkAgentIcon } from "./gallery/GalleryIcons";

type Props = {
  lang?: "en" | "zh";
};

const AGENT_PROMPT_ZH = `你现在可以检索「人人影视字幕存档（RenRen is Everyone，317,940 份中英/多语字幕）」来按片名/季集找字幕，或按经典台词反查影视作品。

优先使用零下载在线接口：
1. Stateless MCP（免 API Key）：POST https://renren.alittlemagic.studio/api/mcp
   - 可用工具：search_subtitles、search_quotes、get_subtitle（分页预览或返回下载直链）
2. HTTP 搜索接口：GET https://renren.alittlemagic.studio/api/search?q=<关键词>&mode=meta|quote|all&limit=20

若需在本地终端批量检索或取回完整原文件，可使用 CLI（默认连接 Hugging Face 仓库 renren-archive/renren-subtitles）：
- 搜片名：bunx renren-sub-search --yes --json search "绝命毒师" --season 1 --episode 3
- 搜台词：bunx renren-sub-search --yes --json quote "winter is coming"
- 拉取单集：bunx renren-sub-search --yes fetch <id_or_path> -o subtitle.ass
注意：CLI 首次下载索引（catalog.parquet ~20 MiB，dialogue_fts.sqlite.zst ~3 GiB）前务必先征得用户同意再带 -y/--yes 参数运行。`;

const AGENT_PROMPT_EN = `You can search and retrieve subtitles from the RenRen is Everyone archive (317,940 bilingual Chinese/English & multilingual subtitles) by title/season/episode or by dialogue quote.

Prefer zero-download online endpoints first:
1. Stateless Streamable HTTP MCP (no API key): POST https://renren.alittlemagic.studio/api/mcp
   - Tools: search_subtitles, search_quotes, get_subtitle (bounded preview or fileUrl download link)
2. HTTP Search API: GET https://renren.alittlemagic.studio/api/search?q=<query>&mode=meta|quote|all&limit=20

For local terminal search or downloading complete subtitle files from Hugging Face (renren-archive/renren-subtitles):
- Search catalog: bunx renren-sub-search --yes --json search "Breaking Bad" --season 1 --episode 3
- Reverse-lookup quote: bunx renren-sub-search --yes --json quote "winter is coming"
- Fetch single file via HTTP Range (~1-2 MiB): bunx renren-sub-search --yes fetch <id_or_path> -o subtitle.ass
Important: Always confirm with the user before triggering first-run index downloads (~20 MiB catalog.parquet or ~3 GiB dialogue_fts.sqlite.zst).`;

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "renren-subtitles": {
      "type": "http",
      "url": "https://renren.alittlemagic.studio/api/mcp"
    }
  }
}`;

const CLI_COMMANDS_SNIPPET = `# Works with bunx or npx (Node >= 22.5)
bunx renren-sub-search --yes --json search "絕命毒師" --season 3 --episode 1
bunx renren-sub-search --yes --json quote "winter is coming"
bunx renren-sub-search --yes fetch <id_or_path> -o subtitle.ass
bunx renren-sub-search --yes clean`;

export function AgentsInfo({ lang = "en" }: Props) {
  const [isOpen, setIsOpen] = useState(false);

  const isZh = lang === "zh";
  const title = isZh ? "让 AI Agent 帮你搜字幕" : "Connect Your AI Agent";
  const subtitle = isZh
    ? "复制下方指令给 Claude Code、Codex、Cursor 或 Antigravity，即可直接通过公开 MCP 或 CLI 搜片、反查台词并下载字幕。"
    : "Paste the prompt, MCP endpoint, or CLI commands into Claude Code, Codex, Cursor, or Antigravity to search subtitles directly.";

  const promptText = isZh ? AGENT_PROMPT_ZH : AGENT_PROMPT_EN;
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
        <SparkAgentIcon className="h-3.5 w-3.5 shrink-0 text-[var(--gallery-accent-warm)]" />
        <span className="hidden md:inline">Agents</span>
      </button>

      <ActionModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        titleId="agents-guide-title"
        title={title}
        subtitle={subtitle}
        closeLabel={isZh ? "关闭弹窗" : "Close modal"}
      >
        <div className="space-y-4">
          {/* 1. Primary one-click prompt for AI Agents */}
          <section className="rounded-xl border border-[var(--gallery-accent-warm)]/35 bg-[var(--gallery-accent-warm)]/8 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
                  {isZh
                    ? "1. 一键复制给 Agent 的使用指令"
                    : "1. Ready-to-Paste Prompt for Any Agent"}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                  {isZh
                    ? "发给你的 Agent 后，它会自动决定先查在线 MCP 还是按需跑 CLI。"
                    : "Send this directly to your agent so it uses the live MCP API or runs the CLI."}
                </p>
              </div>
              <CopyButton
                text={promptText}
                label={isZh ? "复制指令" : "Copy Prompt"}
                copiedLabel={copiedLabel}
                variant="accent"
              />
            </div>
            <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gallery-text-secondary)]">
              {promptText}
            </pre>
          </section>

          {/* 2. Stateless Streamable HTTP MCP */}
          <section className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
                  {isZh
                    ? "2. 公开无状态 MCP 接入（免 API Key）"
                    : "2. Public Stateless MCP Server (No API Key)"}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                  {isZh
                    ? "支持 search_subtitles / search_quotes / get_subtitle 三个工具。"
                    : "Exposes search_subtitles, search_quotes, and get_subtitle via Streamable HTTP."}
                </p>
              </div>
              <CopyButton
                text={MCP_CONFIG_SNIPPET}
                label={copyLabel}
                copiedLabel={copiedLabel}
              />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gallery-text-secondary)]">
              {MCP_CONFIG_SNIPPET}
            </pre>
          </section>

          {/* 3. CLI Quick Reference */}
          <section className="rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--gallery-text-primary)]">
                  {isZh
                    ? "3. 本地 CLI 快捷命令（renren-sub-search）"
                    : "3. Local CLI Quick Reference (renren-sub-search)"}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--gallery-text-secondary)]">
                  {isZh
                    ? "支持 --json 结构化输出与 --offline 纯离线本地检索。"
                    : "Outputs clean --json for agents and supports --offline cached lookup."}
                </p>
              </div>
              <CopyButton
                text={CLI_COMMANDS_SNIPPET}
                label={copyLabel}
                copiedLabel={copiedLabel}
              />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gallery-text-secondary)]">
              {CLI_COMMANDS_SNIPPET}
            </pre>
          </section>
        </div>
      </ActionModal>
    </>
  );
}
