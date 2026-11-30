"""ClickHouse schema bootstrap and idempotent inserts."""

from __future__ import annotations

from datetime import UTC, datetime
from importlib.resources import files
from typing import Any

from pitwall.util import NATURAL_KEYS, dedupe_rows, parse_datetime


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
    keys = NATURAL_KEYS[table]
    prepared = []
    ingested_at = datetime.now(UTC)
    logical = [column for column in rows[0] if column != "ingested_at"]
    for row in dedupe_rows(rows, keys):
        item = {}
        for column in logical:
            value = row.get(column)
            if column in {"date", "date_start", "date_end"} or column.endswith("_at"):
                value = parse_datetime(value) if not hasattr(value, "isoformat") else value
            item[column] = value
        item["ingested_at"] = ingested_at
        prepared.append(item)
    columns = list(prepared[0].keys())
    data = [[item[column] for column in columns] for item in prepared]
    client.insert(table, data, column_names=columns)
    return len(prepared)


def count_final(client: Any, table: str) -> int:
    result = client.query(f"SELECT count() FROM {table} FINAL")
    return int(result.result_rows[0][0])
