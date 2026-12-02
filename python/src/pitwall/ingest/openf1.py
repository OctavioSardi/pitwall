"""OpenF1 REST client and parsers for sessions, drivers, laps, stints, pits, positions."""

from __future__ import annotations

from typing import Any

import httpx

from pitwall.rate_limit import RateLimiter
from pitwall.util import as_float, as_int, parse_datetime

Json = dict[str, Any]


class OpenF1Client:
    def __init__(
        self,
        base_url: str,
        limiter: RateLimiter,
        token: str | None = None,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 60,
    ) -> None:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        root = base_url.rstrip("/") + "/"
        self._client = httpx.Client(
            base_url=root, timeout=timeout, transport=transport, headers=headers
        )
        self._limiter = limiter

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> OpenF1Client:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def get(self, path: str, params: dict[str, Any] | None = None) -> list[Json]:
        self._limiter.acquire()
        response = self._client.get(path.lstrip("/"), params=params)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, list):
            raise ValueError(f"Expected a JSON array from {path}")
        return payload

    def session_bundle(self, session_key: int) -> dict[str, list[Json]]:
        params = {"session_key": session_key}
        return {
            "sessions": self.get("sessions", params),
            "drivers": self.get("drivers", params),
            "laps": self.get("laps", params),
            "stints": self.get("stints", params),
            "pits": self.get("pit", params),
            "positions": self.get("position", params),
        }

    def meetings(self, year: int) -> list[Json]:
        return self.get("meetings", {"year": year})

    def sessions_for_year(self, year: int) -> list[Json]:
        return self.get("sessions", {"year": year})

    def session_details(self, session_key: int, *, with_traces: bool = False) -> dict[str, list[Json]]:
        params = {"session_key": session_key}
        bundle = {
            "drivers": self.get("drivers", params),
            "laps": self.get("laps", params),
            "stints": self.get("stints", params),
            "pits": self.get("pit", params),
        }
        if with_traces:
            bundle["positions"] = self.get("position", params)
            bundle["intervals"] = self.get("intervals", params)
        return bundle


def parse_meetings(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "meeting_key": int(row["meeting_key"]),
                "year": int(row["year"]),
                "meeting_name": row.get("meeting_name") or "",
                "meeting_official_name": row.get("meeting_official_name") or "",
                "location": row.get("location") or "",
                "country_name": row.get("country_name") or "",
                "country_code": row.get("country_code") or "",
                "circuit_short_name": row.get("circuit_short_name") or "",
                "date_start": parse_datetime(row.get("date_start")),
                "date_end": parse_datetime(row.get("date_end")),
                "gmt_offset": row.get("gmt_offset") or "",
                "is_cancelled": bool(row.get("is_cancelled") or False),
            }
        )
    return parsed


def parse_sessions(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "year": int(row["year"]),
                "location": row.get("location") or "",
                "country_name": row.get("country_name") or "",
                "country_code": row.get("country_code") or "",
                "circuit_short_name": row.get("circuit_short_name") or "",
                "session_name": row.get("session_name") or "",
                "session_type": row.get("session_type") or "",
                "date_start": parse_datetime(row.get("date_start")),
                "date_end": parse_datetime(row.get("date_end")),
                "gmt_offset": row.get("gmt_offset") or "",
                "is_cancelled": bool(row.get("is_cancelled") or False),
            }
        )
    return parsed


def parse_drivers(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "broadcast_name": row.get("broadcast_name") or "",
                "full_name": row.get("full_name") or "",
                "first_name": row.get("first_name") or "",
                "last_name": row.get("last_name") or "",
                "name_acronym": row.get("name_acronym") or "",
                "team_name": row.get("team_name") or "",
                "team_colour": (row.get("team_colour") or "").replace("#", ""),
            }
        )
    return parsed


def parse_laps(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "lap_number": int(row["lap_number"]),
                "date_start": parse_datetime(row.get("date_start")),
                "lap_duration": as_float(row.get("lap_duration")),
                "duration_sector_1": as_float(row.get("duration_sector_1")),
                "duration_sector_2": as_float(row.get("duration_sector_2")),
                "duration_sector_3": as_float(row.get("duration_sector_3")),
                "i1_speed": as_int(row.get("i1_speed")),
                "i2_speed": as_int(row.get("i2_speed")),
                "st_speed": as_int(row.get("st_speed")),
                "is_pit_out_lap": bool(row.get("is_pit_out_lap") or False),
            }
        )
    return parsed


def parse_stints(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "stint_number": int(row["stint_number"]),
                "compound": row.get("compound") or "",
                "lap_start": int(row["lap_start"]),
                "lap_end": int(row["lap_end"]),
                "tyre_age_at_start": as_int(row.get("tyre_age_at_start")) or 0,
            }
        )
    return parsed


def parse_pits(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "lap_number": int(row["lap_number"]),
                "date": parse_datetime(row.get("date")),
                "lane_duration": as_float(row.get("lane_duration")),
                "pit_duration": as_float(row.get("pit_duration")),
                "stop_duration": as_float(row.get("stop_duration")),
            }
        )
    return parsed


def parse_positions(rows: list[Json]) -> list[dict[str, Any]]:
    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "position": int(row["position"]),
                "date": parse_datetime(row.get("date")),
            }
        )
    return parsed


def parse_intervals(rows: list[Json]) -> list[dict[str, Any]]:
    from pitwall.util import as_metric_text

    parsed = []
    for row in rows:
        parsed.append(
            {
                "session_key": int(row["session_key"]),
                "meeting_key": int(row["meeting_key"]),
                "driver_number": int(row["driver_number"]),
                "date": parse_datetime(row.get("date")),
                "gap_to_leader": as_metric_text(row.get("gap_to_leader")),
                "interval": as_metric_text(row.get("interval")),
            }
        )
    return parsed
