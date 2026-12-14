import Image from "next/image";
import Link from "next/link";
import type { GalleryWork } from "@/lib/gallery";
import { CATEGORY_META, formatSubtitleCount } from "./categoryMeta";

type Props = {
  work: GalleryWork;
  lang: "en" | "zh";
  priority?: boolean;
};

export function BookplatePoster({
  work,
  lang,
  large = false,
}: {
  work: GalleryWork;
  lang: "en" | "zh";
  large?: boolean;
}) {
  const meta = CATEGORY_META[work.category];
  const primaryTitle = lang === "zh" ? work.titleZh : work.titleEn;
  const secondaryTitle = lang === "zh" ? work.titleEn : work.titleZh;
  const showSecondary =
    secondaryTitle &&
    secondaryTitle.toLowerCase() !== primaryTitle.toLowerCase();

  return (
    <div
      className="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[10px] border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-3.5 select-none"
      style={{
        backgroundImage: `radial-gradient(circle at 20% 15%, color-mix(in srgb, ${meta.colorVar} 18%, transparent), transparent 72%)`,
      }}
    >
      {/* Inset letterpress border */}
      <div
        className="pointer-events-none absolute inset-2 rounded-[6px] border opacity-35"
        style={{ borderColor: meta.colorVar }}
        aria-hidden="true"
      />

      <div className="relative flex items-center justify-between gap-2 px-1 pt-0.5">
        <span
          className="font-mono text-[10px] font-medium tracking-[0.14em] uppercase"
          style={{ color: meta.colorVar }}
        >
          {lang === "zh" ? meta.bookplateTagZh : meta.bookplateTagEn}
        </span>
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: meta.colorVar }}
          aria-hidden="true"
        />
      </div>

      <div className="relative my-auto flex flex-col items-center px-2 text-center">
        <span
          className={`font-display leading-snug text-[var(--gallery-text-primary)] line-clamp-4 ${
            large ? "text-2xl sm:text-3xl" : "text-lg sm:text-xl"
          }`}
        >
          {primaryTitle}
        </span>
        {showSecondary && (
          <span className="mt-1.5 line-clamp-2 text-[11px] text-[var(--gallery-text-secondary)]">
            {secondaryTitle}
          </span>
        )}
      </div>

      <div className="relative flex items-center justify-between border-t border-[var(--gallery-border)] px-1 pt-2 font-mono text-[10px] tabular-nums text-[var(--gallery-text-muted)]">
        <span>{work.year ?? "ARCHIVE"}</span>
        <span>{formatSubtitleCount(work.subtitleCount, lang, true)}</span>
      </div>
    </div>
  );
}

export function PosterCard({ work, lang, priority = false }: Props) {
  const meta = CATEGORY_META[work.category];
  const baseHref = lang === "zh" ? "/zh/gallery" : "/gallery";
  const href = `${baseHref}/${work.category}/${encodeURIComponent(work.slug)}`;

  const primaryTitle = lang === "zh" ? work.titleZh : work.titleEn;
  const secondaryTitle = lang === "zh" ? work.titleEn : work.titleZh;
  const showSecondary =
    secondaryTitle &&
    secondaryTitle.toLowerCase() !== primaryTitle.toLowerCase();

  const metaParts: string[] = [];
  if (work.year) metaParts.push(String(work.year));
  if (work.category === "tv" && work.seasonCount > 1) {
    metaParts.push(
      lang === "zh" ? `${work.seasonCount} 季` : `${work.seasonCount}S`,
    );
  } else {
    metaParts.push(lang === "zh" ? meta.labelZh : meta.labelEn);
  }
  metaParts.push(formatSubtitleCount(work.subtitleCount, lang, true));

  return (
    <Link href={href} className="group block min-w-0 focus:outline-none">
      {/* Clean 2:3 poster surface with zero overlay badges */}
      <div
        className="relative aspect-[2/3] w-full overflow-hidden rounded-[10px] border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] transition-all duration-300 group-hover:border-[var(--gallery-accent-warm)]/45 group-focus-visible:ring-2 group-focus-visible:ring-[var(--gallery-accent-warm)]"
        style={{ boxShadow: "var(--gallery-shadow-card)" }}
      >
        {work.posterPath ? (
          <Image
            unoptimized
            src={`https://image.tmdb.org/t/p/w342${work.posterPath}`}
            alt={primaryTitle}
            fill
            priority={priority}
            sizes="(max-width: 640px) 46vw, (max-width: 1024px) 24vw, 18vw"
            className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <BookplatePoster work={work} lang={lang} />
        )}
      </div>

      {/* Concise metadata strictly below the poster */}
      <div className="mt-2.5 space-y-0.5 px-0.5">
        <h3 className="truncate text-sm font-medium text-[var(--gallery-text-primary)] transition-colors group-hover:text-[var(--gallery-accent-warm)]">
          {primaryTitle}
        </h3>
        {showSecondary && (
          <p className="truncate text-xs text-[var(--gallery-text-secondary)]">
            {secondaryTitle}
          </p>
        )}
        <p className="flex items-center gap-1.5 pt-0.5 font-mono text-[11px] tabular-nums text-[var(--gallery-text-muted)]">
          <span
            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: meta.colorVar }}
            aria-hidden="true"
          />
          <span className="truncate">{metaParts.join(" · ")}</span>
        </p>
      </div>
    </Link>
  );
}
