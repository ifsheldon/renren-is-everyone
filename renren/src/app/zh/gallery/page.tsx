import type { Metadata } from "next";
import { GalleryBrowser } from "@/components/gallery/GalleryBrowser";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import { getGalleryDataset } from "@/lib/gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "画廊 — RenRen is Everyone",
  description: "致敬人人字幕组公益精神的温暖海报画廊与字幕数字遗产存档。",
};

export default async function ZhGalleryPage() {
  const dataset = await getGalleryDataset();

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)]">
      <GalleryTopBar lang="zh" currentPath="/gallery" />
      <GalleryBrowser
        works={dataset.works}
        totalArchiveWorks={dataset.totalArchiveWorks}
        totalArchiveSubtitles={dataset.totalArchiveSubtitles}
        lang="zh"
      />
    </div>
  );
}
