"""Batch load, seed, and live replay orchestration."""

from __future__ import annotations

import json
from typing import Any

from pitwall.config import Settings
from pitwall.corpus import load_tables
from pitwall.db import clickhouse as ch
from pitwall.db.postgres import RunLog
from pitwall.ingest.jolpica import JolpicaClient
from pitwall.ingest.openf1 import (
    OpenF1Client,
    parse_drivers,
    parse_laps,
    parse_pits,
    parse_positions,
    parse_sessions,
    parse_stints,
)
from pitwall.live.bus import KafkaBus
from pitwall.live.messages import read_replay
from pitwall.paths import find_repo_root, replay_path
from pitwall.rate_limit import RateLimiter
from pitwall.util import parse_datetime

BATCH_TABLES = (
    "seasons",
    "races",
    "race_results",
    "driver_standings",
    "constructor_standings",
    "openf1_sessions",
    "openf1_drivers",
    "openf1_laps",
    "openf1_stints",
    "openf1_pits",
    "openf1_positions",
    "openf1_intervals",
)


def init_databases(settings: Settings, *, kafka_engine: bool = False) -> None:
    client = ch.connect(settings)
    ch.init_schema(
        client,
        kafka_engine=kafka_engine,
        broker=_kafka_broker_for_clickhouse(settings),
        topic=settings.live_topic,
    )
    from pitwall.db.postgres import init_schema

    with _postgres(settings) as connection:
        init_schema(connection)


def _postgres(settings: Settings):
    from pitwall.db.postgres import connect

    return connect(settings.postgres_dsn)


def _kafka_broker_for_clickhouse(settings: Settings) -> str:
    # ClickHouse runs inside compose and must use the docker DNS name.
    # Hosts running the CLI on the host use localhost:19092, which ClickHouse
    # inside Docker cannot dial. PITWALL_KAFKA_BROKER_INTERNAL overrides it.
    import os

    return os.environ.get("PITWALL_KAFKA_BROKER_INTERNAL", "redpanda:9092")


def _load(settings: Settings, tables: dict[str, list[dict[str, Any]]], pipeline: str) -> int:
    client = ch.connect(settings)
    log = RunLog(settings.postgres_dsn)
    run_id = log.start(pipeline, {"tables": sorted(tables)})
    written = 0
    try:
        for name in BATCH_TABLES:
            rows = tables.get(name) or []
            written += ch.insert_rows(client, name, rows)
        _catalog(log, tables)
    except Exception as exc:
        log.finish(run_id, written, error=str(exc))
        raise
    log.finish(run_id, written)
    return written


def _race_start(race: dict[str, Any]):
    if not race.get("date"):
        return None
    clock = (race.get("race_time") or "00:00:00Z").replace("Z", "")
    return parse_datetime(f"{race['date'].isoformat()}T{clock}+00:00")


def _catalog(log: RunLog, tables: dict[str, list[dict[str, Any]]]) -> None:
    for race in tables.get("races") or []:
        log.upsert_session(
            source="jolpica",
            session_key=f"{race['season']}:{race['round']}",
            season=race["season"],
            round_number=race["round"],
            name=race["race_name"],
            session_type="Race",
            start_time=_race_start(race),
            metadata={"circuit_id": race["circuit_id"], "country": race["country"]},
        )
    for session in tables.get("openf1_sessions") or []:
        log.upsert_session(
            source="openf1",
            session_key=str(session["session_key"]),
            season=session["year"],
            round_number=None,
            name=f"{session['location']} {session['session_name']}",
            session_type=session["session_type"],
            start_time=session["date_start"],
            metadata={
                "meeting_key": session["meeting_key"],
                "circuit": session["circuit_short_name"],
            },
        )


def seed(settings: Settings) -> int:
    return _load(settings, load_tables(find_repo_root()), "seed_fixtures")


