"""Bearer-only TMDB detail lookups with an atomic, project-local cache."""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Literal


class MetadataError(RuntimeError):
    """A lookup failed and must not be cached as absent."""


@dataclass(frozen=True, slots=True)
class Media:
    kind: Literal["movie", "tv"]
    id: int

    def __post_init__(self):
        if self.kind not in ("movie", "tv") or type(self.id) is not int or self.id < 1:
            raise ValueError("Invalid TMDB identity")


@dataclass(frozen=True, slots=True)
class _Bearer:
    value: str = field(repr=False)


def owned_path(path: Path) -> Path:
    """Reject symlinks, including symlinked parents and scratch directories."""
    path = Path(os.path.abspath(path))
    if path.resolve() != path:
        raise ValueError(f"Expected a path without links: {path}")
    return path


def write_json(path: Path, data: dict | None) -> None:
    path = owned_path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(
        dir=path.parent, mode="w", encoding="utf-8", delete=False
    ) as out:
        temporary = Path(out.name)
        try:
            json.dump(data, out, ensure_ascii=False, allow_nan=False)
            out.write("\n")
            out.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


class TmdbClient:
    """Serial requests stay below nine per second, including retries."""

    def __init__(self, cache_dir: Path, *, offline: bool):
        self.cache = owned_path(cache_dir / "details-v2")
        self.token = (
            None if offline else _Bearer(os.environ.get("TMDB_ACCESS_TOKEN", ""))
        )
        if self.token and not self.token.value:
            raise MetadataError("Set TMDB_ACCESS_TOKEN or use --offline")
        self.next_request = 0.0

    def fetch(self, media: Media) -> dict | None:
        path = owned_path(self.cache / f"{media.kind}-{media.id}.json")
        if path.is_file():
            detail = json.loads(path.read_text(encoding="utf-8"))
            if detail is None or (
                isinstance(detail, dict) and detail.get("id") == media.id
            ):
                return detail
            raise MetadataError(f"Incorrect cached identity for {media}")
        if self.token is None:
            return None
        url = f"https://api.themoviedb.org/3/{media.kind}/{media.id}?language=zh-CN&append_to_response=translations,external_ids"
        for attempt in range(4):
            time.sleep(max(0, self.next_request - time.monotonic()))
            self.next_request = time.monotonic() + 1 / 9
            request = urllib.request.Request(
                url, headers={"Accept": "application/json"}
            )
            request.add_unredirected_header(
                "Authorization", f"Bearer {self.token.value}"
            )
            try:
                with urllib.request.urlopen(request, timeout=15) as response:
                    detail = json.load(response)
            except urllib.error.HTTPError as error:
                error.close()
                if error.code == 404:
                    write_json(path, None)
                    return None
                if error.code not in (429, 500, 502, 503, 504):
                    raise MetadataError(
                        f"TMDB returned HTTP {error.code} for {media}"
                    ) from None
            except (OSError, ValueError):
                pass
            else:
                if isinstance(detail, dict) and detail.get("id") == media.id:
                    write_json(path, detail)
                    return detail
            if attempt < 3:
                time.sleep(2**attempt)
        raise MetadataError(f"TMDB lookup failed after four attempts for {media}")
