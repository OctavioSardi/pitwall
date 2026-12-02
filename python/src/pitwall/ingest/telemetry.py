"""FastF1-shaped telemetry fixture loader.

Phase 1 freezes the column contract and can read a parquet sample. Pulling a
FastF1 session cache is intentionally not part of this slice: those caches are
large and the download is not deterministic enough for CI. See ROADMAP.md.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

TELEMETRY_COLUMNS = (
    "session_key",
    "driver_number",
    "date",
    "speed",
    "rpm",
    "n_gear",
    "throttle",
    "brake",
    "drs",
    "x",
    "y",
)


class FastF1NotInThisPhase(RuntimeError):
    """Raised when code asks for a live FastF1 download."""


def load_telemetry_parquet(path: Path) -> list[dict[str, Any]]:
    table = pq.read_table(path)
    missing = [column for column in TELEMETRY_COLUMNS if column not in table.column_names]
    if missing:
        raise ValueError(f"Telemetry parquet is missing columns: {', '.join(missing)}")
    rows = table.select(list(TELEMETRY_COLUMNS)).to_pylist()
    return rows


def extract_with_fastf1(*_args: object, **_kwargs: object) -> list[dict[str, Any]]:
    raise FastF1NotInThisPhase(
        "FastF1 cache extraction is phase 2. Load a frozen telemetry parquet with "
        "load_telemetry_parquet(), or see ROADMAP.md."
    )