def ingest_jolpica(settings: Settings, season: int, source: str) -> int:
    if source == "fixture":
        tables = load_tables(find_repo_root())
        keep = {
            "seasons": tables["seasons"],
            "races": [row for row in tables["races"] if row["season"] == season] or tables["races"],
            "race_results": [row for row in tables["race_results"] if row["season"] == season],
            "driver_standings": [row for row in tables["driver_standings"] if row["season"] == season],
            "constructor_standings": [
                row for row in tables["constructor_standings"] if row["season"] == season
            ],
        }
        if not keep["races"]:
            keep["races"] = tables["races"]
        return _load(settings, keep, "ingest_jolpica_fixture")

    limiter = RateLimiter(settings.jolpica_max_per_second, settings.jolpica_max_per_minute)
    with JolpicaClient(settings.jolpica_base_url, limiter) as client:
        tables = {
            "seasons": client.seasons(),
            "races": client.races(season),
            "race_results": client.results(season),
            "driver_standings": client.driver_standings(season),
            "constructor_standings": client.constructor_standings(season),
        }
    return _load(settings, tables, "ingest_jolpica")


def ingest_openf1(settings: Settings, session_key: int, source: str) -> int:
    if source == "fixture":
        tables = load_tables(find_repo_root())
        selected = {
            name: [row for row in rows if int(row.get("session_key", session_key)) == session_key]
            for name, rows in tables.items()
            if name.startswith("openf1_")
        }
        return _load(settings, selected, "ingest_openf1_fixture")

    limiter = RateLimiter(settings.openf1_max_per_second, settings.openf1_max_per_minute)
    with OpenF1Client(settings.openf1_base_url, limiter, token=settings.openf1_token) as client:
        bundle = client.session_bundle(session_key)
    tables = {
        "openf1_sessions": parse_sessions(bundle["sessions"]),
        "openf1_drivers": parse_drivers(bundle["drivers"]),
        "openf1_laps": parse_laps(bundle["laps"]),
        "openf1_stints": parse_stints(bundle["stints"]),
        "openf1_pits": parse_pits(bundle["pits"]),
        "openf1_positions": parse_positions(bundle["positions"]),
    }
    return _load(settings, tables, "ingest_openf1")


def live_rows(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for message in messages:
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
                "date": parse_datetime(message["date"]),
            }
        )
    return rows


def replay(settings: Settings, *, direct: bool = False, pace_seconds: float = 0) -> int:
    messages = read_replay(replay_path(find_repo_root()))
    if direct:
        client = ch.connect(settings)
        return ch.insert_rows(client, "live_messages", live_rows(messages))

    import time

    bus = KafkaBus(settings.redpanda_brokers)
    if pace_seconds > 0:
        for message in messages:
            bus.publish(settings.live_topic, [message])
            time.sleep(pace_seconds)
    else:
        bus.publish(settings.live_topic, messages)
    consumed = bus.consume(settings.live_topic, expected=len(messages), timeout=90)
    client = ch.connect(settings)
    return ch.insert_rows(client, "live_messages", live_rows(consumed))


def quality_errors(settings: Settings) -> list[str]:
    client = ch.connect(settings)
    errors: list[str] = []
    champion = client.query(
        """
        SELECT driver_id, points, wins
        FROM driver_standings FINAL
        WHERE season = 2024 AND position = 1
        """
    ).result_rows
    if not champion or champion[0][0] != "max_verstappen" or float(champion[0][1]) != 437:
        errors.append(f"2024 drivers' champion check failed: {champion!r}")
    winner = client.query(
        """
        SELECT driver_id FROM race_results FINAL
        WHERE season = 1950 AND round = 1 AND position = 1
        """
    ).result_rows
    if not winner or winner[0][0] != "farina":
        errors.append(f"1950 British Grand Prix winner check failed: {winner!r}")
    laps = client.query(
        """
        SELECT min(lap_duration)
        FROM openf1_laps FINAL
        WHERE session_key = 9165 AND driver_number = 1 AND NOT is_pit_out_lap
        """
    ).result_rows
    if not laps or laps[0][0] is None or abs(float(laps[0][0]) - 96.575) > 0.001:
        errors.append(f"Verstappen Singapore 2023 best lap check failed: {laps!r}")
    runs = _count_runs(settings)
    if runs < 1:
        errors.append("pipeline_runs has no rows")
    return errors


def _count_runs(settings: Settings) -> int:
    with _postgres(settings) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM pipeline_runs WHERE status = 'success'")
            row = cursor.fetchone()
    return int(row[0]) if row else 0


def dump_counts(settings: Settings) -> dict[str, int]:
    client = ch.connect(settings)
    counts = {}
    for table in (*BATCH_TABLES, "live_messages"):
        counts[table] = ch.count_final(client, table)
    return counts


def format_counts(counts: dict[str, int]) -> str:
    return json.dumps(counts, indent=2, sort_keys=True)
