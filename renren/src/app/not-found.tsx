import type { Metadata } from "next";
import { NotFoundView } from "@/components/NotFoundView";

export const metadata: Metadata = {
  title: "404 — RenRen is Everyone",
  description: "Page or subtitle reel not found in the archive.",
};

export default function NotFound() {
  return <NotFoundView />;
}
