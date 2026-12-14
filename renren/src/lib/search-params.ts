import { isValidCategory, type WorkCategory } from "./gallery-types";

export type SearchMode = "all" | "meta" | "quote";

export const LANG_OPTIONS = [
  { value: "", labelZh: "全部语言", labelEn: "All languages" },
  { value: "zh-en", labelZh: "中英双语 (zh-en)", labelEn: "Bilingual (zh-en)" },
  { value: "zh", labelZh: "中文 (zh)", labelEn: "Chinese (zh)" },
  { value: "en", labelZh: "英文 (en)", labelEn: "English (en)" },
  { value: "ja", labelZh: "日语 (ja)", labelEn: "Japanese (ja)" },
  { value: "ko", labelZh: "韩语 (ko)", labelEn: "Korean (ko)" },
  { value: "de", labelZh: "德语 (de)", labelEn: "German (de)" },
  { value: "fr", labelZh: "法语 (fr)", labelEn: "French (fr)" },
] as const;

export type RawSearchParams = Record<string, string | string[] | undefined>;

export type SearchParams = {
  q: string;
  mode: SearchMode;
  category: WorkCategory | "";
  lang: (typeof LANG_OPTIONS)[number]["value"];
};

function first(value: RawSearchParams[string]) {
  return ((Array.isArray(value) ? value[0] : value) ?? "").trim();
}

export function parseSearchParams(raw: RawSearchParams): SearchParams {
  const mode = first(raw.mode).toLowerCase();
  const category = first(raw.category).toLowerCase();
  const lang = first(raw.lang).toLowerCase();
  return {
    q: first(raw.q),
    mode: mode === "meta" || mode === "quote" ? mode : "all",
    category: isValidCategory(category) ? category : "",
    lang: LANG_OPTIONS.find((option) => option.value === lang)?.value ?? "",
  };
}

/** API requests and both localized share links use identical filter scope. */
export function searchParamsFor({ q, mode, category, lang }: SearchParams) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (mode !== "all") params.set("mode", mode);
  if (mode !== "quote") {
    if (category) params.set("category", category);
    if (lang) params.set("lang", lang);
  }
  return params;
}

type SearchRequest = { params: SearchParams; delay: number };
type Action =
  | { type: "submit"; query?: string }
  | { type: "change"; patch: Partial<SearchParams> };

/** Every explicit submission is its own request, even when the text hasn't changed. */
export function updateSearch(
  { params }: SearchRequest,
  action: Action,
): SearchRequest {
  if (action.type === "submit")
    return { params: { ...params, q: action.query ?? params.q }, delay: 0 };
  return { params: { ...params, ...action.patch }, delay: 280 };
}
