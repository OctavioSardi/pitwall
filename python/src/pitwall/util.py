"""Small coercions shared by parsers, the live feed, and golden comparisons."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime
from typing import Any


def as_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def as_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def as_points(value: Any) -> float:
    number = float(value)
    if number.is_integer():
        return int(number)
    return number


def parse_date(value: str | None) -> date | None:
    if not value:
        return None
    return date.fromisoformat(value[:10])


def parse_datetime(value: str | datetime | None) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)
    text = str(value).replace("Z", "+00:00")
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def as_metric_text(value: Any) -> str | None:
    """Keep gap/interval values that may be a number or a string such as '+1 LAP'."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        return json.dumps(value)
    return str(value)


def message_id(payload: dict[str, Any]) -> str:
    body = {key: payload[key] for key in sorted(payload) if key != "message_id"}
    encoded = json.dumps(body, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha1(encoded.encode()).hexdigest()[:16]


def dedupe_rows(rows: list[dict[str, Any]], keys: tuple[str, ...]) -> list[dict[str, Any]]:
    """Last row for each natural key wins. Order of first appearance is kept."""
    index: dict[tuple[Any, ...], dict[str, Any]] = {}
    order: list[tuple[Any, ...]] = []
    for row in rows:
        key = tuple(row.get(field) for field in keys)
        if key not in index:
            order.append(key)
        index[key] = row
    return [index[key] for key in order]


def canonicalize(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Stable form for golden comparisons after a parquet round trip."""

    def value_of(value: Any) -> Any:
        if isinstance(value, datetime):
            return value.astimezone(UTC).isoformat().replace("+00:00", "Z")
        if isinstance(value, date):
            return value.isoformat()
        if isinstance(value, float) and value.is_integer():
            return int(value)
        if isinstance(value, float):
            return round(value, 6)
        return value

    normalized = [{key: value_of(row[key]) for key in sorted(row)} for row in rows]
    return sorted(normalized, key=lambda row: json.dumps(row, sort_keys=True, default=str))


NATURAL_KEYS: dict[str, tuple[str, ...]] = {
    "seasons": ("season",),
    "races": ("season", "round"),
    "race_results": ("season", "round", "driver_id"),
    "driver_standings": ("season", "round", "driver_id"),
    "constructor_standings": ("season", "round", "constructor_id"),
    "openf1_sessions": ("session_key",),
    "openf1_drivers": ("session_key", "driver_number"),
    "openf1_laps": ("session_key", "driver_number", "lap_number"),
    "openf1_stints": ("session_key", "driver_number", "stint_number"),
    "openf1_pits": ("session_key", "driver_number", "lap_number", "date"),
    "openf1_positions": ("session_key", "driver_number", "date"),
    "openf1_intervals": ("session_key", "driver_number", "date"),
    "openf1_meetings": ("meeting_key",),
    "live_messages": ("message_id",),
    "live_race_control": ("message_id",),
    "live_weather": ("message_id",),
    "live_feed": ("session_key",),
    "live_timing_state": ("session_key", "generation", "driver_number"),
    "car_telemetry": ("session_key", "driver_number", "date"),
    "live_car_position": ("session_key", "driver_number"),
    "live_session_clock": ("session_key",),
}
