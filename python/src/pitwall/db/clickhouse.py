"""ClickHouse schema bootstrap and idempotent inserts."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from importlib.resources import files
from typing import Any

from pitwall.util import NATURAL_KEYS, dedupe_rows, parse_datetime

logger = logging.getLogger(__name__)

# Non-nullable DateTime columns. A None here makes clickhouse-connect call
# `.timestamp()` on None and abort the whole batch. Nullable instants
# (laps.date_start, sessions.date_end) are intentionally absent.
_REQUIRED_TIMESTAMPS: dict[str, frozenset[str]] = {
    "openf1_sessions": frozenset({"date_start"}),
    "openf1_meetings": frozenset({"date_start"}),
    "openf1_pits": frozenset({"date"}),
    "openf1_positions": frozenset({"date"}),
    "openf1_intervals": frozenset({"date"}),
    "live_messages": frozenset({"date"}),
    "live_race_control": frozenset({"date"}),
    "live_weather": frozenset({"date"}),
    "live_feed": frozenset({"updated_at"}),
    "live_timing_state": frozenset({"date"}),
    "car_telemetry": frozenset({"date"}),
    "live_car_position": frozenset({"date"}),
    "live_session_clock": frozenset({"updated_at"}),
}


def sql_text(name: str) -> str:
    return (files("pitwall.db.sql") / name).read_text(encoding="utf-8")


def split_statements(sql: str) -> list[str]:
    statements = []
    for chunk in sql.split(";"):
        statement = chunk.strip()
        if statement:
            statements.append(statement)
    return statements


def connect(settings: Any, database: str | None = None):
    import clickhouse_connect

    return clickhouse_connect.get_client(
        host=settings.clickhouse_host,
        port=settings.clickhouse_port,
        username=settings.clickhouse_user,
        password=settings.clickhouse_password,
        database=database or settings.clickhouse_database,
    )


def init_schema(client: Any, *, kafka_engine: bool = False, broker: str = "", topic: str = "") -> None:
    for statement in split_statements(sql_text("clickhouse.sql")):
        client.command(statement)
    # ClickHouse Date starts in 1970. 1950 races need Date32, including databases
    # created before this column type was corrected.
    client.command("ALTER TABLE races MODIFY COLUMN date Date32")
    client.command("ALTER TABLE car_telemetry ADD COLUMN IF NOT EXISTS z Nullable(Float64)")
    if kafka_engine:
        rendered = (
            sql_text("clickhouse_kafka.sql")
            .replace("{{KAFKA_BROKER}}", broker)
            .replace("{{KAFKA_TOPIC}}", topic)
        )
        for statement in split_statements(rendered):
            client.command(statement)


def insert_rows(client: Any, table: str, rows: list[dict[str, Any]]) -> int:
    if not rows:
        return 0
    required = _REQUIRED_TIMESTAMPS.get(table, frozenset())
    survivors: list[dict[str, Any]] = []
    dropped = 0
    for row in rows:
        if any(_timestamp_value(row.get(column)) is None for column in required):
            dropped += 1
            continue
        survivors.append(row)
    if dropped:
        logger.warning("dropped %s %s row(s) missing a timestamp", dropped, table)
    if not survivors:
        return 0
    keys = NATURAL_KEYS[table]
    prepared = []
    ingested_at = datetime.now(UTC)
    logical = [column for column in survivors[0] if column != "ingested_at"]
    for row in dedupe_rows(survivors, keys):
        item = {}
        for column in logical:
            value = row.get(column)
            if column in {"date", "date_start", "date_end", "clock_utc"} or column.endswith("_at"):
                value = parse_datetime(value) if not hasattr(value, "isoformat") else value
            item[column] = value
        item["ingested_at"] = ingested_at
        prepared.append(item)
    if not prepared:
        return 0
    columns = list(prepared[0].keys())
    data = [[item[column] for column in columns] for item in prepared]
    client.insert(table, data, column_names=columns)
    return len(prepared)


def _timestamp_value(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return parse_datetime(value)
    try:
        return parse_datetime(value)
    except (TypeError, ValueError):
        return None


def count_final(client: Any, table: str) -> int:
    result = client.query(f"SELECT count() FROM {table} FINAL")
    return int(result.result_rows[0][0])
