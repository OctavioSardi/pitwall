import path from "node:path";
import { fileURLToPath } from "node:url";
import { FixtureStore } from "@pitwall/data";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const store = new FixtureStore(path.join(root, "fixtures/serving/catalog.json"));

describe("fixture API", () => {
  it("serves the 2024 championship, the 1950 race, and Singapore timing", async () => {
    const app = buildApp(store);
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ ok: true, source: "fixture" });

    const standings = await app.inject({ method: "GET", url: "/v1/standings?season=2024" });
    expect(standings.statusCode).toBe(200);
    expect(standings.json().standings[0]).toMatchObject({ driverId: "max_verstappen", points: 437, wins: 9 });

    const british = await app.inject({ method: "GET", url: "/v1/races/1950/1/results" });
    expect(british.json().results[0].driverId).toBe("farina");

    const timing = await app.inject({ method: "GET", url: "/v1/sessions/9165/timing" });
    expect(timing.json().rows[0]).toMatchObject({ driverNumber: 55, acronym: "SAI", position: 1 });

    const compare = await app.inject({
      method: "GET",
      url: "/v1/sessions/9165/compare?driverA=1&driverB=16",
    });
    expect(compare.json()).toMatchObject({ bestLapDelta: 1.7 });

    const missing = await app.inject({ method: "GET", url: "/v1/standings?season=1492" });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
