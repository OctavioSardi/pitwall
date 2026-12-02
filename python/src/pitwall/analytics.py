"""Pure projections from warehouse rows to serving documents and lap summaries."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from typing import Any


def _iso(value: datetime | date | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat().replace("+00:00", "Z")
    return value.isoformat()


def _round(value: float | None, digits: int = 3) -> float | None:
    if value is None:
        return None
    return round(float(value), digits)


def summarize_laps(laps: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
    grouped: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for lap in laps:
        grouped[int(lap["driver_number"])].append(lap)
    summaries: dict[int, dict[str, Any]] = {}
    for driver, rows in grouped.items():
        best: float | None = None
        best_lap_number: int | None = None
        clean: list[float] = []
        for row in rows:
            if row.get("is_pit_out_lap"):
                continue
            duration = row.get("lap_duration")
            if duration is None:
                continue
            duration = float(duration)
            clean.append(duration)
            if best is None or duration < best:
                best = duration
                best_lap_number = int(row["lap_number"])
        summaries[driver] = {
            "laps": len(rows),
            "clean_laps": len(clean),
            "best_lap": best,
            "best_lap_number": best_lap_number,
            "avg_clean_lap": (sum(clean) / len(clean)) if clean else None,
        }
    return summaries


def _latest(rows: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
    latest: dict[int, dict[str, Any]] = {}
    for row in rows:
        driver = int(row["driver_number"])
        previous = latest.get(driver)
        if previous is None or row["date"] > previous["date"]:
            latest[driver] = row
    return latest


def current_compounds(stints: list[dict[str, Any]]) -> dict[int, str]:
    chosen: dict[int, dict[str, Any]] = {}
    for stint in stints:
        driver = int(stint["driver_number"])
        previous = chosen.get(driver)
        if previous is None or int(stint["stint_number"]) > int(previous["stint_number"]):
            chosen[driver] = stint
    return {driver: row["compound"] for driver, row in chosen.items()}


def compounds_by_driver(stints: list[dict[str, Any]]) -> dict[int, list[str]]:
    ordered = sorted(stints, key=lambda row: (int(row["driver_number"]), int(row["stint_number"])))
    grouped: dict[int, list[str]] = defaultdict(list)
    for stint in ordered:
        grouped[int(stint["driver_number"])].append(stint["compound"])
    return grouped


def pit_counts(pits: list[dict[str, Any]]) -> dict[int, int]:
    counts: dict[int, int] = defaultdict(int)
    for pit in pits:
        counts[int(pit["driver_number"])] += 1
    return counts


def timing_rows(
    positions: list[dict[str, Any]],
    drivers: list[dict[str, Any]],
    intervals: list[dict[str, Any]],
    stints: list[dict[str, Any]],
    pits: list[dict[str, Any]],
    laps: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_number = {int(driver["driver_number"]): driver for driver in drivers}
    latest_pos = _latest(positions)
    latest_gap = _latest(intervals)
    compounds = current_compounds(stints)
    stops = pit_counts(pits)
    lap_stats = summarize_laps(laps)
    rows = []
    for driver_number, position in latest_pos.items():
        driver = by_number.get(driver_number, {})
        gap = latest_gap.get(driver_number, {})
        stats = lap_stats.get(driver_number, {})
        stint = _current_stint(stints, driver_number)
        stint_laps = None
        if stint is not None:
            stint_laps = int(stint["lap_end"]) - int(stint["lap_start"]) + 1
        rows.append(
            {
                "position": int(position["position"]),
                "driverNumber": driver_number,
                "acronym": driver.get("name_acronym") or "",
                "fullName": _display_name(driver),
                "teamName": driver.get("team_name") or "",
                "teamColour": driver.get("team_colour") or "",
                "gapToLeader": gap.get("gap_to_leader"),
                "interval": gap.get("interval"),
                "compound": compounds.get(driver_number),
                "pitStops": stops.get(driver_number, 0),
                "bestLap": _round(stats.get("best_lap")),
                "lastLap": _last_lap(laps, driver_number),
                "stintLap": stint_laps,
                "asOf": position["date"],
            }
        )
    rows.sort(key=lambda row: (row["position"], row["driverNumber"]))
    return rows


def _current_stint(stints: list[dict[str, Any]], driver: int) -> dict[str, Any] | None:
    chosen = None
    for stint in stints:
        if int(stint["driver_number"]) != driver:
            continue
        if chosen is None or int(stint["stint_number"]) > int(chosen["stint_number"]):
            chosen = stint
    return chosen


def _last_lap(laps: list[dict[str, Any]], driver: int) -> float | None:
    chosen = None
    for lap in laps:
        if int(lap["driver_number"]) != driver or lap.get("lap_duration") is None:
            continue
        if chosen is None or int(lap["lap_number"]) > int(chosen["lap_number"]):
            chosen = lap
    if chosen is None:
        return None
    return _round(float(chosen["lap_duration"]))


def _display_name(driver: dict[str, Any]) -> str:
    full = driver.get("full_name") or ""
    if not full:
        return ""
    parts = full.split()
    if len(parts) == 1:
        return parts[0].title()
    first = " ".join(parts[:-1]).title()
    last = parts[-1].title()
    return f"{first} {last}"


def lap_analysis(
    drivers: list[dict[str, Any]],
    laps: list[dict[str, Any]],
    pits: list[dict[str, Any]],
    stints: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_number = {int(driver["driver_number"]): driver for driver in drivers}
    stats = summarize_laps(laps)
    stops = pit_counts(pits)
    compounds = compounds_by_driver(stints)
    rows = []
    for driver_number, summary in stats.items():
        driver = by_number.get(driver_number, {})
        rows.append(
            {
                "driverNumber": driver_number,
                "acronym": driver.get("name_acronym") or "",
                "fullName": _display_name(driver),
                "teamName": driver.get("team_name") or "",
                "laps": summary["laps"],
                "cleanLaps": summary["clean_laps"],
                "bestLap": _round(summary["best_lap"]),
                "bestLapNumber": summary["best_lap_number"],
                "avgCleanLap": _round(summary["avg_clean_lap"]),
                "pitStops": stops.get(driver_number, 0),
                "compounds": compounds.get(driver_number, []),
            }
        )
    rows.sort(key=lambda row: (row["bestLap"] is None, row["bestLap"] or 0, row["driverNumber"]))
    return rows


def build_catalog(tables: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    standings: dict[str, Any] = {}
    for row in tables["driver_standings"]:
        season = str(row["season"])
        bucket = standings.setdefault(
            season,
            {"season": row["season"], "round": row["round"], "dataset": "fixture", "standings": []},
        )
        bucket["standings"].append(
            {
                "position": row["position"],
                "points": row["points"],
                "wins": row["wins"],
                "driverId": row["driver_id"],
                "code": row["driver_code"],
                "givenName": row["given_name"],
                "familyName": row["family_name"],
                "constructorId": row["constructor_id"],
                "constructorName": row["constructor_name"],
            }
        )
    for bucket in standings.values():
        bucket["standings"].sort(key=lambda item: item["position"] or 999)

    constructors: dict[str, Any] = {}
    for row in tables["constructor_standings"]:
        season = str(row["season"])
        bucket = constructors.setdefault(
            season,
            {
                "season": row["season"],
                "round": row["round"],
                "dataset": "fixture",
                "standings": [],
            },
        )
        bucket["standings"].append(
            {
                "position": row["position"],
                "points": row["points"],
                "wins": row["wins"],
                "constructorId": row["constructor_id"],
                "constructorName": row["constructor_name"],
                "nationality": row["nationality"],
            }
        )

    races: dict[str, Any] = {}
    for row in tables["races"]:
        season = str(row["season"])
        bucket = races.setdefault(season, {"season": row["season"], "races": []})
        bucket["races"].append(
            {
                "season": row["season"],
                "round": row["round"],
                "name": row["race_name"],
                "circuitId": row["circuit_id"],
                "circuitName": row["circuit_name"],
                "locality": row["locality"],
                "country": row["country"],
                "date": _iso(row["date"]),
                "time": row["race_time"],
            }
        )
    for bucket in races.values():
        bucket["races"].sort(key=lambda item: item["round"])

    results: dict[str, Any] = {}
    race_index = {(row["season"], row["round"]): row for row in tables["races"]}
    grouped_results: dict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)
    for row in tables["race_results"]:
        grouped_results[(row["season"], row["round"])].append(row)
    for (season, round_number), rows in grouped_results.items():
        race = race_index.get((season, round_number), {})
        results[f"{season}-{round_number}"] = {
            "season": season,
            "round": round_number,
            "raceName": race.get("race_name") or "",
            "date": _iso(race.get("date")),
            "results": [
                {
                    "position": row["position"],
                    "positionText": row["position_text"],
                    "points": row["points"],
                    "driverId": row["driver_id"],
                    "code": row["driver_code"],
                    "driverNumber": row["driver_number"],
                    "givenName": row["given_name"],
                    "familyName": row["family_name"],
                    "constructorId": row["constructor_id"],
                    "constructorName": row["constructor_name"],
                    "grid": row["grid"],
                    "laps": row["laps"],
                    "status": row["status"],
                    "timeMillis": row["time_millis"],
                }
                for row in sorted(rows, key=lambda item: item["position"] or 999)
            ],
        }

    sessions: dict[str, Any] = {}
    for session in tables["openf1_sessions"]:
        key = int(session["session_key"])
        drivers = [row for row in tables["openf1_drivers"] if int(row["session_key"]) == key]
        laps = [row for row in tables["openf1_laps"] if int(row["session_key"]) == key]
        stints = [row for row in tables["openf1_stints"] if int(row["session_key"]) == key]
        pits = [row for row in tables["openf1_pits"] if int(row["session_key"]) == key]
        positions = [row for row in tables["openf1_positions"] if int(row["session_key"]) == key]
        intervals = [row for row in tables["openf1_intervals"] if int(row["session_key"]) == key]
        board = timing_rows(positions, drivers, intervals, stints, pits, laps)
        as_of = max((row["asOf"] for row in board), default=None)
        public_rows = [{key: value for key, value in row.items() if key != "asOf"} for row in board]
        sessions[str(key)] = {
            "session": {
                "sessionKey": key,
                "meetingKey": session["meeting_key"],
                "year": session["year"],
                "name": session["session_name"],
                "type": session["session_type"],
                "location": session["location"],
                "country": session["country_name"],
                "circuit": session["circuit_short_name"],
                "dateStart": _iso(session["date_start"]),
                "dateEnd": _iso(session["date_end"]),
            },
            "timing": {
                "sessionKey": key,
                "sessionName": session["session_name"],
                "year": session["year"],
                "location": session["location"],
                "circuit": session["circuit_short_name"],
                "source": "historical",
                "mode": "HISTORICAL",
                "dataset": "fixture",
                "asOf": _iso(as_of),
                "rows": public_rows,
            },
            "laps": {
                "sessionKey": key,
                "drivers": lap_analysis(drivers, laps, pits, stints),
            },
            "stints": {
                "sessionKey": key,
                "stints": [
                    {
                        "driverNumber": stint["driver_number"],
                        "stintNumber": stint["stint_number"],
                        "compound": stint["compound"],
                        "lapStart": stint["lap_start"],
                        "lapEnd": stint["lap_end"],
                        "tyreAgeAtStart": stint["tyre_age_at_start"],
                    }
                    for stint in sorted(
                        stints,
                        key=lambda item: (int(item["driver_number"]), int(item["stint_number"])),
                    )
                ],
            },
            "pits": {
                "sessionKey": key,
                "stops": [
                    {
                        "driverNumber": pit["driver_number"],
                        "acronym": next(
                            (
                                driver["name_acronym"]
                                for driver in drivers
                                if int(driver["driver_number"]) == int(pit["driver_number"])
                            ),
                            "",
                        ),
                        "lapNumber": pit["lap_number"],
                        "laneDuration": pit["lane_duration"],
                        "stopDuration": pit["stop_duration"],
                        "date": _iso(pit["date"]),
                    }
                    for pit in sorted(pits, key=lambda item: item["date"] or "")
                ],
            },
        }
    return {
        "standings": standings,
        "constructors": constructors,
        "races": races,
        "results": results,
        "sessions": sessions,
    }
