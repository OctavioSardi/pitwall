"""Load the frozen raw captures and turn them into warehouse tables."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

from pitwall.ingest.jolpica import (
    parse_constructor_standings,
    parse_driver_standings,
    parse_races,
    parse_results,
    parse_seasons,
)
from pitwall.ingest.openf1 import (
    parse_drivers,
    parse_intervals,
    parse_laps,
    parse_pits,
    parse_positions,
    parse_sessions,
    parse_stints,
)
from pitwall.paths import find_repo_root
from pitwall.util import NATURAL_KEYS, dedupe_rows


def read_json(path: Path) -> Any:
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as handle:
        return json.load(handle)


def load_tables(root: Path | None = None) -> dict[str, list[dict[str, Any]]]:
    root = root or find_repo_root()
    jolpica = root / "fixtures" / "raw" / "jolpica"
    openf1 = root / "fixtures" / "raw" / "openf1"
    tables = {
        "seasons": parse_seasons(read_json(jolpica / "seasons.json")),
        "races": parse_races(read_json(jolpica / "races_1950.json"))
        + parse_races(read_json(jolpica / "races_2024.json")),
        "race_results": parse_results(read_json(jolpica / "results_1950_r1.json"))
        + parse_results(read_json(jolpica / "results_2024_last.json")),
        "driver_standings": parse_driver_standings(read_json(jolpica / "driver_standings_2024.json")),
        "constructor_standings": parse_constructor_standings(
            read_json(jolpica / "constructor_standings_2024.json")
        ),
        "openf1_sessions": parse_sessions(read_json(openf1 / "session_9165.json")),
        "openf1_drivers": parse_drivers(read_json(openf1 / "drivers_9165.json")),
        "openf1_laps": parse_laps(read_json(openf1 / "laps_9165.json.gz")),
        "openf1_stints": parse_stints(read_json(openf1 / "stints_9165.json")),
        "openf1_pits": parse_pits(read_json(openf1 / "pits_9165.json")),
        "openf1_positions": parse_positions(read_json(openf1 / "positions_9165.json")),
        "openf1_intervals": parse_intervals(read_json(openf1 / "intervals_9165.json.gz")),
    }
    return {name: dedupe_rows(rows, NATURAL_KEYS[name]) for name, rows in tables.items()}
