"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export function Footer() {
  const pathname = usePathname() ?? "";
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Wait until mount to read runtime pathname so statically prerendered /_not-found matches hydration
  const isZh = mounted && pathname.startsWith("/zh");

  return (
    <footer className="border-t border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] text-[var(--gallery-text-secondary)] transition-colors duration-300">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <p className="font-display text-lg text-[var(--gallery-text-primary)]">
              RenRen is Everyone
            </p>
            <p className="max-w-xl text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
              {isZh
                ? "致敬曾用热爱翻译世界的人人字幕组听译、时间轴、校对与整理者。灯光依然亮着，故事仍在延续。"
                : "Dedicated to every volunteer translator, timer, and proofreader of RenRen YingShi who shared world cinema and stories out of pure love."}
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--gallery-text-muted)]">
              <span>
                Created by{" "}
                <Link
                  href="https://alittlemagic.studio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-[var(--gallery-border)] underline-offset-4 transition-colors hover:text-[var(--gallery-text-primary)]"
                >
                  A Little Magic Studio
                </Link>
              </span>
              <Link
                href="https://github.com/ifsheldon/renren-is-everyone"
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-[var(--gallery-border)] underline-offset-4 transition-colors hover:text-[var(--gallery-text-primary)]"
              >
                GitHub
              </Link>
            </div>
          </div>

          {/* Required TMDB API attribution badge and notice */}
          <div className="flex max-w-sm items-center gap-3 rounded-xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] px-4 py-3 text-xs text-[var(--gallery-text-muted)]">
            <Link
              href="https://www.themoviedb.org"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="The Movie Database (TMDB)"
              className="shrink-0"
            >
              <svg
                viewBox="0 0 185 133"
                className="h-7 w-auto"
                role="img"
                aria-labelledby="tmdb-footer-logo-title"
              >
                <title id="tmdb-footer-logo-title">TMDB Logo</title>
                <defs>
                  <linearGradient
                    id="tmdbGrad"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="0%"
                  >
                    <stop offset="0%" stopColor="#90cea1" />
                    <stop offset="56%" stopColor="#3cbec9" />
                    <stop offset="100%" stopColor="#00b3e5" />
                  </linearGradient>
                </defs>
                <rect width="185" height="133" rx="14" fill="#0d253f" />
                <text
                  x="92.5"
                  y="62"
                  textAnchor="middle"
                  fill="url(#tmdbGrad)"
                  fontSize="38"
                  fontWeight="800"
                  fontFamily="system-ui, -apple-system, sans-serif"
                  letterSpacing="2"
                >
                  TMDB
                </text>
                <rect
                  x="32"
                  y="82"
                  width="121"
                  height="14"
                  rx="7"
                  fill="url(#tmdbGrad)"
                />
              </svg>
            </Link>
            <p className="leading-snug">
              This product uses the TMDB API but is not endorsed or certified by
              TMDB.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
