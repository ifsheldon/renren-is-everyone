import type { Metadata } from "next";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import {
  SearchExperience,
  type SearchMode,
} from "@/components/SearchExperience";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "全库与台词检索 — RenRen is Everyone",
  description:
    "检索人人字幕组档案全部 5,810 部作品、317,940 份字幕文件，或输入台词反查影视作品与剧集。",
};

type Props = {
  searchParams: Promise<{
    q?: string;
    mode?: string;
    category?: string;
    lang?: string;
  }>;
};

function parseMode(raw?: string): SearchMode {
  const lower = raw?.toLowerCase();
  if (lower === "meta" || lower === "quote" || lower === "all") {
    return lower;
  }
  return "all";
}

export default async function ZhSearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar lang="zh" currentPath="/search" activeTab="search" />
      <main className="mx-auto max-w-4xl px-4 pb-20 pt-8 sm:px-8">
        <div className="mb-6 space-y-2">
          <h1 className="font-display text-3xl tracking-tight sm:text-4xl">
            全库片名与台词检索
          </h1>
          <p className="text-sm text-[var(--gallery-text-secondary)]">
            一站搜索全馆藏 5,810 部影视/公开课作品与 317,940
            份字幕文件，支持繁简互通及中英台词反查具体剧集。
          </p>
        </div>

        <SearchExperience
          lang="zh"
          variant="page"
          initialQuery={sp.q ?? ""}
          initialMode={parseMode(sp.mode)}
          initialCategory={sp.category ?? ""}
          initialLang={sp.lang ?? ""}
          autoFocus={!sp.q}
        />
      </main>
    </div>
  );
}
