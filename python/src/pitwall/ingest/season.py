"""Current-season fixture bundles.

Phase 1 `load_tables()` stays the regression corpus (1950, 2024, Singapore
2023). A later season is loaded only when its own raw capture exists, so
`pitwall ingest --season 2026 --source fixture` does not rewrite that corpus
and does not invent rows for a year we have not captured.
"""

from __future__ import annotations

from typing import Any

from pitwall.corpus import read_json
from pitwall.ingest.jolpica import (
    parse_constructor_standings,
    parse_driver_standings,
    parse_races,
    parse_results,
    parse_seasons,
)
from pitwall.ingest.openf1 import parse_meetings, parse_sessions
from pitwall.paths import find_repo_root
from pitwall.util import NATURAL_KEYS, dedupe_rows


def load_jolpica_season_fixture(season: int) -> dict[str, list[dict[str, Any]]] | None:
    root = find_repo_root() / "fixtures" / "raw" / "jolpica"
    races = root / f"races_{season}.json"
    results = root / f"results_{season}.json"
    drivers = root / f"driver_standings_{season}.json"
    constructors = root / f"constructor_standings_{season}.json"
    if not (races.is_file() and results.is_file() and drivers.is_file() and constructors.is_file()):
        return None
    seasons = parse_seasons(read_json(root / "seasons.json"))
    tables = {
        "seasons": [row for row in seasons if row["season"] == season] or seasons,
        "races": parse_races(read_json(races)),
        "race_results": parse_results(read_json(results)),
        "driver_standings": parse_driver_standings(read_json(drivers)),
        "constructor_standings": parse_constructor_standings(read_json(constructors)),
    }
    return {name: dedupe_rows(rows, NATURAL_KEYS[name]) for name, rows in tables.items()}


def load_openf1_season_fixture(year: int) -> dict[str, list[dict[str, Any]]] | None:
    root = find_repo_root() / "fixtures" / "raw" / "openf1"
    meetings = root / f"meetings_{year}.json"
    sessions = root / f"sessions_{year}.json"
    if not (meetings.is_file() and sessions.is_file()):
        return None
    tables = {
        "openf1_meetings": parse_meetings(read_json(meetings)),
        "openf1_sessions": parse_sessions(read_json(sessions)),
    }
    return {name: dedupe_rows(rows, NATURAL_KEYS[name]) for name, rows in tables.items()}
