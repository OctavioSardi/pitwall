"""Recorded-session replay messages and the shared live payload shape."""

from __future__ import annotations

import gzip
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from pitwall.util import as_int, as_metric_text, message_id, parse_datetime


def normalize_live_payload(topic: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize one OpenF1 payload.

    Position and interval messages keep the phase 1 field set so their
    message ids still match the committed replay file. Other streams add
    the columns their ClickHouse tables need.
    """
    topic_name = topic if topic.startswith("v1/") else f"v1/{topic.strip('/')}"
    kind = topic_name.split("/", 1)[1]
    if kind in {"position", "intervals"}:
        return _normalize_timing(topic_name, payload)
    if kind == "race_control":
        return _normalize_race_control(topic_name, payload)
    if kind == "weather":
        return _normalize_weather(topic_name, payload)
    if kind == "laps":
        return _normalize_lap(topic_name, payload)
    if kind == "pit":
        return _normalize_pit(topic_name, payload)
    if kind == "stints":
        return _normalize_stint(topic_name, payload)
    if kind == "feed":
        return _normalize_feed(topic_name, payload)
    if kind == "clock":
        return _normalize_clock(topic_name, payload)
    if kind in {"drivers", "session", "telemetry"}:
        return _normalize_record(topic_name, payload)
    return None


def _normalize_timing(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    raw_date = payload.get("date") or payload.get("date_start")
    if not raw_date or payload.get("session_key") is None:
        return None
    driver = as_int(payload.get("driver_number")) or 0
    message = {
        "topic": topic_name,
        "session_key": int(payload["session_key"]),
        "meeting_key": int(payload.get("meeting_key") or 0),
        "driver_number": driver,
        "position": as_int(payload.get("position")),
        "gap_to_leader": as_metric_text(payload.get("gap_to_leader")),
        "interval": as_metric_text(payload.get("interval")),
        "date": raw_date if isinstance(raw_date, str) else parse_datetime(raw_date).isoformat(),
    }
    message["message_id"] = message_id(message)
    return message


def _stamp(message: dict[str, Any]) -> dict[str, Any]:
    message["message_id"] = message_id(message)
    return message


def _session_fields(payload: dict[str, Any]) -> dict[str, Any] | None:
    if payload.get("session_key") is None:
        return None
    return {
        "session_key": int(payload["session_key"]),
        "meeting_key": int(payload.get("meeting_key") or 0),
    }


def _normalize_race_control(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    base = _session_fields(payload)
    raw_date = payload.get("date")
    if base is None or not raw_date:
        return None
    driver = as_int(payload.get("driver_number"))
    return _stamp(
        {
            "topic": topic_name,
            **base,
            "driver_number": driver,
            "lap_number": as_int(payload.get("lap_number")),
            "category": payload.get("category") or "",
            "flag": payload.get("flag") or None,
            "scope": payload.get("scope") or None,
            "sector": as_int(payload.get("sector")),
            "message": payload.get("message") or "",
            "date": raw_date if isinstance(raw_date, str) else _iso(raw_date),
        }
    )


def _normalize_weather(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    from pitwall.util import as_float

    base = _session_fields(payload)
    raw_date = payload.get("date")
    if base is None or not raw_date:
        return None
    return _stamp(
        {
            "topic": topic_name,
            **base,
            "driver_number": 0,
            "date": raw_date if isinstance(raw_date, str) else _iso(raw_date),
            "air_temperature": as_float(payload.get("air_temperature")),
            "track_temperature": as_float(payload.get("track_temperature")),
            "humidity": as_float(payload.get("humidity")),
            "pressure": as_float(payload.get("pressure")),
            "rainfall": as_int(payload.get("rainfall")),
            "wind_direction": as_int(payload.get("wind_direction")),
            "wind_speed": as_float(payload.get("wind_speed")),
        }
    )


def _jsonable(row: dict[str, Any]) -> dict[str, Any]:
    cleaned = {}
    for key, value in row.items():
        if isinstance(value, datetime):
            cleaned[key] = _iso(value)
        else:
            cleaned[key] = value
    return cleaned


def _normalize_lap(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    from pitwall.ingest.openf1 import parse_laps

    if payload.get("session_key") is None or payload.get("lap_number") is None:
        return None
    row = _jsonable(parse_laps([payload])[0])
    message = {"topic": topic_name, **row, "date": row.get("date_start") or ""}
    if not message["date"]:
        return None
    return _stamp(message)


def _normalize_pit(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    from pitwall.ingest.openf1 import parse_pits

    if payload.get("session_key") is None or payload.get("date") is None:
        return None
    row = _jsonable(parse_pits([payload])[0])
    message = {"topic": topic_name, **row, "date": row.get("date") or ""}
    if not message["date"]:
        return None
    return _stamp(message)


def _normalize_stint(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    from pitwall.ingest.openf1 import parse_stints

    if payload.get("session_key") is None or payload.get("stint_number") is None:
        return None
    row = _jsonable(parse_stints([payload])[0])
    message = {
        "topic": topic_name,
        **row,
        "date": _iso(payload.get("date")) if payload.get("date") else "",
    }
    return _stamp(message)


def _normalize_record(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    if payload.get("session_key") is None:
        return None
    return _stamp({"topic": topic_name, **_jsonable(payload)})


def _normalize_feed(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    base = _session_fields(payload)
    if base is None:
        return None
    raw_date = payload.get("date") or "1970-01-01T00:00:00Z"
    return _stamp(
        {
            "topic": topic_name,
            **base,
            "driver_number": 0,
            "date": raw_date if isinstance(raw_date, str) else _iso(raw_date),
            "mode": payload.get("mode") or "replay",
            "generation": as_int(payload.get("generation")) or 0,
        }
    )


def _normalize_clock(topic_name: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    base = _session_fields(payload)
    if base is None:
        return None
    raw_date = payload.get("date") or payload.get("clock_utc") or ""
    return _stamp(
        {
            "topic": topic_name,
            **base,
            "driver_number": 0,
            "date": raw_date if isinstance(raw_date, str) else _iso(raw_date),
            "clock_utc": payload.get("clock_utc") or None,
            "extrapolating": payload.get("extrapolating"),
            "remaining": payload.get("remaining") or None,
            "session_status": payload.get("session_status") or None,
        }
    )


def downsample_intervals(rows: list[dict[str, Any]], every_seconds: int = 60) -> list[dict[str, Any]]:
    """Keep one interval per driver per window, and always the last sample."""
    ordered = sorted(rows, key=lambda row: (int(row["driver_number"]), str(row["date"])))
    kept: list[dict[str, Any]] = []
    last_kept: dict[int, datetime] = {}
    for row in ordered:
        driver = int(row["driver_number"])
        stamp = parse_datetime(row["date"])
        if stamp is None:
            continue
        previous = last_kept.get(driver)
        if previous is None or stamp - previous >= timedelta(seconds=every_seconds):
            kept.append(row)
            last_kept[driver] = stamp
    seen = {(int(row["driver_number"]), str(row["date"])) for row in kept}
    last_by_driver: dict[int, dict[str, Any]] = {}
    for row in ordered:
        last_by_driver[int(row["driver_number"])] = row
    for row in last_by_driver.values():
        identity = (int(row["driver_number"]), str(row["date"]))
        if identity not in seen:
            kept.append(row)
    return kept


def messages_from_rows(
    positions: list[dict[str, Any]], intervals: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = []
    for row in positions:
        payload = {
            "session_key": row["session_key"],
            "meeting_key": row["meeting_key"],
            "driver_number": row["driver_number"],
            "position": row["position"],
            "date": _iso(row["date"]),
        }
        normalized = normalize_live_payload("v1/position", payload)
        if normalized:
            messages.append(normalized)
    for row in intervals:
        payload = {
            "session_key": row["session_key"],
            "meeting_key": row["meeting_key"],
            "driver_number": row["driver_number"],
            "gap_to_leader": row.get("gap_to_leader"),
            "interval": row.get("interval"),
            "date": _iso(row["date"]),
        }
        normalized = normalize_live_payload("v1/intervals", payload)
        if normalized:
            messages.append(normalized)
    messages.sort(key=lambda item: (item["date"], item["topic"], item["driver_number"]))
    return messages


def _iso(value: Any) -> str:
    if isinstance(value, str):
        return value
    parsed = parse_datetime(value)
    if parsed is None:
        return ""
    return parsed.isoformat().replace("+00:00", "Z")


def read_replay(path: Path) -> list[dict[str, Any]]:
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def write_replay(path: Path, messages: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        for message in messages:
            handle.write(json.dumps(message, separators=(",", ":")) + "\n")
