.PHONY: setup up down seed dbt replay check test test-py test-ts test-eval build live signalr live-stack batch

setup:
	cd python && uv sync
	pnpm install

up:
	docker compose up -d --build

down:
	docker compose down -v

seed:
	cd python && uv run pitwall db init && uv run pitwall seed

dbt:
	cd python && uv run --extra dbt dbt build --project-dir ../dbt --profiles-dir ../dbt

replay:
	cd python && uv run pitwall live replay

live:
	docker compose --profile live up -d --build live-consumer live-replay

signalr:
	docker compose --profile signalr up -d --build live-consumer live-signalr

live-stack:
	docker compose --profile signalr up -d --build postgres clickhouse redpanda db-init live-consumer live-signalr api web

batch:
	docker compose --profile batch up -d --build

check:
	cd python && uv run pitwall check

test-py:
	cd python && uv run pytest

test-ts:
	pnpm test

test-eval:
	pnpm --filter @pitwall/contracts build
	pnpm --filter @pitwall/data build
	pnpm --filter @pitwall/api build
	pnpm --filter @pitwall/mcp build
	cd python && uv run pytest -m eval

test: test-py test-ts test-eval

build:
	pnpm build
