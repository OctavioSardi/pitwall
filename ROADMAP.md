# Roadmap

Pitwall follows the live race and the current season. The 1950 and 2024 fixtures stay in the repo so the Phase 1 regression tests keep passing. A multi-decade backfill is not the plan.

## In this tree

- SignalR Core is the live producer (`pitwall live signalr`). Free topics need no token. `F1TV_SUBSCRIPTION_TOKEN` adds `CarData.z` and `Position.z`.
- Replay (`pitwall live replay`) is the demo and the CI path. The consumer group `pitwall-live` commits offsets and does not re-read the topics on restart.
- Race control, weather, stints, pits, laps, positions, and intervals land in ClickHouse. The timing tower merges gaps and positions so one update cannot blank the other.
- Batch ingestion and `pitwall_batch` default to `PITWALL_SEASON` (2026): Jolpica calendar, results, and standings, plus OpenF1 meetings and sessions.
- FastF1 3.10.0 extracts downsampled car telemetry into ClickHouse. CI uses `fixtures/golden/telemetry_downsampled.parquet` and does not download a session cache.
- The dashboard `/live` screen streams over Server-Sent Events. MCP adds race control, weather, stint strategy, and telemetry. An optional rubric judge runs only when an LLM API key is set.

## Still open

- Watch a real session end to end with `F1TV_SUBSCRIPTION_TOKEN` present. The token is not in this repo, so the compressed topics are tested from recorded frames only.
- `pitwall live mqtt` against OpenF1. It stays optional and is not required.
- The ClickHouse Kafka engine as the only consumer. The DDL is in `python/src/pitwall/db/sql/clickhouse_kafka.sql` and stays off so it does not double-insert.
- Airflow on a Celery or Kubernetes executor. Compose still runs SequentialExecutor in one container.
- Alerting when `pitwall check` or a dbt test fails.
