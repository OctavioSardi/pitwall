"""Map live bus messages onto ClickHouse tables and run the committed consumer."""

from __future__ import annotations

from typing import Any

from pitwall.config import Settings
from pitwall.db import clickhouse as ch
from pitwall.live.bus import KafkaBus
from pitwall.live.state import apply_timing_message, empty_timing_state, timing_rows
from pitwall.live.topics import kafka_topics
from pitwall.util import parse_datetime


def project_batch(
    messages: list[dict[str, Any]],
    state: dict[tuple[int, int, int], dict[str, Any]] | None = None,
    positions: dict[tuple[int, int], dict[str, Any]] | None = None,
    clocks: dict[int, dict[str, Any]] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """Split one consumer batch into idempotent table rows.

    Position and interval history go to `live_messages` and the OpenF1 tables.
    The merged per-car row goes to `live_timing_state` so a position update
    cannot blank the last gap. Pass the same `state` across batches. A fresh
    dict each batch would publish a position-only row and wipe the last gap.
    """
    if state is None:
        state = empty_timing_state()
    if positions is None:
        positions = {}
    if clocks is None:
        clocks = {}
    moved: list[dict[str, Any]] = []
    clock_rows: list[dict[str, Any]] = []
    tables: dict[str, list[dict[str, Any]]] = {
        "live_messages": [],
        "openf1_positions": [],
        "openf1_intervals": [],
        "openf1_laps": [],
        "openf1_stints": [],
        "openf1_pits": [],
        "live_race_control": [],
        "live_weather": [],
        "live_feed": [],
        "live_timing_state": [],
        "openf1_drivers": [],
        "openf1_sessions": [],
        "car_telemetry": [],
        "live_car_position": [],
        "live_session_clock": [],
    }
    feeds: dict[int, dict[str, Any]] = {}
    for message in messages:
        topic = message.get("topic") or ""
        _note_feed(feeds, message)
        if topic in {"v1/position", "v1/intervals"}:
            tables["live_messages"].append(message)
            _project_timing_history(tables, message)
            apply_timing_message(state, message)
        elif topic == "v1/laps":
            tables["openf1_laps"].append(_lap_row(message))
        elif topic == "v1/stints":
            tables["openf1_stints"].append(_stint_row(message))
        elif topic == "v1/pit":
            tables["openf1_pits"].append(_pit_row(message))
        elif topic == "v1/race_control":
            tables["live_race_control"].append(_race_control_row(message))
        elif topic == "v1/weather":
            tables["live_weather"].append(_weather_row(message))
        elif topic == "v1/drivers":
            tables["openf1_drivers"].append(_driver_row(message))
        elif topic == "v1/session":
            tables["openf1_sessions"].append(_session_row(message))
        elif topic == "v1/telemetry":
            tables["car_telemetry"].append(_telemetry_row(message))
            located = _note_position(positions, message)
            if located is not None:
                moved.append(located)
        elif topic == "v1/feed":
            _note_feed(feeds, message)
        elif topic == "v1/clock":
            noted = _note_clock(clocks, message)
            if noted is not None:
                clock_rows.append(noted)
    tables["live_messages"] = _envelope_rows(tables["live_messages"])
    tables["live_timing_state"] = timing_rows(state)
    tables["live_feed"] = list(feeds.values())
    tables["live_car_position"] = moved
    tables["live_session_clock"] = clock_rows
    return tables


def write_batch(
    settings: Settings,
    messages: list[dict[str, Any]],
    state: dict[tuple[int, int, int], dict[str, Any]] | None = None,
    positions: dict[tuple[int, int], dict[str, Any]] | None = None,
    clocks: dict[int, dict[str, Any]] | None = None,
) -> int:
    client = ch.connect(settings)
    tables = project_batch(messages, state=state, positions=positions, clocks=clocks)
    written = 0
    for name, rows in tables.items():
        written += ch.insert_rows(client, name, rows)
    return written


def hydrate_timing_state(client: Any) -> dict[tuple[int, int, int], dict[str, Any]]:
    """Reload the merged tower so a restart does not blank gaps on the next batch."""
    result = client.query(
        """
        SELECT session_key, generation, driver_number, position,
               gap_to_leader, interval, date
        FROM live_timing_state FINAL
        """
    )
    state = empty_timing_state()
    for session_key, generation, driver_number, position, gap, interval, stamp in result.result_rows:
        if stamp is None:
            continue
        key = (int(session_key), int(generation), int(driver_number))
        state[key] = {
            "session_key": int(session_key),
            "generation": int(generation),
            "driver_number": int(driver_number),
            "position": int(position) if position is not None else None,
            "gap_to_leader": gap,
            "interval": interval,
            "position_date": stamp,
            "interval_date": stamp,
            "date": stamp,
        }
    return state


def consume(settings: Settings, *, until_idle: float | None = None) -> int:
    """Long-running consumer. Commits the group offset after each successful insert."""
    client = ch.connect(settings)
    ch.init_schema(client)
    state = hydrate_timing_state(client)
    positions = hydrate_car_positions(client)
    clocks = hydrate_session_clocks(client)
    total = 0

    def handler(batch: list[dict[str, Any]]) -> None:
        nonlocal total
        total += write_batch(settings, batch, state=state, positions=positions, clocks=clocks)

    KafkaBus(settings.redpanda_brokers).consume_committed(
        kafka_topics(),
        handler,
        group_id=settings.live_consumer_group,
        until_idle=until_idle,
    )
    return total


def _envelope_rows(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for message in messages:
        stamp = parse_datetime(message.get("date"))
        if stamp is None or not message.get("message_id"):
            continue
        rows.append(
            {
                "message_id": message["message_id"],
                "topic": message["topic"],
                "session_key": int(message["session_key"]),
                "meeting_key": int(message.get("meeting_key") or 0),
                "driver_number": int(message.get("driver_number") or 0),
                "position": message.get("position"),
                "gap_to_leader": message.get("gap_to_leader"),
                "interval": message.get("interval"),
                "date": stamp,
            }
        )
    return rows


def _note_feed(feeds: dict[int, dict[str, Any]], message: dict[str, Any]) -> None:
    if message.get("session_key") is None or message.get("mode") is None:
        return
    session_key = int(message["session_key"])
    updated = parse_datetime(message.get("date"))
    feeds[session_key] = {
        "session_key": session_key,
        "mode": str(message.get("mode") or "replay"),
        "generation": int(message.get("generation") or 0),
        "updated_at": updated,
    }


def _project_timing_history(tables: dict[str, list[dict[str, Any]]], message: dict[str, Any]) -> None:
    stamp = parse_datetime(message.get("date"))
    if stamp is None:
        return
    base = {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "driver_number": int(message.get("driver_number") or 0),
        "date": stamp,
    }
    if message["topic"] == "v1/position" and message.get("position") is not None:
        tables["openf1_positions"].append({**base, "position": int(message["position"])})
    if message["topic"] == "v1/intervals":
        tables["openf1_intervals"].append(
            {
                **base,
                "gap_to_leader": message.get("gap_to_leader"),
                "interval": message.get("interval"),
            }
        )


def _lap_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "driver_number": int(message["driver_number"]),
        "lap_number": int(message["lap_number"]),
        "date_start": parse_datetime(message.get("date_start") or message.get("date")),
        "lap_duration": message.get("lap_duration"),
        "duration_sector_1": message.get("duration_sector_1"),
        "duration_sector_2": message.get("duration_sector_2"),
        "duration_sector_3": message.get("duration_sector_3"),
        "i1_speed": message.get("i1_speed"),
        "i2_speed": message.get("i2_speed"),
        "st_speed": message.get("st_speed"),
        "is_pit_out_lap": bool(message.get("is_pit_out_lap") or False),
    }


def _stint_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "driver_number": int(message["driver_number"]),
        "stint_number": int(message["stint_number"]),
        "compound": message.get("compound") or "",
        "lap_start": int(message["lap_start"]),
        "lap_end": int(message["lap_end"]),
        "tyre_age_at_start": int(message.get("tyre_age_at_start") or 0),
    }


