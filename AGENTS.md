# Agents working in this repo

Read `README.md` and this file before editing. The goal of a change is a path that still passes the frozen known results, not a new abstraction.

## Commands

From the repo root, with uv and pnpm on `PATH`:

```bash
cd python && uv sync && uv run pytest && uv run ruff check src tests
pnpm install && pnpm test && pnpm typecheck
cd python && uv run pytest -m eval    # after contracts, data, api, and mcp are built
```

Integration tests (`pytest -m integration`) need Compose. Don't start them if ClickHouse and Postgres are not up.

## Rules of the road

- Python for ingest, replay, dbt orchestration, and the eval harness. TypeScript for the API, dashboard, MCP server, and shared response schemas.
- No secrets in git. `OPENF1_TOKEN` stays in the environment. Local Compose passwords are the documented defaults in `.env.example`.
- Parquet under `fixtures/golden/` is the regression oracle. Don't treat it as a database, and don't hand-edit it. Change the parser, run `uv run pitwall freeze` from `python/`, and look at the diff.
- Raw JSON in `fixtures/raw/` is captured source data. Don't "clean" a result to match a memory of who won. The tests name the winners.
- OpenF1 HTTP goes through the rate limiter. Don't add a retry loop that ignores 429s.
- Inserts are idempotent. New tables need a natural key in `NATURAL_KEYS` and a `ReplacingMergeTree` ordered by that key.
- The API's fixture mode and the MCP eval must keep working without Docker. ClickHouse mode is what Compose and `make seed` exercise.
- MCP tools call the HTTP API. Don't query ClickHouse from the MCP process.
- Airflow tasks shell out to `pitwall` and `dbt`. Don't duplicate ingest logic in the DAG.
- If a public API shape is ambiguous, keep the parser tolerant (`None` for missing times, nullable positions) and add a unit test with a trimmed payload.

## Adding an eval case

Put it in `evals/cases.yaml`. `tool` is the MCP tool name. `expect` entries use a dotted `path` plus `equals`, `contains`, or `gte`. Values must be computable from the committed fixtures. A case that only passes against today's live API will fail in CI.

## Out of scope unless asked

A multi-decade backfill, a live MQTT session, and a live SignalR connection. Replay and the recorded SignalR frames cover CI. `OPENF1_TOKEN` and `F1TV_SUBSCRIPTION_TOKEN` stay in the environment. Don't invent either token.
