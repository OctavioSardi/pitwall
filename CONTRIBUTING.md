# Contributing

Pitwall is MIT licensed. Small, tested changes are easier to review than a new subsystem.

## Setup

```bash
make setup
cp .env.example .env   # optional; defaults already match Compose
```

Python lives in `python/` and is managed with uv. TypeScript is a pnpm workspace. Do not commit `.env`, `node_modules`, `.venv`, or API tokens. `OPENF1_TOKEN` is read from the environment only.

## What to run

- Parser or fixture changes: `cd python && uv run pytest`, then `uv run ruff check src tests`.
- If you change a parser on purpose: `cd python && uv run pitwall freeze` and commit the golden parquet, catalog, and replay diff.
- API or MCP changes: `pnpm test` and `pnpm typecheck`. MCP eval needs a build first: `make test-eval`.
- dbt changes: `make seed && make dbt` against a local ClickHouse.
- Dashboard changes: run the API and `pnpm --filter @pitwall/dashboard dev`, then click through standings and live timing.

`pytest` skips integration and eval by default. Integration needs ClickHouse, Postgres, and Redpanda from `docker compose up -d`.

## Where a change goes

- New source fields: parser in `python/src/pitwall/ingest`, ClickHouse column, dbt staging model, and a golden-file update.
- New analytical table: a mart under `dbt/models/marts` plus a dbt test that fails when a known result is wrong.
- New API response: Zod schema in `packages/contracts`, store method in `packages/data`, route in `apps/api`, contract test.
- New agent tool: register it in `apps/mcp` against an API route, and add a case to `evals/cases.yaml` with an expected value from the fixtures.
- Orchestration: keep the Airflow DAG a thin caller of `pitwall` and `dbt`. Don't put transform logic in the DAG.

OpenF1 calls have to go through `RateLimiter` (3/s and 30/min on the free tier). Loads stay idempotent: natural keys plus `ReplacingMergeTree`, and Postgres records each pipeline run.

## Commits

Prefer a short message that says what changed for someone reading history later. Don't commit generated `dbt/target`, eval reports, or lockfile deletions.
