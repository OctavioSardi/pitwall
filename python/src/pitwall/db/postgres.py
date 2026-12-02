"""Operational Postgres: pipeline runs, session catalog, eval results, MCP logs."""

from __future__ import annotations

import json
from importlib.resources import files
from typing import Any
from uuid import uuid4

from pitwall.db.clickhouse import split_statements


def sql_text() -> str:
    return (files("pitwall.db.sql") / "postgres.sql").read_text(encoding="utf-8")


def connect(dsn: str):
    import psycopg

    return psycopg.connect(dsn, autocommit=True)


def init_schema(connection: Any) -> None:
    with connection.cursor() as cursor:
        for statement in split_statements(sql_text()):
            cursor.execute(statement)


class RunLog:
    def __init__(self, dsn: str) -> None:
        self.dsn = dsn

    def start(self, pipeline: str, params: dict[str, Any]) -> str:
        run_id = str(uuid4())
        with connect(self.dsn) as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO pipeline_runs (id, pipeline, status, params)
                    VALUES (%s, %s, 'running', %s::jsonb)
                    """,
                    (run_id, pipeline, json.dumps(params)),
                )
        return run_id

    def finish(self, run_id: str, rows: int, error: str | None = None) -> None:
        status = "failed" if error else "success"
        with connect(self.dsn) as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    UPDATE pipeline_runs
                    SET status = %s, finished_at = now(), rows_written = %s, error = %s
                    WHERE id = %s
                    """,
                    (status, rows, error, run_id),
                )

    def upsert_session(
        self,
        *,
        source: str,
        session_key: str,
        season: int | None,
        round_number: int | None,
        name: str,
        session_type: str,
        start_time: Any,
        metadata: dict[str, Any],
    ) -> None:
        with connect(self.dsn) as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO session_catalog (
                        source, session_key, season, round, name, session_type,
                        start_time, metadata, updated_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, now())
                    ON CONFLICT (source, session_key) DO UPDATE SET
                        season = EXCLUDED.season,
                        round = EXCLUDED.round,
                        name = EXCLUDED.name,
                        session_type = EXCLUDED.session_type,
                        start_time = EXCLUDED.start_time,
                        metadata = EXCLUDED.metadata,
                        updated_at = now()
                    """,
                    (
                        source,
                        session_key,
                        season,
                        round_number,
                        name,
                        session_type,
                        start_time,
                        json.dumps(metadata),
                    ),
                )

    def record_evaluation(self, suite: str, results: list[dict[str, Any]]) -> None:
        with connect(self.dsn) as connection:
            with connection.cursor() as cursor:
                for result in results:
                    cursor.execute(
                        """
                        INSERT INTO evaluation_results (
                            id, suite, case_name, passed, score, expected, actual, details
                        )
                        VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s)
                        """,
                        (
                            str(uuid4()),
                            suite,
                            result["case_name"],
                            result["passed"],
                            1.0 if result["passed"] else 0.0,
                            json.dumps(result.get("expected")),
                            json.dumps(result.get("actual")),
                            result.get("details"),
                        ),
                    )
