import type { Metadata } from "next";
import { galleryHome } from "@/components/gallery/GalleryPages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RenRen is Everyone — 人人字幕纪念画廊",
  description: "致敬人人字幕组公益精神的温暖海报画廊与字幕数字遗产存档。",
};

export default async function ZhHome() {
  return galleryHome("zh");
}
