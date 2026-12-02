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
    season: int | None = typer.Option(None, help="Season to ingest. Defaults to PITWALL_SEASON (2026)."),
    source: str = typer.Option("", help="api or fixture. Defaults to PITWALL_INGEST_SOURCE / INGEST_SOURCE"),
) -> None:
    """Ingest seasons, races, results, and standings."""
    settings = get_settings()
    chosen = source or settings.ingest_source
    year = settings.season if season is None else season
    written = ingest_jolpica(settings, year, chosen)
    typer.echo(f"jolpica {chosen} season {year} wrote {written} rows")


@ingest_app.command("openf1")
def ingest_openf1_cmd(
    session_key: int | None = typer.Option(None, help="One OpenF1 session_key. Omit to ingest a season."),
    year: int | None = typer.Option(None, help="Season of meetings and sessions. Defaults to PITWALL_SEASON."),
    source: str = typer.Option("", help="api or fixture"),
    with_traces: bool = typer.Option(False, help="Also pull position and interval traces for every session."),
) -> None:
    """Ingest OpenF1 meetings and sessions for the current season, or one session."""
    settings = get_settings()
    chosen = source or settings.ingest_source
    chosen_year = year
    if session_key is None and chosen_year is None:
        chosen_year = settings.season
    written = ingest_openf1(
        settings, session_key, chosen, year=chosen_year, with_traces=with_traces
    )
    label = f"session {session_key}" if session_key is not None else f"season {chosen_year}"
    typer.echo(f"openf1 {chosen} {label} wrote {written} rows")


@live_app.command("replay")
def replay_cmd(
    direct: bool = typer.Option(False, help="Write straight to ClickHouse, skipping Redpanda"),
    pace: float = typer.Option(0, help="Seconds to wait between published messages"),
    speed: float = typer.Option(0, help="Replay speed. 1 is realtime, 10 and 60 are faster. 0 is as fast as possible."),
) -> None:
    """Play the recorded session through Redpanda. No token required. This is the demo and CI path."""
    written = replay(get_settings(), direct=direct, pace_seconds=pace, speed=speed)
    typer.echo(f"replay wrote {written} live rows")


@live_app.command("signalr")
def signalr_cmd() -> None:
    """Primary live producer: F1 SignalR Core into Redpanda. No OpenF1 subscription."""
    from pitwall.live.producer import produce_signalr

    produce_signalr(get_settings())


@live_app.command("consume")
def consume_cmd(
    until_idle: float = typer.Option(0, help="Exit after this many idle seconds. 0 keeps running."),
) -> None:
    """Committed consumer group pitwall-live. A restart does not re-read the topics."""
    from pitwall.live.consumer import consume

    written = consume(get_settings(), until_idle=until_idle or None)
    typer.echo(f"consumer wrote {written} rows")


@live_app.command("produce")
def produce_cmd(
    mode: str = typer.Option("replay", help="replay, signalr, poll, or mqtt"),
    speed: float = typer.Option(0, help="Replay speed multiplier. 0 publishes immediately."),
) -> None:
    """Run one live producer. replay is the default and does not need a token."""
    from pitwall.live.producer import produce_mqtt, produce_poll, produce_replay, produce_signalr

    settings = get_settings()
    if mode == "replay":
        written = produce_replay(settings, speed=speed)
        typer.echo(f"replay published {written} messages")
        return
    if mode == "signalr":
        produce_signalr(settings)
        return
    if mode == "poll":
        written = produce_poll(settings)
        typer.echo(f"poll published {written} messages")
        return
    if mode == "mqtt":
        written = produce_mqtt(settings)
        typer.echo(f"mqtt published {written} messages")
        return
    raise typer.BadParameter("mode must be replay, signalr, poll, or mqtt")


@live_app.command("mqtt")
def mqtt_cmd(limit: int | None = typer.Option(None, help="Stop after this many messages.")) -> None:
    """Optional OpenF1 MQTT adapter. Refuses to connect unless OPENF1_TOKEN is set."""
    from pitwall.live.producer import produce_mqtt

    written = produce_mqtt(get_settings(), limit=limit)
    typer.echo(f"mqtt published {written} messages")


@live_app.command("poll")
def poll_cmd(once: bool = typer.Option(False, help="Poll a single cycle and exit.")) -> None:
    """Optional OpenF1 REST poller for an ongoing session. SignalR is the primary live path."""
    from pitwall.live.producer import produce_poll

    written = produce_poll(get_settings(), once=once)
    typer.echo(f"poll published {written} messages")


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
