"""Jolpica-F1 (Ergast-compatible) client and pure parsers.

Historical coverage goes back to 1950. Parsers accept the public JSON
document and return warehouse rows. They do not talk to the network, so the
same functions run on a live response and on a frozen capture.
"""

from __future__ import annotations

from typing import Any

import httpx

from pitwall.rate_limit import RateLimiter
from pitwall.util import as_float, as_int, as_points, parse_date

Json = dict[str, Any]


class JolpicaClient:
    def __init__(
        self,
        base_url: str,
        limiter: RateLimiter,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 30,
    ) -> None:
        root = base_url.rstrip("/") + "/"
        self._client = httpx.Client(base_url=root, timeout=timeout, transport=transport)
        self._limiter = limiter

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> JolpicaClient:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def get_json(self, path: str, params: dict[str, Any] | None = None) -> Json:
        self._limiter.acquire()
        response = self._client.get(path.lstrip("/"), params=params)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError(f"Expected a JSON object from {path}")
        return payload

    def paginate(self, path: str, page_size: int = 100) -> list[Json]:
        pages: list[Json] = []
        offset = 0
        total = None
        while total is None or offset < total:
            payload = self.get_json(path, {"limit": page_size, "offset": offset})
            pages.append(payload)
            meta = payload["MRData"]
            total = int(meta["total"])
            offset += int(meta["limit"])
            if int(meta["limit"]) == 0:
                break
        return pages

    def seasons(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for page in self.paginate("seasons.json"):
            rows.extend(parse_seasons(page))
        return rows

    def races(self, season: int) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for page in self.paginate(f"{season}.json"):
            rows.extend(parse_races(page))
        return rows

    def results(self, season: int, round_number: int | None = None) -> list[dict[str, Any]]:
        path = f"{season}/{round_number}/results.json" if round_number else f"{season}/results.json"
        rows: list[dict[str, Any]] = []
        for page in self.paginate(path):
            rows.extend(parse_results(page))
        return rows

    def driver_standings(self, season: int) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for page in self.paginate(f"{season}/driverstandings.json"):
            rows.extend(parse_driver_standings(page))
        return rows

    def constructor_standings(self, season: int) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for page in self.paginate(f"{season}/constructorstandings.json"):
            rows.extend(parse_constructor_standings(page))
        return rows


def parse_seasons(payload: Json) -> list[dict[str, Any]]:
    seasons = payload["MRData"]["SeasonTable"]["Seasons"]
    return [{"season": int(item["season"]), "url": item.get("url") or ""} for item in seasons]


def parse_races(payload: Json) -> list[dict[str, Any]]:
    rows = []
    for race in payload["MRData"]["RaceTable"].get("Races", []):
        circuit = race.get("Circuit") or {}
        location = circuit.get("Location") or {}
        rows.append(
            {
                "season": int(race["season"]),
                "round": int(race["round"]),
                "race_name": race.get("raceName") or "",
                "circuit_id": circuit.get("circuitId") or "",
                "circuit_name": circuit.get("circuitName") or "",
                "locality": location.get("locality") or "",
                "country": location.get("country") or "",
                "latitude": as_float(location.get("lat")),
                "longitude": as_float(location.get("long")),
                "date": parse_date(race.get("date")),
                "race_time": race.get("time"),
                "url": race.get("url") or "",
            }
        )
    return rows


def parse_results(payload: Json) -> list[dict[str, Any]]:
    rows = []
    for race in payload["MRData"]["RaceTable"].get("Races", []):
        for result in race.get("Results") or []:
            driver = result.get("Driver") or {}
            constructor = result.get("Constructor") or {}
            timing = result.get("Time") or {}
            fastest = result.get("FastestLap") or {}
            rows.append(
                {
                    "season": int(race["season"]),
                    "round": int(race["round"]),
                    "position": as_int(result.get("position")),
                    "position_text": result.get("positionText") or "",
                    "points": as_points(result.get("points") or 0),
                    "driver_id": driver.get("driverId") or "",
                    "driver_code": driver.get("code"),
                    "driver_number": as_int(result.get("number")),
                    "given_name": driver.get("givenName") or "",
                    "family_name": driver.get("familyName") or "",
                    "constructor_id": constructor.get("constructorId") or "",
                    "constructor_name": constructor.get("name") or "",
                    "grid": as_int(result.get("grid")),
                    "laps": as_int(result.get("laps")) or 0,
                    "status": result.get("status") or "",
                    "time_millis": as_int(timing.get("millis")),
                    "time_text": timing.get("time"),
                    "fastest_lap_rank": as_int(fastest.get("rank")),
                    "fastest_lap_number": as_int(fastest.get("lap")),
                    "fastest_lap_time": (fastest.get("Time") or {}).get("time"),
                }
            )
    return rows


def _primary_constructor(constructors: list[Json]) -> Json:
    if not constructors:
        return {}
    return constructors[-1]


def parse_driver_standings(payload: Json) -> list[dict[str, Any]]:
    table = payload["MRData"]["StandingsTable"]
    season = int(table["season"])
    rows = []
    for standing_list in table.get("StandingsLists") or []:
        round_number = int(standing_list.get("round") or table.get("round") or 0)
        for row in standing_list.get("DriverStandings") or []:
            driver = row.get("Driver") or {}
            constructor = _primary_constructor(row.get("Constructors") or [])
            rows.append(
                {
                    "season": season,
                    "round": round_number,
                    "position": as_int(row.get("position")),
                    "position_text": row.get("positionText") or "",
                    "points": as_points(row.get("points") or 0),
                    "wins": as_int(row.get("wins")) or 0,
                    "driver_id": driver.get("driverId") or "",
                    "driver_code": driver.get("code"),
                    "given_name": driver.get("givenName") or "",
                    "family_name": driver.get("familyName") or "",
                    "constructor_id": constructor.get("constructorId") or "",
                    "constructor_name": constructor.get("name") or "",
                }
            )
    return rows


def parse_constructor_standings(payload: Json) -> list[dict[str, Any]]:
    table = payload["MRData"]["StandingsTable"]
    season = int(table["season"])
    rows = []
    for standing_list in table.get("StandingsLists") or []:
        round_number = int(standing_list.get("round") or table.get("round") or 0)
        for row in standing_list.get("ConstructorStandings") or []:
            constructor = row.get("Constructor") or {}
            rows.append(
                {
                    "season": season,
                    "round": round_number,
                    "position": as_int(row.get("position")),
                    "position_text": row.get("positionText") or "",
                    "points": as_points(row.get("points") or 0),
                    "wins": as_int(row.get("wins")) or 0,
                    "constructor_id": constructor.get("constructorId") or "",
                    "constructor_name": constructor.get("name") or "",
                    "nationality": constructor.get("nationality") or "",
                }
            )
    return rows
