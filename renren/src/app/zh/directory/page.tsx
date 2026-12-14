import type { Metadata } from "next";
import { DirectoryPageView } from "@/components/DirectoryPageView";
import { getSubtitleFiles } from "@/lib/files";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "档案目录 — RenRen is Everyone",
  description: "浏览全部原始字幕档案目录。",
};

export default async function ZhDirectoryPage() {
  const files = await getSubtitleFiles();
  return <DirectoryPageView files={files} lang="zh" />;
}
