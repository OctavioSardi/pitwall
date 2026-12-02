"""Pitwall command line."""

from __future__ import annotations

from pathlib import Path

import typer

from pitwall.config import get_settings
from pitwall.freeze_fixtures import freeze
from pitwall.pipeline import (
    dump_counts,
    format_counts,
    ingest_jolpica,
    ingest_openf1,
    init_databases,
    quality_errors,
    replay,
    seed,
)

app = typer.Typer(no_args_is_help=True, help="Pitwall F1 data platform pipeline")
db_app = typer.Typer(no_args_is_help=True, help="Create warehouse tables")
ingest_app = typer.Typer(no_args_is_help=True, help="Batch ingestion")
live_app = typer.Typer(no_args_is_help=True, help="Live feed and recorded-session replay")
app.add_typer(db_app, name="db")
app.add_typer(ingest_app, name="ingest")
app.add_typer(live_app, name="live")


@db_app.command("init")
def db_init(kafka_engine: bool = typer.Option(False, help="Also create the ClickHouse Kafka engine sink")) -> None:
    """Create ClickHouse and Postgres tables."""
    settings = get_settings()
    init_databases(settings, kafka_engine=kafka_engine)
    typer.echo("schema ready")


@app.command("seed")
def seed_cmd() -> None:
    """Load the frozen raw captures into ClickHouse and record the run in Postgres."""
    written = seed(get_settings())
    typer.echo(f"seeded {written} rows")


@app.command("freeze")
def freeze_cmd(
    intervals: Path | None = typer.Option(
        None,
        help="Full OpenF1 intervals JSON to downsample into the raw fixture. "
        "Omit once fixtures/raw/openf1/intervals_9165.json.gz exists.",
    ),
) -> None:
    """Rebuild golden parquet, the serving catalog, and the replay file."""
    counts = freeze(intervals)
    typer.echo(format_counts(counts))


@ingest_app.command("jolpica")
def ingest_jolpica_cmd(
    season: int = typer.Option(2024, help="Season to ingest"),
    source: str = typer.Option("", help="api or fixture. Defaults to PITWALL ingest_source / INGEST_SOURCE"),
) -> None:
    """Ingest seasons, races, results, and standings."""
    settings = get_settings()
    chosen = source or settings.ingest_source
    written = ingest_jolpica(settings, season, chosen)
    typer.echo(f"jolpica {chosen} wrote {written} rows")


@ingest_app.command("openf1")
def ingest_openf1_cmd(
    session_key: int = typer.Option(9165, help="OpenF1 session_key"),
    source: str = typer.Option("", help="api or fixture"),
) -> None:
    """Ingest one OpenF1 session: drivers, laps, stints, pits, and positions."""
    settings = get_settings()
    chosen = source or settings.ingest_source
    written = ingest_openf1(settings, session_key, chosen)
    typer.echo(f"openf1 {chosen} session {session_key} wrote {written} rows")


@live_app.command("replay")
def replay_cmd(
    direct: bool = typer.Option(False, help="Write straight to ClickHouse, skipping Redpanda"),
    pace: float = typer.Option(0, help="Seconds to wait between published messages"),
) -> None:
    """Publish the recorded session to Redpanda and consume it into ClickHouse."""
    written = replay(get_settings(), direct=direct, pace_seconds=pace)
    typer.echo(f"replay wrote {written} live rows")


@app.command("check")
def check_cmd() -> None:
    """Run data-quality checks against known results in the warehouse."""
    errors = quality_errors(get_settings())
    if errors:
        for error in errors:
            typer.echo(error, err=True)
        raise typer.Exit(code=1)
    typer.echo("quality checks passed")
    typer.echo(format_counts(dump_counts(get_settings())))


@app.command("eval")
def eval_cmd(
    persist: bool = typer.Option(False, help="Write case results to Postgres evaluation_results"),
) -> None:
    """Run the MCP evaluation harness against the frozen fixtures."""
    from pitwall.eval.harness import run_suite

    report = run_suite(persist=persist)
    failed = [case for case in report["cases"] if not case["passed"]]
    typer.echo(
        f"{report['passed']}/{report['total']} passed"
        + ("" if not failed else " — " + ", ".join(case["id"] for case in failed))
    )
    if failed:
        raise typer.Exit(code=1)
