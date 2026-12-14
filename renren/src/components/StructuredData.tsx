import { type Locale, type PagePath, pageUrl, SITE_NAME } from "@/lib/site";

/** Titles and filenames are archive data. Escape HTML delimiters even inside JSON. */
function JsonLd({ data }: { data: object }) {
  const json = JSON.stringify({ "@context": "https://schema.org", ...data });
  return (
    <script type="application/ld+json">
      {json.replaceAll("<", "\\u003c")}
    </script>
  );
}

export function Website() {
  return (
    <JsonLd
      data={{
        "@type": "WebSite",
        name: SITE_NAME,
        alternateName: "人人字幕存档",
        url: pageUrl("en", "/"),
        inLanguage: ["en", "zh-Hans"],
      }}
    />
  );
}

export function Breadcrumbs({
  lang,
  items,
}: {
  lang: Locale;
  items: readonly { name: string; path: PagePath }[];
}) {
  return (
    <JsonLd
      data={{
        "@type": "BreadcrumbList",
        itemListElement: items.map(({ name, path }, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name,
          item: pageUrl(lang, path),
        })),
      }}
    />
  );
}
