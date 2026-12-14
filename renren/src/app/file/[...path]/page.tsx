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
    title: `${decodedPath} — RenRen is Everyone`,
    description: `Browse or read ${decodedPath}`,
  };
}

export default async function FilePage({ params }: Props) {
  return <ArchiveEntryPage path={(await params).path} lang="en" />;
}
