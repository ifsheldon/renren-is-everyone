import type { Metadata } from "next";
import { ArchiveEntryPage } from "@/components/ArchiveEntryPage";
import { archiveMetadata } from "@/lib/archive-seo";

type Props = {
  params: Promise<{ path: string[] }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return archiveMetadata((await params).path, "zh");
}

export default async function ZhFilePage({ params }: Props) {
  return <ArchiveEntryPage path={(await params).path} lang="zh" />;
}
