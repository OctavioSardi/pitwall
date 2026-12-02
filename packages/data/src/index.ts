import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClickHouseStore, type ClickHouseConfig } from "./clickhouse.js";
import { FixtureStore } from "./fixture.js";
import type { PitwallStore } from "./types.js";

export { NotFoundError, UnavailableError } from "./errors.js";
export { FixtureStore } from "./fixture.js";
export { ClickHouseStore } from "./clickhouse.js";
export type { PitwallStore } from "./types.js";

export function repoRoot(): string {
  if (process.env.PITWALL_REPO_ROOT) return process.env.PITWALL_REPO_ROOT;
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    if (pathExists(path.join(current, "fixtures", "serving", "catalog.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error("Set PITWALL_REPO_ROOT to the Pitwall checkout");
}

export function catalogPath() {
  return path.join(repoRoot(), "fixtures", "serving", "catalog.json");
}

export function createStore(): PitwallStore {
  const source = process.env.PITWALL_DATA_SOURCE ?? "fixture";
  if (source === "clickhouse") {
    const config: ClickHouseConfig = {
      url: process.env.CLICKHOUSE_URL ?? `http://${process.env.CLICKHOUSE_HOST ?? "localhost"}:${process.env.CLICKHOUSE_PORT ?? "8123"}`,
      username: process.env.CLICKHOUSE_USER ?? "pitwall",
      password: process.env.CLICKHOUSE_PASSWORD ?? "pitwall",
      database: process.env.CLICKHOUSE_DATABASE ?? "pitwall",
    };
    return new ClickHouseStore(config);
  }
  return new FixtureStore(catalogPath());
}

function pathExists(candidate: string) {
  return existsSync(candidate);
}
