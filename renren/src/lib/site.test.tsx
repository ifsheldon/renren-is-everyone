import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { generateMetadata as englishSearch } from "@/app/search/page";
import { generateMetadata as chineseSearch } from "@/app/zh/search/page";
import { Breadcrumbs, Website } from "@/components/StructuredData";
import { pageMetadata, SITE_ORIGIN } from "./site";

test("localized canonicals and social previews preserve the same encoded resource", () => {
  const path = "/file/tv/100%25%20%23%3F%20%E4%B8%AD.srt";
  const en = pageMetadata("en", path, "Episode", "Details");
  const zh = pageMetadata("zh", path, "剧集", "详情");
  expect(zh.alternates?.languages).toEqual(en.alternates?.languages);
  for (const [meta, locale, prefix] of [
    [en, "en", ""],
    [zh, "zh-Hans", "/zh"],
  ] as const) {
    const expected = SITE_ORIGIN + prefix + path;
    expect(String(meta.alternates?.canonical)).toBe(expected);
    expect(meta.alternates?.languages?.[locale]).toBe(expected);
    expect(meta.alternates?.languages?.["x-default"]).toBe(SITE_ORIGIN + path);
    expect(String(meta.openGraph?.url)).toBe(expected);
  }
});

test("only search results are excluded and the submitted query stays out of metadata", async () => {
  for (const build of [englishSearch, chineseSearch]) {
    const landing = await build({ searchParams: Promise.resolve({}) });
    const results = await build({
      searchParams: Promise.resolve({ q: ["private phrase", "other"] }),
    });
    expect(landing.robots).toBeUndefined();
    expect(results.robots).toEqual({ index: false, follow: true });
    expect(JSON.stringify(results).includes("private phrase")).toBe(false);
  }
});

test("structured navigation cannot be closed by an archive name", () => {
  const name = '</script><script>alert("x")</script>';
  const html = renderToStaticMarkup(
    <Breadcrumbs
      lang="zh"
      items={[
        { name: "目录", path: "/directory" },
        { name, path: "/file/tv" },
      ]}
    />,
  );
  expect(html.match(/<script/g)?.length).toBe(1);
  const data = JSON.parse(
    html.slice(html.indexOf(">") + 1, html.lastIndexOf("</script>")),
  );
  expect(data.itemListElement[1]).toEqual({
    "@type": "ListItem",
    position: 2,
    name,
    item: `${SITE_ORIGIN}/zh/file/tv`,
  });
  expect(renderToStaticMarkup(<Website />)).toContain('"@type":"WebSite"');
});
