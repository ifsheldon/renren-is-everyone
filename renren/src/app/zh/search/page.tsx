import { archiveSummary } from "@/components/gallery/GalleryPages";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import { SearchExperience } from "@/components/SearchExperience";
import {
  parseSearchParams,
  type RawSearchParams,
  searchParamsFor,
} from "@/lib/search-params";
import { searchMetadata } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: Props) {
  return searchMetadata("zh", await searchParams);
}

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
            输入片名、季数或集数查找字幕，也可以用一句中英文台词反查电影和剧集。支持简繁体中文。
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
