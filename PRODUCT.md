# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Inferred from the repository and the workbench brief (no interview round; this session is an unattended implementation of a pinned spec): a person watching or studying a Formula 1 session — fan, writer, or engineer — who needs the whole race on one screen. Secondary audience: agents calling the same numbers through the MCP server.

## Product Purpose

Pitwall is an open-source Formula 1 data platform. It serves historical results, a replayable live timing path, a dashboard, and an MCP server. Success is a screen and a tool call that agree with the frozen race results.

## Positioning

One fixture-backed path feeds the dashboard and the MCP tools, so a known result (Singapore 2023, the 2024 championship, the 2026 standings) is the same number in the UI and in an agent call.

## Operating Context

The dashboard is a desktop pit-wall workbench. Fixture mode runs without Docker. The live path is replay-first; OpenF1 MQTT stays off until a token is set. Parquet under `fixtures/golden/` is the regression oracle. Raw JSON under `fixtures/raw/` is captured source data.

## Capabilities and Constraints

- Dashboard routes `/` and `/live` are the workbench. Championship standings default to 2026, with 2024 still available.
- Session timing, race control, weather, stints, and telemetry come from the existing HTTP API. The dashboard does not query ClickHouse.
- The committed Singapore 2023 session is `9165`. Telemetry samples for car 1 stay anchored at distance 0 and 280 km/h.
- Inserts stay idempotent. OpenF1 HTTP stays behind the rate limiter. No secrets in git.
- Full-history backfill, FastF1 cache downloads, and a live MQTT session stay out of scope unless asked.

## Brand Commitments

The product name is Pitwall. Voice is terse and timing-board: name the state, not the mood. The workbench brief binds the dashboard to a single desktop viewport, dense tabular numerals, a dark surface, team-color accents, and no wasted chrome.

## Evidence on Hand

- `fixtures/serving/catalog.json`, `fixtures/serving/season_2026.json`, `fixtures/serving/live_context.json`
- `evals/cases.yaml` (known tool results)
- Do not invent race winners, points, or lap times. Missing times stay null.

## Product Principles

- Frozen results win over memory.
- The session fits on one screen; panels scroll, the page does not.
- The UI and the eval read the same fixture.
- Missing data is shown as missing.
- Fixture mode must work with no token and no Docker.
