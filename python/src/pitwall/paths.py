"""Locate the repository root and fixture files."""

from __future__ import annotations

import os
from pathlib import Path


def find_repo_root() -> Path:
    env = os.environ.get("PITWALL_REPO_ROOT")
    if env:
        root = Path(env).resolve()
        if not root.is_dir():
            raise FileNotFoundError(f"PITWALL_REPO_ROOT does not exist: {root}")
        return root
    start = Path.cwd().resolve()
    candidates = [start, *start.parents, *Path(__file__).resolve().parents]
    for candidate in candidates:
        fixtures = candidate / "fixtures" / "raw" / "jolpica"
        marker = candidate / "python" / "pyproject.toml"
        if fixtures.is_dir() and marker.is_file():
            return candidate
    raise FileNotFoundError(
        "Could not find the Pitwall repo root. Set PITWALL_REPO_ROOT to the checkout."
    )


def raw_dir(root: Path | None = None) -> Path:
    return (root or find_repo_root()) / "fixtures" / "raw"


def golden_dir(root: Path | None = None) -> Path:
    return (root or find_repo_root()) / "fixtures" / "golden"


def replay_path(root: Path | None = None) -> Path:
    return (root or find_repo_root()) / "fixtures" / "replay" / "singapore_2023_race.jsonl.gz"


def serving_catalog_path(root: Path | None = None) -> Path:
    return (root or find_repo_root()) / "fixtures" / "serving" / "catalog.json"
