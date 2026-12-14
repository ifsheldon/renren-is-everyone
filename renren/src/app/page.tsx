import type { Metadata } from "next";
import { galleryHome } from "@/components/gallery/GalleryPages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RenRen is Everyone — Warm Memorial Subtitle Gallery",
  description:
    "A warm memorial poster gallery preserving subtitles crafted by RenRen YingShi volunteers.",
};

export default async function Home() {
  return galleryHome("en");
}
