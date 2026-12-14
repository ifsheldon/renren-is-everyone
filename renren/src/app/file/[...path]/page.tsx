import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DirectoryPageView } from "@/components/DirectoryPageView";
import { SubtitleReaderView } from "@/components/SubtitleReaderView";
import { getFileContent, getSubtitleFiles, isDirectory } from "@/lib/files";

type Props = {
  params: Promise<{ path: string[] }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path } = await params;
  const decodedPath = path.map((p) => decodeURIComponent(p)).join("/");
  return {
    title: `${decodedPath} — RenRen is Everyone`,
    description: `Browse or read ${decodedPath}`,
  };
}

export default async function FilePage({ params }: Props) {
  const { path: pathSegments } = await params;
  const decodedSegments = pathSegments.map((p) => decodeURIComponent(p));
  const relativePath = decodedSegments.join("/");

  const isDir = await isDirectory(relativePath);
  if (isDir) {
    const files = await getSubtitleFiles(relativePath);
    return (
      <DirectoryPageView
        files={files}
        currentPath={relativePath}
        segments={decodedSegments}
        lang="en"
      />
    );
  }

  const content = await getFileContent(relativePath);
  if (content === null) {
    notFound();
  }

  return (
    <SubtitleReaderView
      content={content}
      relativePath={relativePath}
      segments={decodedSegments}
      lang="en"
    />
  );
}
