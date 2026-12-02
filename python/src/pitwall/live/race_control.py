"""Track-status banner derived from race-control messages."""

from __future__ import annotations

from typing import Any

from pitwall.util import parse_datetime


def safety_car_deployments(messages: list[dict[str, Any]]) -> int:
    count = 0
    for message in messages:
        category = (message.get("category") or "").upper()
        text = (message.get("message") or "").upper()
        if category == "SAFETYCAR" and "DEPLOYED" in text:
            count += 1
    return count


def track_status(messages: list[dict[str, Any]]) -> dict[str, Any]:
    """Latest flag the timing tower should show.

    A chequered flag latches the race as finished. Sector yellows that arrive
    after the flag do not replace it. Safety car and VSC still win if they
    are deployed later.
    """
    ordered = sorted(messages, key=lambda row: (parse_datetime(row.get("date")) or _epoch(), row.get("message") or ""))
    status = "GREEN"
    text = None
    sector = None
    finished = False
    for message in ordered:
        kind = _classify(message)
        if kind is None:
            continue
        if finished and kind in {"YELLOW", "DOUBLE YELLOW", "CLEAR", "GREEN"}:
            continue
        if kind == "CHEQUERED":
            finished = True
            status = "CHEQUERED"
            text = message.get("message") or "CHEQUERED FLAG"
            sector = None
            continue
        if kind == "CLEAR":
            if status in {"YELLOW", "DOUBLE YELLOW", "SC", "VSC"}:
                status = "GREEN"
                text = message.get("message")
                sector = None
            continue
        status = kind
        text = message.get("message")
        sector = message.get("sector") if kind in {"YELLOW", "DOUBLE YELLOW"} else None
    return {
        "trackStatus": status,
        "trackMessage": text,
        "sector": sector,
        "safetyCarDeployments": safety_car_deployments(messages),
    }


def _epoch():
    from datetime import UTC, datetime

    return datetime(1970, 1, 1, tzinfo=UTC)


def _classify(message: dict[str, Any]) -> str | None:
    flag = (message.get("flag") or "").upper()
    text = (message.get("message") or "").upper()
    category = (message.get("category") or "").upper()
    if "VIRTUAL SAFETY CAR DEPLOYED" in text:
        return "VSC"
    if "SAFETY CAR DEPLOYED" in text or "SAFETY CAR IN THIS LAP" in text:
        return "SC"
    # "CHEQUERED FLAG" contains the letters "RED FLAG", so the chequered
    # flag has to be recognised before any red-flag text search.
    if flag == "CHEQUERED" or text.startswith("CHEQUERED") or "SESSION FINISHED" in text or (
        category == "SESSIONSTATUS" and "FINISHED" in text
    ):
        return "CHEQUERED"
    if flag == "RED" or text == "RED FLAG" or text.startswith("RED FLAG"):
        return "RED"
    if flag == "DOUBLE YELLOW":
        return "DOUBLE YELLOW"
    if flag == "YELLOW":
        return "YELLOW"
    if flag in {"CLEAR", "GREEN"}:
        return "CLEAR" if flag == "CLEAR" else "GREEN"
    if "VIRTUAL SAFETY CAR ENDING" in text:
        return "CLEAR"
    return None
