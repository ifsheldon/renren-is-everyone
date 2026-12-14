"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftIcon, ArrowRightIcon } from "./gallery/GalleryIcons";
import { GalleryTopBar } from "./gallery/GalleryTopBar";

export function NotFoundView() {
  const rawPathname = usePathname() ?? "/";
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Wait until mount to read runtime pathname so statically prerendered /_not-found never hits hydration mismatch #418
  const activePathname = mounted ? rawPathname : "/";
  const isZh = activePathname.startsWith("/zh");
  const lang = isZh ? "zh" : "en";

  const galleryHome = isZh ? "/zh" : "/";
  const directoryHref = isZh ? "/zh/directory" : "/directory";

  return (
    <div className="min-h-screen bg-[var(--gallery-bg-canvas)] text-[var(--gallery-text-primary)] transition-colors duration-300">
      <GalleryTopBar lang={lang} currentPath="/" activeTab="gallery" />

      <main className="relative mx-auto flex max-w-4xl flex-col items-center justify-center overflow-hidden px-4 py-16 sm:px-8 sm:py-24">
        {/* Soft tungsten lamp aura behind the card */}
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
          style={{ background: "var(--gallery-glow)" }}
          aria-hidden="true"
        />

        <section
          aria-labelledby="not-found-heading"
          className="relative z-10 w-full max-w-2xl rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] px-6 py-10 text-center sm:px-12 sm:py-14"
          style={{ boxShadow: "var(--gallery-shadow-card)" }}
        >
          <div className="mb-5 flex justify-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-3.5 py-1 font-mono text-[11px] tracking-wider tabular-nums text-[var(--gallery-text-muted)]">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[var(--gallery-accent-warm)]"
                aria-hidden="true"
              />
              {isZh ? "404 · 未找到这卷档案" : "404 · REEL NOT FOUND"}
            </span>
          </div>

          <h1
            id="not-found-heading"
            className="font-display text-3xl leading-tight tracking-tight text-[var(--gallery-text-primary)] sm:text-5xl"
          >
            {isZh
              ? "这卷胶片暂时不在放映室里"
              : "This reel isn’t in the screening room"}
          </h1>

          <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-[var(--gallery-text-secondary)]">
            {isZh
              ? "你想找的页面或字幕文件可能已经整理归档到了新位置，或者地址有误。"
              : "The subtitle file or work page you requested may have moved during archive curation, or the link does not exist."}
          </p>

          {/* Signature bilingual subtitle tribute box */}
          <blockquote className="mx-auto mt-7 max-w-xl rounded-r-xl border border-[var(--gallery-border)] border-l-[3px] border-l-[var(--gallery-accent-subtitle)] bg-[var(--gallery-bg-card)] px-5 py-4 text-left">
            <p className="text-sm font-medium leading-snug text-[var(--gallery-accent-subtitle)]">
              “画面暂歇，但故事还在灯下等着你。”
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
              The frame is missing, yet 317,906 subtitles are still waiting
              under the lamp.
            </p>
            {mounted &&
              activePathname !== "/" &&
              activePathname !== "/_not-found" && (
                <footer className="mt-2 truncate border-t border-[var(--gallery-border)]/70 pt-2 font-mono text-[10px] text-[var(--gallery-text-muted)]">
                  {activePathname}
                </footer>
              )}
          </blockquote>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={galleryHome}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--gallery-accent-warm)] px-6 text-xs font-semibold text-white shadow-sm transition-transform duration-200 hover:brightness-105 active:scale-[0.98]"
            >
              <ArrowLeftIcon />
              <span>{isZh ? "返回海报画廊" : "Back to Gallery"}</span>
            </Link>

            <Link
              href={directoryHref}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-5 text-xs font-medium text-[var(--gallery-text-primary)] transition-colors hover:border-[var(--gallery-accent-warm)]/45 hover:bg-[var(--gallery-bg-canvas)]"
            >
              <span>{isZh ? "浏览档案目录" : "Browse Directory"}</span>
              <ArrowRightIcon />
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
