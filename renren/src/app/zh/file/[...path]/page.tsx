import type { Metadata } from "next";
import { ArchiveEntryPage } from "@/components/ArchiveEntryPage";

type Props = {
  params: Promise<{ path: string[] }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path } = await params;
  const decodedPath = path.join("/");
  return {
    title: `${decodedPath} — 人人字幕存档`,
    description: `浏览或阅读 ${decodedPath}`,
  };
}

export default async function ZhFilePage({ params }: Props) {
  return <ArchiveEntryPage path={(await params).path} lang="zh" />;
}
