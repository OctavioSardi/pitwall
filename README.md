# Pitwall

Open-source F1 data platform for **live races and the current season**. The committed corpus still includes the Phase 1 regression fixtures (1950, 2024, and the 2023 Singapore Grand Prix) so those known results keep passing. New ingestion defaults to 2026. There is no multi-decade historical backfill.

Live timing comes from Formula 1's public SignalR hub. That path does not use OpenF1's paid MQTT feed. A recorded replay is the default demo and the path CI verifies. An F1 TV subscription token is optional and only unlocks car telemetry and GPS.

## Architecture

```mermaid
flowchart LR
  subgraph sources [Sources]
    Jolpica[Jolpica-F1]
    OpenF1[OpenF1 REST]
    Replay[Recorded session]
    SignalR[F1 SignalR Core]
    MQTT[OpenF1 MQTT optional]
  end

  subgraph batch [Batch]
    Ingest[Python ingest]
    Airflow[Airflow]
    Dbt[dbt]
  end

  subgraph stream [Live]
    Producer[Replay, SignalR, or MQTT]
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
  SignalR --> Producer
  MQTT --> Producer
  Producer --> Redpanda --> Consumer --> CH
  CH --> API
  PG --> API
  API --> Dash
  API --> MCP
  MCP --> Eval
```

ClickHouse holds analytical tables: results, standings, laps, stints, pits, positions, intervals, and live messages. Postgres holds pipeline runs, the session catalog, evaluation results, and MCP usage logs. Parquet files under `fixtures/golden/` are frozen parser outputs for regression tests. They are not the warehouse.

The live bus is one Redpanda topic per stream (`openf1.position`, `openf1.intervals`, `openf1.laps`, `openf1.stints`, `openf1.pit`, `openf1.race_control`, `openf1.weather`, `openf1.telemetry`, and the session, driver, and feed topics). `pitwall live consume` is a long-running process in the consumer group `pitwall-live`. It commits offsets only after the ClickHouse insert, so a restart continues instead of re-reading the topics. Position and interval updates merge into `live_timing_state`, so a newer position does not wipe the last gap.

`pitwall live replay` is the default demo and the CI path. It needs no token. `pitwall live signalr` is the primary live producer. `pitwall live mqtt` remains an optional OpenF1 adapter and refuses to start without `OPENF1_TOKEN`. The optional ClickHouse Kafka engine is still off unless you pass `pitwall db init --kafka-engine`; do not run it beside the Python consumer.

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

`docker compose up` starts Postgres, ClickHouse, Redpanda, a one-shot `db-init` (`pitwall db init`), the API, and the dashboard. Published ports bind to `127.0.0.1`. Airflow is the `batch` profile (`make batch`) so it stays off this command.

### Live with SignalR

Free topics (timing tower, laps, race control, weather, track status, driver list, team radio) need no account:

```bash
docker compose --profile signalr up -d --build
# or, with the stack already up:
cd python && uv run pitwall live consume
cd python && uv run pitwall live signalr
```

`CarData.z` and `Position.z` (speed, throttle, brake, gear, RPM, and GPS) are gated by an F1 TV subscription. Copy the subscription JWT from a browser session where you are already logged into F1 TV — it is the `data.subscriptionToken` inside the `login-session` cookie on formula1.com, or the `access_token` on a `livetiming.formula1.com` request. It expires after a few days. Put it in the environment, never in git:

```bash
export F1TV_SUBSCRIPTION_TOKEN="paste-the-jwt"
cd python && uv run pitwall live signalr
```

Without that variable the producer still runs and simply does not subscribe to the compressed topics.

Replay a recorded race at 1x, 10x, or 60x, with no token:

```bash
docker compose --profile live up -d --build
# speed 60 is the compose default; 0 publishes as fast as the bus accepts
cd python && uv run pitwall live replay --speed 60
```

The dashboard at http://127.0.0.1:3000/live is the race screen: timing tower, track status, race control, weather, stints, and a telemetry comparison. It reads a Server-Sent Events stream and falls back to polling if the stream drops. The badge reads `LIVE`, `REPLAY`, or `HISTORICAL`.

`pitwall live mqtt` is the optional OpenF1 adapter. It does not connect unless `OPENF1_TOKEN` is set, and Pitwall does not require an OpenF1 subscription.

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

Open http://127.0.0.1:3000 for the workbench, and http://127.0.0.1:3000/live for the same screen. After `make replay` the timing source is `live`.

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

