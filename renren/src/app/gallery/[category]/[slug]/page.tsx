import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkDetailView } from "@/components/gallery/WorkDetailView";
import {
  getGalleryWork,
  getRelatedWorks,
  getWorkSubtitleTree,
} from "@/lib/gallery";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ category: string; slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category, slug } = await params;
  const work = await getGalleryWork(category, decodeURIComponent(slug));
  if (!work) {
    return { title: "Not Found — RenRen is Everyone" };
  }
  const yearSuffix = work.year ? ` (${work.year})` : "";
  return {
    title: `${work.titleEn}${yearSuffix} — RenRen is Everyone`,
    description:
      work.overviewEn ?? work.overviewZh ?? `Subtitles for ${work.titleEn}`,
  };
}

export default async function GalleryWorkPage({ params }: Props) {
  const { category, slug } = await params;
  const work = await getGalleryWork(category, decodeURIComponent(slug));
  if (!work) {
    notFound();
  }

  const [tree, related] = await Promise.all([
    getWorkSubtitleTree(work),
    getRelatedWorks(work, 6),
  ]);

  return <WorkDetailView work={work} tree={tree} related={related} lang="en" />;
}
