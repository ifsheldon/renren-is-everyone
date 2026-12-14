import { DirectoryPageView } from "@/components/DirectoryPageView";
import { getSubtitleFiles } from "@/lib/files";
import { pageMetadata } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata(
  "zh",
  "/directory",
  "人人字幕档案目录",
  "按剧集、电影、动画、纪录片、综艺和公开课浏览人人字幕组的原始文件夹，在线阅读或下载字幕。",
);

export default async function ZhDirectoryPage() {
  const files = await getSubtitleFiles();
  return <DirectoryPageView files={files} lang="zh" />;
}
