"""Map an archive path to a gallery release and assign stable public routes."""

from __future__ import annotations

import hashlib
import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from build_dialogue_fts import Subtitle


@dataclass(frozen=True, slots=True)
class Release:
    release_id: str
    category: str
    route_slug: str
    title_en: str
    title_zh: str
    year: int | None
    tmdb_id: int | None


class ReleaseConflict(ValueError):
    """Inconsistent folder layout or catalog metadata."""


def release_folder(path: Path, category: str, collection: str | None) -> str | None:
    """Use the validated path, preserving the individual film within a collection."""
    parts = path.parts
    if category in ("other", "_unidentified_md5"):
        return None
    if category not in (
        "movies",
        "tv",
        "animation",
        "documentaries",
        "variety",
        "courses",
    ):
        raise ReleaseConflict(f"Unknown gallery category at {path}")
    depth = 3 if category in ("movies", "tv") else 2
    if collection:
        if category != "movies" or len(parts) < 5 or parts[2] != collection:
            raise ReleaseConflict(f"Unexpected collection {collection!r} at {path}")
        depth += 1
    if len(parts) <= depth or (category == "movies" and len(parts) != depth + 1):
        raise ReleaseConflict(
            f"Ambiguous release folder at {path}, collection={collection!r}"
        )
    return "/".join(parts[:depth])


def allocate_releases(rows: Iterable[Subtitle]) -> dict[str, Release]:
    groups = defaultdict(list)
    for row in rows:
        if row.release_id is not None:
            groups[row.release_id].append(row)

    # Verify coherence before assigning any routes. Course years describe
    # individual lectures rather than the release date of the series.
    conflicts = []
    years = {}
    for folder, members in groups.items():
        first = members[0]
        if not re.fullmatch("[a-z0-9-]+", first.slug):
            conflicts.append(f"Invalid gallery slug {first.slug!r} at {first.path}")
        for field in ("slug", "year", "tmdb_id", "title_en", "title_zh"):
            values = {getattr(m, field) for m in members}
            if len(values) > 1 and not (
                first.category == "courses" and field == "year"
            ):
                conflicts.append(
                    f"Conflicting {field} in {folder}: "
                    + ", ".join(f"{m.path}={getattr(m, field)!r}" for m in members)
                )
            if field == "year":
                years[folder] = first.year if len(values) == 1 else None
    if conflicts:
        raise ReleaseConflict("\n".join(conflicts))

    firsts = {folder: members[0] for folder, members in groups.items()}
    slugs = Counter((r.category, r.slug) for r in firsts.values())
    proposed = {}
    for folder, r in firsts.items():
        duplicate = slugs[r.category, r.slug] > 1
        proposed[folder] = (
            f"{r.slug}-{years[folder]}" if duplicate and years[folder] else r.slug
        )
    counts = Counter((r.category, proposed[folder]) for folder, r in firsts.items())
    # Reserve every literal slug and year-based proposal before breaking ties.
    used = set(slugs) | set(counts)
    releases = {}
    for folder, row in sorted(firsts.items()):
        category = row.category
        slug = proposed[folder]
        if slugs[category, row.slug] > 1 and (
            (category, slug) in slugs or counts[category, slug] > 1
        ):
            digest = hashlib.sha256(folder.encode()).hexdigest()
            for length in range(10, 65, 2):
                candidate = f"{slug}-{digest[:length]}"
                if (category, candidate) not in used:
                    slug = candidate
                    used.add((category, slug))
                    break
            else:
                raise ReleaseConflict(f"Unable to allocate a unique route for {folder}")
        releases[folder] = Release(
            folder,
            category,
            slug,
            row.title_en,
            row.title_zh,
            years[folder],
            row.tmdb_id,
        )
    return releases