Tools: `get_current_session_state`, `get_live_timing`, `get_standings`, `get_constructor_standings`, `get_race_results`, `analyze_laps`, `analyze_pits_and_stints`, `compare_drivers`, `get_race_control`, `get_session_weather`, `get_stint_strategy`, `get_driver_telemetry`.

Airflow is the `batch` profile, on http://127.0.0.1:8080 (`admin` / `admin`):

```bash
make batch
```

The `pitwall_batch` DAG ingests Jolpica and OpenF1, runs `dbt build`, then `pitwall check`. Compose defaults the ingest source to `fixture` so a trigger works offline. Set `PITWALL_INGEST_SOURCE=api` on the Airflow service to hit the public APIs.

If Airflow logs a timeout talking to Postgres while the host can still use `127.0.0.1:5432`, bridge forwarding may be dropped by an older iptables ruleset. `sudo iptables-legacy -P FORWARD ACCEPT` cleared that on one sandbox. Machines where Docker already accepts traffic on the Compose bridge do not need it.

## VPS deployment

Copy the env file, set the two passwords, and start the live stack with one compose command. `db-init` creates the ClickHouse and Postgres schemas when the volumes are empty, so the host does not need uv. `api` and the live services wait until that job exits 0. The `seed` run loads the frozen captures into that schema.

```bash
cp .env.example .env
docker compose --profile signalr up -d --build \
  postgres clickhouse redpanda db-init live-consumer live-signalr api web
docker compose run --rm db-init seed
```

`make live-stack` is the same compose command. `make batch` adds Airflow, which asks for another 2 GB and is the piece to leave off a 4 GB VPS.

The dashboard listens on `127.0.0.1:3000`. Server-side fetches inside the web container use `PITWALL_API_URL=http://api:4000`. The browser calls same-origin `/pitwall-api/...`, including `EventSource` on `/pitwall-api/v1/sessions/:sessionKey/stream`. Point the public HTTPS vhost at port 3000 only. The stream response sets `Content-Encoding: identity`, `X-Accel-Buffering: no`, and `Cache-Control: no-cache, no-transform`. The dashboard does not gzip responses: a compressed SSE body sits in the proxy buffer and the tower updates in bursts.

A home PC that publishes into the VPS broker over an SSH tunnel must use `REDPANDA_BROKERS=127.0.0.1:19092`. `localhost` makes librdkafka dial `::1` first, and an IPv4 tunnel never answers there. The Kafka client also sets `broker.address.family=v4`.

`docker compose run --rm db-init seed` loads the frozen captures and `fixtures/golden/telemetry_downsampled.parquet` into `car_telemetry`.

### Traefik

Flush the stream instead of buffering it, and do not compress `text/event-stream` (the identity encoding already opts out):

```yaml
http:
  services:
    pitwall:
      loadBalancer:
        responseForwarding:
          flushInterval: 100ms
        servers:
          - url: http://127.0.0.1:3000
```

Rebuild `api`, `web`, and `live-consumer` when those services change. Rebuild `live-signalr` only when that profile runs on the VPS. The producer on the home PC is a separate checkout: it needs the current `pitwall live signalr` for negotiate and the driver-list merge, and it is not the VPS image. Re-run `docker compose run --rm db-init seed` when an existing volume should pick up the telemetry fixture.

Env keys: `BIND_ADDR`, `POSTGRES_PASSWORD`, `CLICKHOUSE_PASSWORD`, `POSTGRES_DSN` (same password, for host tools), `F1TV_SUBSCRIPTION_TOKEN`, `PITWALL_SEASON`, `API_PORT`, `WEB_PORT`, `POSTGRES_PORT`, `CLICKHOUSE_HTTP_PORT`, `CLICKHOUSE_NATIVE_PORT`, `REDPANDA_PORT`, `AIRFLOW_PORT`.

### Caddy

```caddy
pitwall.yourdomain.com {
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
```

### Nginx

```nginx
server {
	listen 443 ssl;
	server_name pitwall.yourdomain.com;

	location / {
		proxy_pass http://127.0.0.1:3000;
		proxy_http_version 1.1;
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
		proxy_set_header Connection "";
		proxy_buffering off;
		proxy_cache off;
		proxy_read_timeout 1h;
	}
}
```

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

## What this tree does not do

See `ROADMAP.md`. The default run does not backfill 1950–present. It does not call FastF1 over the network in CI. It does not connect to MQTT or to a live SignalR session unless you start that producer yourself, and no token is committed. The ClickHouse Kafka engine stays optional.
