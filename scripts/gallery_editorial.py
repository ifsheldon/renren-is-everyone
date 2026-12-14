"""Artwork labels, balanced pilot selection and quote extraction from indexed files."""

import re
from pathlib import Path

CATEGORY_QUOTAS: dict[str, int] = {
    "tv": 65,
    "movies": 50,
    "animation": 25,
    "documentaries": 20,
    "variety": 15,
    "courses": 15,
}

# Exact folder_rel values to feature in the Hero shuffle pool and top curation
PINNED_HERO_RELS: list[str] = [
    "movies/P/pulp-fiction-1994",  # Must stay first as initial Hero work
    "tv/B/breaking-bad",
    "tv/S/sherlock",
    "tv/F/friends",
    "tv/G/game-of-thrones",
    "tv/M/modern-family",
    "tv/T/the-office",
    "tv/D/downton-abbey",
    "tv/S/stranger-things",
    "tv/W/westworld",
    "tv/T/true-detective",
    "tv/H/house-of-cards",
    "movies/T/the-shawshank-redemption-1994",
    "movies/I/inception",
    "movies/I/interstellar-2014",
    "movies/T/the-grand-budapest-hotel-2014",
    "movies/F/faust-2011",
    "movies/R/relatos-salvajes-2014",
    "animation/avatar-the-last-airbender-2005",
    "animation/south-park",
    "animation/gravity-falls",
    "documentaries/planet-earth",
    "documentaries/cosmos-a-spacetime-odyssey",
    "documentaries/blue-planet-ii",
    "courses/justice",
    "courses/mit-introduction-to-algorithms",
    "courses/philosophy-and-the-science-of-human-nature",
]

# Standard TMDB genre ID -> English name mapping so bilingual pages work from one API call
TMDB_GENRE_EN: dict[int, str] = {
    28: "Action",
    12: "Adventure",
    16: "Animation",
    35: "Comedy",
    80: "Crime",
    99: "Documentary",
    18: "Drama",
    10751: "Family",
    14: "Fantasy",
    36: "History",
    27: "Horror",
    10402: "Music",
    9648: "Mystery",
    10749: "Romance",
    878: "Science Fiction",
    10770: "TV Movie",
    53: "Thriller",
    10752: "War",
    37: "Western",
    10759: "Action & Adventure",
    10762: "Kids",
    10763: "News",
    10764: "Reality",
    10765: "Sci-Fi & Fantasy",
    10766: "Soap",
    10767: "Talk",
    10768: "War & Politics",
}

# Friendly metadata overrides for popular open courses (TMDB does not index courses)
COURSE_METADATA: dict[str, dict[str, str]] = {
    "courses/justice": {
        "titleZh": "哈佛公开课：公正",
        "titleEn": "Harvard Justice: What's the Right Thing to Do?",
        "overviewZh": "迈克尔·桑德尔教授主讲的哈佛大学最受欢迎道德与政治哲学公开课，围绕经典思想实验探讨正义、公平与公民责任。",
        "overviewEn": "Harvard Professor Michael Sandel's landmark moral and political philosophy course examining justice, equality, and civic ethics through vivid real-world dilemmas.",
    },
    "courses/mit-introduction-to-algorithms": {
        "titleZh": "MIT 公开课：算法导论",
        "titleEn": "MIT 6.046J Introduction to Algorithms",
        "overviewZh": "麻省理工学院经典计算机算法公开课，涵盖算法设计、复杂度分析、动态规划与图论核心思想。",
        "overviewEn": "MIT's foundational computer science course covering algorithm design, asymptotic analysis, dynamic programming, and graph algorithms.",
    },
    "courses/philosophy-and-the-science-of-human-nature": {
        "titleZh": "耶鲁公开课：哲学与人性科学",
        "titleEn": "Yale: Philosophy and the Science of Human Nature",
        "overviewZh": "耶鲁大学 Tamar Gendler 教授结合古代哲学与当代认知科学，探讨幸福、正义与理性思考。",
        "overviewEn": "Yale Professor Tamar Gendler bridges classical philosophy and modern cognitive science to explore flourishing, justice, and human nature.",
    },
}

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
LATIN_RE = re.compile(r"[A-Za-z]")
ASS_TAG_RE = re.compile(r"\{[^}]*\}")
HTML_TAG_RE = re.compile(r"<[^>]+>")
AD_FILTER_KEYWORDS = (
    "人人",
    "字幕",
    "yyets",
    "http",
    "www.",
    ".com",
    ".cn",
    "qq",
    "微信",
    "微博",
    "公众号",
    "翻译",
    "校对",
    "时间轴",
    "压制",
    "后期",
    "总监",
    "仅供",
    "严禁",
    "版权",
    "鸣谢",
    "片源",
    "音轨",
    "特效",
    "★",
    "■",
    "◆",
    "【",
    "@",
)


def _clean_line(text: str) -> str:
    text = ASS_TAG_RE.sub("", text)
    text = HTML_TAG_RE.sub("", text)
    return re.sub(r"\s+", " ", text).strip()


def _is_clean_bilingual_pair(zh_text: str, en_text: str) -> bool:
    combined_lower = f"{zh_text} {en_text}".lower()
    if any(kw in combined_lower for kw in AD_FILTER_KEYWORDS):
        return False
    cjk_count = len(CJK_RE.findall(zh_text))
    latin_count = len(LATIN_RE.findall(en_text))
    if not (8 <= cjk_count <= 28):
        return False
    if not (18 <= latin_count <= 105):
        return False
    if len(zh_text) > 45 or len(en_text) > 130:
        return False
    # Avoid fragmented mid-sentence ellipses or bracketed sound effects
    return not (
        zh_text.startswith(("(", "（", "[", "-", "…"))
        or en_text.startswith(("[", "(", "-"))
    )


