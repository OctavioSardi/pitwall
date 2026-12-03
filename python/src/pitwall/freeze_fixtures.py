"""Regenerate parquet golden files, the serving catalog, and the replay feed.

Raw JSON captures stay the inputs. Parquet files are the frozen outputs the
regression tests compare against. Re-run this only when a parser change is
intentional, then review the diff.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from pitwall.analytics import build_catalog
from pitwall.corpus import read_json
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
from pitwall.ingest.telemetry import downsample_telemetry, reference_trace
from pitwall.live.messages import downsample_intervals, messages_from_rows, write_replay
from pitwall.paths import find_repo_root, golden_dir, replay_path, serving_catalog_path
from pitwall.util import NATURAL_KEYS, dedupe_rows


def load_for_freeze(root: Path, intervals_source: Path | None) -> dict[str, list[dict[str, Any]]]:
    jolpica = root / "fixtures" / "raw" / "jolpica"
    openf1 = root / "fixtures" / "raw" / "openf1"
    intervals_path = intervals_source or (openf1 / "intervals_9165.json.gz")
    raw_intervals = read_json(intervals_path)
    if len(raw_intervals) > 4000:
        raw_intervals = downsample_intervals(raw_intervals, every_seconds=60)
        destination = openf1 / "intervals_9165.json.gz"
        destination.parent.mkdir(parents=True, exist_ok=True)
        with gzip.open(destination, "wt", encoding="utf-8") as handle:
            json.dump(raw_intervals, handle)
        raw_intervals = read_json(destination)
    elif intervals_source and intervals_source.resolve() != (openf1 / "intervals_9165.json.gz").resolve():
        destination = openf1 / "intervals_9165.json.gz"
        with gzip.open(destination, "wt", encoding="utf-8") as handle:
            json.dump(raw_intervals, handle)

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
        "openf1_intervals": parse_intervals(raw_intervals),
    }
    return {name: dedupe_rows(rows, NATURAL_KEYS[name]) for name, rows in tables.items()}


def write_golden(root: Path, tables: dict[str, list[dict[str, Any]]]) -> None:
    destination = golden_dir(root)
    destination.mkdir(parents=True, exist_ok=True)
    for name, rows in tables.items():
        frame = pa.Table.from_pylist(rows)
        pq.write_table(frame, destination / f"{name}.parquet")
    sample = pa.Table.from_pylist(
        [
            {
                "session_key": 0,
                "driver_number": 1,
                "date": "1970-01-01T00:00:00Z",
                "speed": 0,
                "rpm": 0,
                "n_gear": 0,
                "throttle": 0,
                "brake": 0,
                "distance": 0,
                "drs": 0,
                "x": 0,
                "y": 0,
            }
        ]
    )
    pq.write_table(sample, destination / "telemetry_schema_sample.parquet")
    downsampled = downsample_telemetry(reference_trace(), every=2)
    pq.write_table(pa.Table.from_pylist(downsampled), destination / "telemetry_downsampled.parquet")


def write_serving(root: Path, tables: dict[str, list[dict[str, Any]]]) -> None:
    catalog = build_catalog(tables)
    path = serving_catalog_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")


def write_recorded_session(root: Path, tables: dict[str, list[dict[str, Any]]]) -> int:
    messages = messages_from_rows(tables["openf1_positions"], tables["openf1_intervals"])
    write_replay(replay_path(root), messages)
    return len(messages)


def freeze(intervals_source: Path | None = None) -> dict[str, int]:
    root = find_repo_root()
    tables = load_for_freeze(root, intervals_source)
    write_golden(root, tables)
    write_serving(root, tables)
    replay_count = write_recorded_session(root, tables)
    counts = {name: len(rows) for name, rows in tables.items()}
    counts["replay_messages"] = replay_count
    return counts
