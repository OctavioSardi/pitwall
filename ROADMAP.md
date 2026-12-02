# Roadmap

Phase 1 is the slice in this branch: fixture and API ingestion, dbt marts, replay through Redpanda, the API, dashboard, MCP tools, and the eval harness. This list is what that slice deliberately leaves.

## Ingestion

- Backfill every Jolpica season from 1950 through the current year, with checkpoints in `pipeline_runs` and a polite schedule. The client already paginates; the DAG runs one season at a time.
- OpenF1 meetings beyond session `9165`, including practice and qualifying, still subject to the free-tier limiter.
- Store the full interval trace. Phase 1 keeps one sample per driver per minute plus the last sample so the repo stays small.
- FastF1 telemetry. `pitwall.ingest.telemetry` defines the column contract and reads a synthetic schema parquet (`session_key` 0). The download and cache extractor is not implemented: session caches are large and not deterministic in CI. Wire `extract_with_fastf1` to a pinned FastF1 version, land downsampled car data in ClickHouse, and add a golden parquet produced by that extractor.
- Optional ClickHouse Kafka engine as the only live consumer. The DDL is in `python/src/pitwall/db/sql/clickhouse_kafka.sql`. It is off by default so it does not double-insert beside the Python consumer that CI verifies.

## Live

- Verify `pitwall live mqtt` against a real session with `OPENF1_TOKEN`. The client subscribes to the documented `v1/*` topics on `mqtt.openf1.org:8883` and normalizes payloads into the same messages as the replay file. No token is stored here, so that path has not been connected.
- Split the replay command into long-running producer and consumer processes with a committed consumer group, instead of a new group that re-reads the topic.
- Race-control and weather topics on the same bus.

## Serving and product

- Point more API routes at marts. Standings already prefer `mart_driver_championship` and fall back to the raw table.
- Dashboard: session browser, driver comparison, stint and tyre charts. The live page is one session.
- Auth in front of MCP usage logging. The `mcp_usage_logs` table and `POST /v1/internal/mcp-usage` exist; nothing protects them.
- An LLM judge on top of the deterministic harness. Phase 1 scores tool output against fixtures only, which is the regression base a judge would sit on.

## Platform

- Airflow on a Celery or Kubernetes executor, and a backfill DAG with its own pool. Phase 1 runs SequentialExecutor in one container.
- Publish images and a hosted environment. Compose is the local platform.
- Alerting when `pitwall check` or a dbt test fails.