def _extract_quote_from_ass(path: Path) -> dict[str, str] | None:
    try:
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        return None
    dialogues = [ln for ln in lines if ln.startswith("Dialogue:")]
    if len(dialogues) < 40:
        return None
    start = int(len(dialogues) * 0.20)
    end = int(len(dialogues) * 0.75)
    for ln in dialogues[start:end]:
        parts = ln.split(",", 9)
        if len(parts) < 10:
            continue
        ts = parts[1].strip().split(".")[0]
        raw_text = parts[9]
        segments = raw_text.replace("\\n", "\\N").split("\\N")
        if len(segments) < 2:
            continue
        zh_part = _clean_line(segments[0])
        en_part = _clean_line(" ".join(segments[1:]))
        if (
            CJK_RE.search(zh_part)
            and LATIN_RE.search(en_part)
            and not CJK_RE.search(en_part)
            and _is_clean_bilingual_pair(zh_part, en_part)
        ):
            return {
                "zh": zh_part,
                "en": en_part,
                "sourceFile": path.name,
                "locator": ts,
            }
    return None


def _extract_quote_from_srt(path: Path) -> dict[str, str] | None:
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    blocks = re.split(r"\r?\n\s*\r?\n", raw.strip())
    if len(blocks) < 40:
        return None
    start = int(len(blocks) * 0.20)
    end = int(len(blocks) * 0.75)
    for blk in blocks[start:end]:
        blk_lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if len(blk_lines) < 3 or "-->" not in blk_lines[1]:
            continue
        ts = blk_lines[1].split("-->")[0].strip().split(",")[0]
        text_lines = [_clean_line(x) for x in blk_lines[2:]]
        zh_lines = [
            x for x in text_lines if CJK_RE.search(x) and not LATIN_RE.search(x)
        ]
        en_lines = [
            x for x in text_lines if LATIN_RE.search(x) and not CJK_RE.search(x)
        ]
        if len(zh_lines) == 1 and en_lines:
            zh_part = zh_lines[0]
            en_part = " ".join(en_lines)
            if _is_clean_bilingual_pair(zh_part, en_part):
                return {
                    "zh": zh_part,
                    "en": en_part,
                    "sourceFile": path.name,
                    "locator": ts,
                }
    return None


def select_pilot_entries(catalog: dict[str, dict]) -> list[dict]:
    """Select ~190 curated works balanced across all 6 categories."""
    by_rel = {v["folder_rel"]: v for v in catalog.values()}
    selected: list[dict] = []
    selected_rels: set[str] = set()
    cat_counts: dict[str, int] = {k: 0 for k in CATEGORY_QUOTAS}

    # 1. Add pinned hero works first (keeping Pulp Fiction #1)
    for rel in PINNED_HERO_RELS:
        entry = by_rel.get(rel)
        if not entry:
            continue
        sub_count = entry["subtitle_count"]
        if sub_count == 0:
            continue
        selected.append(entry)
        selected_rels.add(rel)
        cat = entry["category"]
        cat_counts[cat] = cat_counts.get(cat, 0) + 1

    # 2. Fill remaining quota per category with high-quality, diverse candidates
    by_category: dict[str, list[dict]] = {k: [] for k in CATEGORY_QUOTAS}
    for entry in catalog.values():
        rel = entry["folder_rel"]
        cat = entry["category"]
        if rel in selected_rels or cat not in by_category:
            continue
        by_category[cat].append(entry)

    for cat, quota in CATEGORY_QUOTAS.items():
        if cat_counts[cat] >= quota:
            continue
        pool: list[tuple[tuple, dict]] = []
        for entry in by_category[cat]:
            rel = entry["folder_rel"]
            sub_count = entry["subtitle_count"]
            if sub_count == 0:
                continue
            has_tmdb = 1 if entry.get("tmdb_id") else 0
            has_zh = 1 if entry.get("title_zh") else 0
            # Spread across decades/initials after favoring TMDB-backed, subtitle-rich works
            if cat == "courses":
                score = (1 if "justice" in rel or "mit" in rel else 0, sub_count)
            else:
                score = (has_tmdb, has_zh, min(sub_count, 80))
            pool.append((score, entry))

        pool.sort(key=lambda item: item[0], reverse=True)
        # Take from top candidates while keeping decade/letter variety (step sampling from top 3x)
        needed = quota - cat_counts[cat]
        top_slice = [item[1] for item in pool[: max(needed * 3, needed)]]
        picked_buckets: dict[str, int] = {}
        for cand in top_slice:
            if cat_counts[cat] >= quota:
                break
            initial = cand["slug"][0].lower()
            max_per_initial = 8 if cat in ("tv", "movies") else 5
            if picked_buckets.get(initial, 0) >= max_per_initial:
                continue
            picked_buckets[initial] = picked_buckets.get(initial, 0) + 1
            selected.append(cand)
            selected_rels.add(cand["folder_rel"])
            cat_counts[cat] += 1

        # Top up if initial cap left slots unfilled
        for cand in top_slice:
            if cat_counts[cat] >= quota:
                break
            if cand["folder_rel"] not in selected_rels:
                selected.append(cand)
                selected_rels.add(cand["folder_rel"])
                cat_counts[cat] += 1

    return selected


def parse_year(date_str: str | None) -> int | None:
    if not date_str or len(date_str) < 4:
        return None
    try:
        return int(date_str[:4])
    except ValueError:
        return None
