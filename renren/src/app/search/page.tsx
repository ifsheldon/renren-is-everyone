import type { Metadata } from "next";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import {
  SearchExperience,
  type SearchMode,
} from "@/components/SearchExperience";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Search Archive & Dialogue — RenRen is Everyone",
  description:
    "Search all 5,810 works, 317,940 subtitle files, and full-text dialogue across the RenRen is Everyone archive.",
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

export default async function SearchPage({ searchParams }: Props) {
  const sp = await searchParams;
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
        </div>

        <SearchExperience
          lang="en"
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
