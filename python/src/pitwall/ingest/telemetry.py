"""FastF1 car telemetry.

`extract_with_fastf1` loads a session through a pinned FastF1 install and a
local cache directory, then downsamples car data (speed, throttle, brake,
gear, RPM, DRS, distance) so a race does not land one row per 4 Hz sample.

CI never calls FastF1. `fixtures/golden/telemetry_downsampled.parquet` is the
output of `downsample_telemetry` on `reference_trace()`, and the schema sample
locks the column contract.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

TELEMETRY_COLUMNS = (
    "session_key",
    "driver_number",
    "date",
    "distance",
    "speed",
    "throttle",
    "brake",
    "n_gear",
    "rpm",
    "drs",
    "x",
    "y",
)

FASTF1_VERSION = "3.10.0"


def reference_trace() -> list[dict[str, Any]]:
    """Small car-data trace the golden parquet is built from. Not a live download."""
    rows: list[dict[str, Any]] = []
    for driver, base_speed in ((1, 280), (16, 270)):
        for index in range(6):
            rows.append(
                {
                    "session_key": 9165,
                    "driver_number": driver,
                    "date": f"2023-09-17T12:10:0{index}Z",
                    "distance": float(index * 50),
                    "speed": float(base_speed + index),
                    "throttle": float(100 - index),
                    "brake": 1 if index == 5 else 0,
                    "n_gear": 8,
                    "rpm": 11000 + index * 10,
                    "drs": 1 if index >= 4 else 0,
                    "x": index * 10,
                    "y": index,
                }
            )
    return rows


def downsample_telemetry(rows: list[dict[str, Any]], *, every: int = 25) -> list[dict[str, Any]]:
    """Keep every Nth sample per driver, and always the last sample."""
    if every < 1:
        raise ValueError("every must be at least 1")
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(int(row["driver_number"]), []).append(row)
    kept: list[dict[str, Any]] = []
    for driver in sorted(grouped):
        ordered = sorted(grouped[driver], key=lambda item: str(item.get("date") or ""))
        chosen = [row for index, row in enumerate(ordered) if index % every == 0]
        if ordered and (not chosen or chosen[-1] is not ordered[-1]):
            chosen.append(ordered[-1])
        for row in chosen:
            kept.append(_coerce_row(row))
    return kept


def load_telemetry_parquet(path: Path) -> list[dict[str, Any]]:
    table = pq.read_table(path)
    missing = [column for column in TELEMETRY_COLUMNS if column not in table.column_names]
    if missing:
        raise ValueError(f"Telemetry parquet is missing columns: {', '.join(missing)}")
    return [_coerce_row(row) for row in table.select(list(TELEMETRY_COLUMNS)).to_pylist()]


def extract_with_fastf1(
    year: int,
    event: str | int,
    session_name: str,
    *,
    cache_dir: str | Path,
    session_key: int,
    every: int = 25,
    drivers: list[str | int] | None = None,
) -> list[dict[str, Any]]:
    """Download or read a FastF1 session cache and return downsampled car data.

    Install the pinned extra first: `uv sync --extra telemetry` (fastf1==3.10.0).
    `cache_dir` is the only place FastF1 writes. Pass `drivers` to limit the extract.
    """
    try:
        import fastf1
    except ImportError as exc:
        raise RuntimeError(
            "FastF1 is not installed. From python/: uv sync --extra telemetry "
            f"(pinned fastf1=={FASTF1_VERSION})."
        ) from exc
    cache = Path(cache_dir)
    cache.mkdir(parents=True, exist_ok=True)
    fastf1.Cache.enable_cache(str(cache))
    session = fastf1.get_session(year, event, session_name)
    session.load(telemetry=True, weather=False, messages=False)
    selected = list(drivers) if drivers is not None else list(session.drivers)
    rows: list[dict[str, Any]] = []
    for driver in selected:
        frame = session.laps.pick_drivers(str(driver)).get_telemetry()
        number = _driver_number(driver, frame)
        rows.extend(_rows_from_frame(frame, session_key=session_key, driver_number=number))
    return downsample_telemetry(rows, every=every)


def _rows_from_frame(frame: Any, *, session_key: int, driver_number: int) -> list[dict[str, Any]]:
    records = frame.to_dict(orient="records")
    rows = []
    for record in records:
        brake = record.get("Brake")
        if isinstance(brake, bool):
            brake_value = 1 if brake else 0
        else:
            brake_value = brake
        date = record.get("Date")
        rows.append(
            {
                "session_key": session_key,
                "driver_number": driver_number,
                "date": date.isoformat().replace("+00:00", "Z") if hasattr(date, "isoformat") else date,
                "distance": record.get("Distance"),
                "speed": record.get("Speed"),
                "throttle": record.get("Throttle"),
                "brake": brake_value,
                "n_gear": record.get("nGear"),
                "rpm": record.get("RPM"),
                "drs": record.get("DRS"),
                "x": record.get("X") or 0,
                "y": record.get("Y") or 0,
            }
        )
    return rows


def _driver_number(driver: str | int, frame: Any) -> int:
    if isinstance(driver, int) or (isinstance(driver, str) and driver.isdigit()):
        return int(driver)
    number = getattr(frame, "driver_number", None)
    if number is not None:
        return int(number)
    raise ValueError(f"Could not resolve a car number for {driver}")


def _coerce_row(row: dict[str, Any]) -> dict[str, Any]:
    def number(value: Any, digits: int | None = None) -> float | int | None:
        if value is None or value == "":
            return None
        parsed = float(value)
        if digits is None:
            return int(parsed) if parsed.is_integer() else parsed
        rounded = round(parsed, digits)
        return int(rounded) if float(rounded).is_integer() else rounded

    date = row.get("date")
    if hasattr(date, "isoformat"):
        date = date.isoformat().replace("+00:00", "Z")
    return {
        "session_key": int(row["session_key"]),
        "driver_number": int(row["driver_number"]),
        "date": str(date),
        "distance": number(row.get("distance"), 3),
        "speed": number(row.get("speed"), 3),
        "throttle": number(row.get("throttle"), 3),
        "brake": None if row.get("brake") is None else int(row["brake"]),
        "n_gear": None if row.get("n_gear") is None else int(row["n_gear"]),
        "rpm": None if row.get("rpm") is None else int(float(row["rpm"])),
        "drs": None if row.get("drs") is None else int(row["drs"]),
        "x": number(row.get("x"), 3) or 0,
        "y": number(row.get("y"), 3) or 0,
    }
