# Pitwall

Open-source F1 data platform: historical results back to 1950, a replayable live timing path, a small API and dashboard, and an MCP server agents can call. The evaluation harness checks those tools against frozen race results.

Phase 1 is a working vertical slice, not every season of telemetry. The commands below load a committed fixture corpus (1950 and 2024 calendars, the 1950 British Grand Prix, the 2024 championship and Abu Dhabi Grand Prix, and the 2023 Singapore Grand Prix on OpenF1) and can also call the public APIs.

## Architecture

```mermaid
flowchart LR
  subgraph sources [Sources]
    Jolpica[Jolpica-F1]
    OpenF1[OpenF1 REST]
    Replay[Recorded session]
    MQTT[OpenF1 MQTT optional]
  end

  subgraph batch [Batch]
    Ingest[Python ingest]
    Airflow[Airflow]
    Dbt[dbt]
  end

  subgraph stream [Live]
    Producer[Replay or MQTT producer]
    Redpanda[Redpanda]
    Consumer[Python consumer]
  end

  CH[(ClickHouse)]
  PG[(Postgres)]
  API[Fastify API]
  Dash[Next.js dashboard]
  MCP[MCP server]
  Eval[pytest eval harness]

  Jolpica --> Ingest
  OpenF1 --> Ingest
  Airflow --> Ingest
  Ingest --> CH
  Ingest --> PG
  Airflow --> Dbt
  Dbt --> CH
  Replay --> Producer
  MQTT --> Producer
  Producer --> Redpanda --> Consumer --> CH
  CH --> API
  PG --> API
  API --> Dash
  API --> MCP
  MCP --> Eval
```

ClickHouse holds analytical tables: results, standings, laps, stints, pits, positions, intervals, and live messages. Postgres holds pipeline runs, the session catalog, evaluation results, and MCP usage logs. Parquet files under `fixtures/golden/` are frozen parser outputs for regression tests. They are not the warehouse.

The live path is replay-first. `pitwall live replay` publishes the recorded Singapore session to Redpanda and a Python consumer writes `live_messages`. `infra` SQL for a ClickHouse Kafka engine sink is included and applied only with `pitwall db init --kafka-engine`. Run one consumer, not both. OpenF1 MQTT is implemented and stays off until `OPENF1_TOKEN` is set. FastF1 cache extraction is phase 2; the telemetry column contract is already tested against a synthetic schema sample.

## Layout

| Path | What it is |
| --- | --- |
| `python/` | Ingest, replay, warehouse clients, eval harness (`uv`) |
| `dbt/` | Staging views, marts, data tests |
| `airflow/` | `pitwall_batch` DAG |
| `apps/api` | Fastify API |
| `apps/mcp` | MCP server (official TypeScript SDK) |
| `apps/dashboard` | Next.js standings, last race, live timing |
| `packages/contracts` | Zod response schemas |
| `packages/data` | Fixture store and ClickHouse store shared by the API |
| `fixtures/raw` | Captured Jolpica and OpenF1 JSON |
| `fixtures/golden` | Parquet the parsers must keep matching |
| `fixtures/replay` | Gzipped JSONL recorded session |
| `evals/cases.yaml` | Known-result tool cases |

## Run it

Requirements: Docker, Node 22, pnpm, and [uv](https://docs.astral.sh/uv/). Local passwords in `.env.example` match Compose. They are not credentials for anything outside this machine. Copy the file to `.env` only if you need overrides. Do not commit tokens.

```bash
make setup
docker compose up -d --build
make seed
make dbt
make replay
make check
```

`make seed` loads the frozen captures. `PITWALL_INGEST_SOURCE=api` (or `--source api`) calls Jolpica and OpenF1 instead. OpenF1's free tier is 3 requests/second and 30 requests/minute; the client waits when it would exceed that.

```bash
# one season from Jolpica, or one OpenF1 session
cd python && uv run pitwall ingest jolpica --season 2024 --source api
cd python && uv run pitwall ingest openf1 --session-key 9165 --source api
```

API and dashboard, against the warehouse:

```bash
PITWALL_DATA_SOURCE=clickhouse pnpm --filter @pitwall/api start
PITWALL_API_URL=http://127.0.0.1:4000 pnpm --filter @pitwall/dashboard dev
```

Fixture mode needs no Docker. It serves `fixtures/serving/catalog.json`:

```bash
PITWALL_DATA_SOURCE=fixture pnpm --filter @pitwall/api dev
```

Open http://localhost:3000 for the 2024 championship and Abu Dhabi results, and http://localhost:3000/live for the Singapore timing board. After `make replay` the timing source is `live`.

MCP, for any client that speaks stdio:

```json
{
  "mcpServers": {
    "pitwall": {
      "command": "node",
      "args": ["apps/mcp/dist/index.js"],
      "env": { "PITWALL_API_URL": "http://127.0.0.1:4000" }
    }
  }
}
```

Tools: `get_current_session_state`, `get_live_timing`, `get_standings`, `get_constructor_standings`, `get_race_results`, `analyze_laps`, `analyze_pits_and_stints`, `compare_drivers`.

Airflow is on http://localhost:8080 (`admin` / `admin`). The `pitwall_batch` DAG ingests Jolpica and OpenF1, runs `dbt build`, then `pitwall check`. Compose defaults the ingest source to `fixture` so a trigger works offline. Set `PITWALL_INGEST_SOURCE=api` on the Airflow service to hit the public APIs.

If Airflow logs a timeout talking to Postgres while the host can still use `localhost:5432`, bridge forwarding may be dropped by an older iptables ruleset. `sudo iptables-legacy -P FORWARD ACCEPT` cleared that on one sandbox. Machines where Docker already accepts traffic on the Compose bridge do not need it.

## Tests

```bash
cd python && uv run pytest                 # parsers, golden parquet, rate limit
cd python && uv run pytest -m eval         # MCP tools vs known results
cd python && uv run pytest -m integration  # ClickHouse, Postgres, Redpanda
pnpm test                                  # API contract and Zod schemas
pnpm --filter @pitwall/dashboard build
```

`pitwall freeze` rebuilds golden parquet, the serving catalog, and the replay file from `fixtures/raw`. Run it only when a parser change is intentional, then review the diff. Pass `--intervals` the first time if you still have the full OpenF1 intervals download; the committed file is already downsampled to one sample per driver per minute, plus each driver's last sample.

GitHub Actions runs the unit tests, the TypeScript build, the MCP eval, and a warehouse job that seeds ClickHouse, runs `dbt build`, and checks the known results.

## Fixture corpus

Captured from the public APIs for this slice:

- Jolpica season index (1950–2026), 1950 and 2024 calendars, 1950 British Grand Prix results, 2024 Abu Dhabi Grand Prix results, 2024 driver and constructor standings.
- OpenF1 session `9165`, the 2023 Singapore Grand Prix race: drivers, laps, stints, pit stops, position changes, and a downsampled interval trace.

Known results locked by tests: Verstappen leads 2024 with 437 points and 9 wins, McLaren leads the constructors with 666, Farina wins the 1950 British Grand Prix, Norris wins Abu Dhabi 2024, and Verstappen's best clean lap in Singapore 2023 is 96.575s on lap 61.

## Phase 1 boundaries

See `ROADMAP.md`. In short: no full 1950–present backfill in the default run, no FastF1 cache download, no verified MQTT session (no token is committed), and the ClickHouse Kafka engine is optional rather than the default consumer.
