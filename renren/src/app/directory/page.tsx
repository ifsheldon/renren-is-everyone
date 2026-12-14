import type { Metadata } from "next";
import { DirectoryPageView } from "@/components/DirectoryPageView";
import { getSubtitleFiles } from "@/lib/files";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Directory — RenRen is Everyone",
  description: "Browse the complete subtitle archive directory.",
};

export default async function DirectoryPage() {
  const files = await getSubtitleFiles();
  return <DirectoryPageView files={files} lang="en" />;
}
