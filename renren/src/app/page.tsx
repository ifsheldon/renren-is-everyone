import type { Metadata } from "next";
import { GalleryBrowser } from "@/components/gallery/GalleryBrowser";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import { getGalleryDataset } from "@/lib/gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RenRen is Everyone — Warm Memorial Subtitle Gallery",
  description:
    "A warm memorial poster gallery preserving subtitles crafted by RenRen YingShi volunteers.",
};

export default async function Home() {
  const dataset = await getGalleryDataset();

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)]">
      <GalleryTopBar lang="en" currentPath="/" />
      <GalleryBrowser
        works={dataset.works}
        totalArchiveWorks={dataset.totalArchiveWorks}
        totalArchiveSubtitles={dataset.totalArchiveSubtitles}
        lang="en"
      />
    </div>
  );
}
