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
  title: "Search Archive & Dialogue — RenRen is Everyone",
  description:
    "Search titles, subtitle files, and full-text dialogue across the RenRen is Everyone archive.",
};

type Props = { searchParams: Promise<RawSearchParams> };

export default async function SearchPage({ searchParams }: Props) {
  const sp = parseSearchParams(await searchParams);
  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar lang="en" currentPath="/search" activeTab="search" />
      <main className="mx-auto max-w-4xl px-4 pb-20 pt-8 sm:px-8">
        <div className="mb-6 space-y-2">
          <h1 className="font-display text-3xl tracking-tight sm:text-4xl">
            Search the Subtitle Archive
          </h1>
          <p className="text-sm text-[var(--gallery-text-secondary)]">
            Look up any title, season/episode, file track, or reverse-search a
            movie/TV work from a remembered dialogue line.
          </p>
          <p className="font-mono text-xs tabular-nums text-[var(--gallery-text-muted)]">
            {await archiveSummary("en")}
          </p>
        </div>

        <SearchExperience
          lang="en"
          variant="page"
          key={searchParamsFor(sp).toString()}
          initialParams={sp}
          autoFocus={!sp.q}
        />
      </main>
    </div>
  );
}
