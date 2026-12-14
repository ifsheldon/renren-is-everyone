import type { Metadata } from "next";
import { GalleryBrowser } from "@/components/gallery/GalleryBrowser";
import { GalleryTopBar } from "@/components/gallery/GalleryTopBar";
import { getGalleryHomeBootstrap } from "@/lib/gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RenRen is Everyone — 人人字幕纪念画廊",
  description: "致敬人人字幕组公益精神的温暖海报画廊与字幕数字遗产存档。",
};

export default async function ZhHome() {
  const { heroPool, initialPage } = await getGalleryHomeBootstrap(48);

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)]">
      <GalleryTopBar lang="zh" currentPath="/" />
      <GalleryBrowser heroPool={heroPool} initialPage={initialPage} lang="zh" />
    </div>
  );
}
