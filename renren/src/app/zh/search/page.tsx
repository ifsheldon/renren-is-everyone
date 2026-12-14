import type { Metadata } from "next";
import { archiveSummary } from "@/components/gallery/GalleryPages";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import { SearchExperience } from "@/components/SearchExperience";
import {
  parseSearchParams,
  type RawSearchParams,
  searchParamsFor,
} from "@/lib/search-params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "全库与台词检索 — RenRen is Everyone",
  description:
    "检索人人字幕组档案的片名和字幕文件，或输入台词反查影视作品与剧集。",
};

type Props = { searchParams: Promise<RawSearchParams> };

export default async function ZhSearchPage({ searchParams }: Props) {
  const sp = parseSearchParams(await searchParams);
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
          <p className="font-mono text-xs tabular-nums text-[var(--gallery-text-muted)]">
            {await archiveSummary("zh")}
          </p>
        </div>

        <SearchExperience
          lang="zh"
          variant="page"
          key={searchParamsFor(sp).toString()}
          initialParams={sp}
          autoFocus={!sp.q}
        />
      </main>
    </div>
  );
}
