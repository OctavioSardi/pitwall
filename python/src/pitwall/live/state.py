"""Merge position and interval samples into one row per car.

Position and interval updates arrive on different topics and at different
timestamps. A newer position must not wipe the last gap, and an older sample
must not rewind a newer one. Each field moves forward on its own clock.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pitwall.util import parse_datetime


def empty_timing_state() -> dict[tuple[int, int, int], dict[str, Any]]:
    return {}


def apply_timing_message(
    state: dict[tuple[int, int, int], dict[str, Any]], message: dict[str, Any]
) -> dict[str, Any] | None:
    topic = message.get("topic")
    if topic not in {"v1/position", "v1/intervals"}:
        return None
    driver = int(message.get("driver_number") or 0)
    if driver == 0 or message.get("session_key") is None:
        return None
    generation = int(message.get("generation") or 0)
    key = (int(message["session_key"]), generation, driver)
    incoming = parse_datetime(message.get("date"))
    current = state.get(key)
    if current is None:
        current = {
            "session_key": int(message["session_key"]),
            "generation": generation,
            "driver_number": driver,
            "position": None,
            "gap_to_leader": None,
            "interval": None,
            "position_date": None,
            "interval_date": None,
            "date": incoming,
        }
    if topic == "v1/position" and _is_newer(incoming, current.get("position_date")):
        position = message.get("position")
        if position is not None:
            current["position"] = int(position)
            current["position_date"] = incoming
    if topic == "v1/intervals" and _is_newer(incoming, current.get("interval_date")):
        current["gap_to_leader"] = message.get("gap_to_leader")
        current["interval"] = message.get("interval")
        current["interval_date"] = incoming
    current["date"] = _max_date(current.get("position_date"), current.get("interval_date"))
    state[key] = current
    return current


def timing_rows(state: dict[tuple[int, int, int], dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for row in state.values():
        if row.get("date") is None:
            continue
        rows.append(
            {
                "session_key": row["session_key"],
                "generation": row["generation"],
                "driver_number": row["driver_number"],
                "position": row["position"],
                "gap_to_leader": row["gap_to_leader"],
                "interval": row["interval"],
                "date": row["date"],
            }
        )
    return rows


def _is_newer(incoming: datetime | None, previous: datetime | None) -> bool:
    if incoming is None:
        return False
    if previous is None:
        return True
    return incoming >= previous


def _max_date(left: datetime | None, right: datetime | None) -> datetime | None:
    if left is None:
        return right
    if right is None:
        return left
    return left if left >= right else right