def _pit_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "driver_number": int(message["driver_number"]),
        "lap_number": int(message["lap_number"]),
        "date": parse_datetime(message.get("date")),
        "lane_duration": message.get("lane_duration"),
        "pit_duration": message.get("pit_duration"),
        "stop_duration": message.get("stop_duration"),
    }


def _race_control_row(message: dict[str, Any]) -> dict[str, Any]:
    driver = message.get("driver_number")
    return {
        "message_id": message["message_id"],
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "date": parse_datetime(message.get("date")),
        "driver_number": int(driver) if driver is not None else None,
        "lap_number": message.get("lap_number"),
        "category": message.get("category") or "",
        "flag": message.get("flag"),
        "scope": message.get("scope"),
        "sector": message.get("sector"),
        "message": message.get("message") or "",
    }


def _driver_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "driver_number": int(message["driver_number"]),
        "broadcast_name": message.get("broadcast_name") or "",
        "full_name": message.get("full_name") or "",
        "first_name": message.get("first_name") or "",
        "last_name": message.get("last_name") or "",
        "name_acronym": message.get("name_acronym") or "",
        "team_name": message.get("team_name") or "",
        "team_colour": message.get("team_colour") or "",
    }


def _session_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "year": int(message.get("year") or 0),
        "location": message.get("location") or "",
        "country_name": message.get("country_name") or "",
        "country_code": message.get("country_code") or "",
        "circuit_short_name": message.get("circuit_short_name") or "",
        "session_name": message.get("session_name") or "",
        "session_type": message.get("session_type") or "",
        "date_start": parse_datetime(message.get("date_start") or message.get("date")),
        "date_end": parse_datetime(message.get("date_end")),
        "gmt_offset": message.get("gmt_offset") or "",
        "is_cancelled": bool(message.get("is_cancelled") or False),
    }


