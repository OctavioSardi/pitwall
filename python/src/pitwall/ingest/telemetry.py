"""FastF1 car telemetry.

`extract_with_fastf1` loads a session through a pinned FastF1 install and a
local cache directory, then downsamples car data (speed, throttle, brake,
gear, RPM, DRS, distance) so a race does not land one row per 4 Hz sample.

CI never calls FastF1. `fixtures/golden/telemetry_downsampled.parquet` is the
output of `downsample_telemetry` on `reference_trace()`, and the schema sample
locks the column contract.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta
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


# Marina Bay race-lap length and a speed profile along it, in metres and km/h.
# Car 1 is anchored at 280 km/h on the start/finish line.
_LAP_METRES = 5063.0
_MARINA_SPEED: tuple[tuple[float, float], ...] = (
    (0, 280),
    (180, 304),
    (360, 321),
    (500, 174),
    (640, 91),
    (820, 146),
    (1020, 114),
    (1260, 208),
    (1520, 279),
    (1720, 149),
    (1920, 98),
    (2180, 192),
    (2460, 258),
    (2680, 128),
    (2880, 82),
    (3140, 168),
    (3400, 107),
    (3640, 201),
    (3900, 252),
    (4140, 118),
    (4360, 186),
    (4600, 264),
    (4840, 312),
    (5063, 294),
)


def reference_trace() -> list[dict[str, Any]]:
    """Synthetic Marina Bay lap for cars 1 (VER) and 16 (LEC).

    Not a live download. The first sample of each car keeps the historical
    anchor (distance 0, 280 km/h and 270 km/h) so the serving fixture and the
    eval case stay stable. Later samples are a full lap, with braking zones,
    so a chart has a shape instead of four almost-flat points.
    """
    rows: list[dict[str, Any]] = []
    for driver in (1, 16):
        samples = _lap_samples(driver)
        for index, sample in enumerate(samples):
            moment = datetime(2023, 9, 17, 13, 10, tzinfo=UTC) + timedelta(milliseconds=220 * index)
            distance = float(sample["distance"])
            angle = (distance / _LAP_METRES) * math.tau
            rows.append(
                {
                    "session_key": 9165,
                    "driver_number": driver,
                    "date": moment.strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
                    "distance": distance,
                    "speed": float(sample["speed"]),
                    "throttle": float(sample["throttle"]),
                    "brake": sample["brake"],
                    "n_gear": sample["gear"],
                    "rpm": sample["rpm"],
                    "drs": sample["drs"],
                    "x": round(math.cos(angle) * 900, 3),
                    "y": round(math.sin(angle) * 420, 3),
                }
            )
    return rows


def reference_api_telemetry() -> dict[str, list[dict[str, Any]]]:
    """Car 1 and car 16 traces in the serving-fixture sample shape."""
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in reference_trace():
        coerced = _coerce_row(row)
        grouped.setdefault(str(coerced["driver_number"]), []).append(
            {
                "distance": coerced["distance"],
                "speed": coerced["speed"],
                "throttle": coerced["throttle"],
                "brake": coerced["brake"],
                "gear": coerced["n_gear"],
                "rpm": coerced["rpm"],
                "drs": coerced["drs"],
            }
        )
    return grouped


def _interp_speed(distance: float) -> float:
    points = _MARINA_SPEED
    if distance <= points[0][0]:
        return points[0][1]
    for (left_d, left_v), (right_d, right_v) in zip(points, points[1:], strict=True):
        if distance <= right_d:
            span = right_d - left_d
            blend = 0.0 if span == 0 else (distance - left_d) / span
            return left_v + (right_v - left_v) * blend
    return points[-1][1]


def _speed_at(distance: float, driver: int) -> int:
    own = _interp_speed(distance)
    if driver == 1:
        return int(round(own))
    ahead = _interp_speed(min(_LAP_METRES, distance + 28))
    if ahead < own - 1:
        return int(round(max(78, ahead)))
    return int(round(max(78, own - 10)))


def _gear_for(speed: float) -> int:
    if speed < 80:
        return 2
    if speed < 115:
        return 3
    if speed < 150:
        return 4
    if speed < 185:
        return 5
    if speed < 220:
        return 6
    if speed < 255:
        return 7
    return 8


def _lap_samples(driver: int) -> list[dict[str, float | int]]:
    distances = [0.0]
    cursor = 62.0
    while cursor < _LAP_METRES:
        distances.append(cursor)
        cursor += 62.0
    if distances[-1] != _LAP_METRES:
        distances.append(_LAP_METRES)
    speeds = [_speed_at(distance, driver) for distance in distances]
    samples: list[dict[str, float | int]] = []
    for index, distance in enumerate(distances):
        speed = speeds[index]
        nxt = speeds[index + 1] if index + 1 < len(speeds) else speed
        delta = nxt - speed
        if index == 0:
            throttle, brake, gear, rpm, drs = 100, 0, 8, 11000, 0
            speed = 280 if driver == 1 else 270
        else:
            if delta < -8:
                throttle, brake = 0, 1
            elif delta > 4:
                throttle, brake = 100, 0
            else:
                throttle, brake = 72, 0
            gear = _gear_for(speed)
            rpm = int(min(12800, max(6500, 4200 + speed * 26)))
            drs = 1 if speed >= 275 and (200 <= distance <= 460 or 4680 <= distance <= 5020) else 0
        samples.append(
            {
                "distance": distance,
                "speed": speed,
                "throttle": throttle,
                "brake": brake,
                "gear": gear,
                "rpm": rpm,
                "drs": drs,
            }
        )
    return samples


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
