"""Recorded-session replay messages and the shared live payload shape."""

from __future__ import annotations

import gzip
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from pitwall.util import as_int, as_metric_text, message_id, parse_datetime


def normalize_live_payload(topic: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    topic_name = topic if topic.startswith("v1/") else f"v1/{topic.strip('/')}"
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