def hydrate_car_positions(client: Any) -> dict[tuple[int, int], dict[str, Any]]:
    """Latest X/Y/Z per car, so an older Position.z sample cannot rewind the map after a restart."""
    result = client.query(
        """
        SELECT session_key, driver_number, x, y, z, date
        FROM live_car_position FINAL
        """
    )
    positions: dict[tuple[int, int], dict[str, Any]] = {}
    for session_key, driver_number, x, y, z, stamp in result.result_rows:
        if stamp is None or x is None or y is None:
            continue
        key = (int(session_key), int(driver_number))
        positions[key] = {
            "session_key": key[0],
            "driver_number": key[1],
            "date": stamp,
            "x": float(x),
            "y": float(y),
            "z": float(z) if z is not None else None,
        }
    return positions


def hydrate_session_clocks(client: Any) -> dict[int, dict[str, Any]]:
    result = client.query(
        """
        SELECT session_key, clock_utc, extrapolating, session_status, remaining, updated_at
        FROM live_session_clock FINAL
        """
    )
    clocks: dict[int, dict[str, Any]] = {}
    for session_key, clock_utc, extrapolating, session_status, remaining, updated_at in result.result_rows:
        clocks[int(session_key)] = {
            "session_key": int(session_key),
            "clock_utc": clock_utc,
            "extrapolating": bool(extrapolating),
            "session_status": session_status or "",
            "remaining": remaining or "",
            "updated_at": updated_at,
        }
    return clocks


def _note_clock(clocks: dict[int, dict[str, Any]], message: dict[str, Any]) -> dict[str, Any] | None:
    """Merge ExtrapolatedClock and SessionStatus. A status line must not wipe the last utc."""
    if message.get("session_key") is None:
        return None
    key = int(message["session_key"])
    current = clocks.get(key)
    if current is None:
        current = {
            "session_key": key,
            "clock_utc": None,
            "extrapolating": False,
            "session_status": "",
            "remaining": "",
            "updated_at": None,
        }
    changed = False
    if message.get("clock_utc"):
        current["clock_utc"] = message["clock_utc"]
        changed = True
    if message.get("extrapolating") is not None:
        current["extrapolating"] = bool(message["extrapolating"])
        changed = True
    if message.get("session_status"):
        current["session_status"] = str(message["session_status"])
        changed = True
    if message.get("remaining"):
        current["remaining"] = str(message["remaining"])
        changed = True
    if not changed:
        return None
    stamp = parse_datetime(message.get("clock_utc") or message.get("date"))
    current["updated_at"] = stamp
    clocks[key] = current
    if stamp is None:
        return None
    return current


def _note_position(
    positions: dict[tuple[int, int], dict[str, Any]], message: dict[str, Any]
) -> dict[str, Any] | None:
    """Keep the newest Position.z sample. A car-data row has no coordinates and must not clear the dot."""
    if message.get("x") is None or message.get("y") is None:
        return None
    stamp = parse_datetime(message.get("date"))
    if stamp is None or message.get("session_key") is None or message.get("driver_number") is None:
        return None
    key = (int(message["session_key"]), int(message["driver_number"]))
    current = positions.get(key)
    if current is not None and current["date"] >= stamp:
        return None
    z = message.get("z")
    row = {
        "session_key": key[0],
        "driver_number": key[1],
        "date": stamp,
        "x": float(message["x"]),
        "y": float(message["y"]),
        "z": float(z) if z is not None else None,
    }
    positions[key] = row
    return row


def _telemetry_row(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(message["session_key"]),
        "driver_number": int(message["driver_number"]),
        "date": parse_datetime(message.get("date")),
        "distance": message.get("distance"),
        "speed": message.get("speed"),
        "throttle": message.get("throttle"),
        "brake": message.get("brake"),
        "n_gear": message.get("n_gear"),
        "rpm": message.get("rpm"),
        "drs": message.get("drs"),
        "x": message.get("x"),
        "y": message.get("y"),
        "z": message.get("z"),
    }


def _weather_row(message: dict[str, Any]) -> dict[str, Any]:
    rainfall = message.get("rainfall")
    return {
        "message_id": message["message_id"],
        "session_key": int(message["session_key"]),
        "meeting_key": int(message.get("meeting_key") or 0),
        "date": parse_datetime(message.get("date")),
        "air_temperature": message.get("air_temperature"),
        "track_temperature": message.get("track_temperature"),
        "humidity": message.get("humidity"),
        "pressure": message.get("pressure"),
        "rainfall": int(rainfall) if rainfall is not None else None,
        "wind_direction": message.get("wind_direction"),
        "wind_speed": message.get("wind_speed"),
    }
