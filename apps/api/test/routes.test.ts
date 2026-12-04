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

    const current = await app.inject({ method: "GET", url: "/v1/sessions/current" });
    expect(current.json()).toMatchObject({ sessionKey: 9165, year: 2023, leader: { acronym: "SAI" } });

    const snapshot = await app.inject({ method: "GET", url: "/v1/sessions/9165/snapshot" });
    expect(snapshot.statusCode).toBe(200);
    const body = snapshot.json();
    expect(body.track.source).toBe("derived");
    expect(body.track.outline.length).toBeGreaterThan(20);
    expect(body.track.cars).toHaveLength(body.timing.rows.length);
    expect(body.track.cars.find((car: { driverNumber: number }) => car.driverNumber === 55)).toMatchObject({
      driverNumber: 55,
    });

    const compare = await app.inject({
      method: "GET",
      url: "/v1/sessions/9165/compare?driverA=1&driverB=16",
    });
    expect(compare.json()).toMatchObject({ bestLapDelta: 1.7 });

    const missing = await app.inject({ method: "GET", url: "/v1/standings?season=1492" });
    expect(missing.statusCode).toBe(404);

    const season = await app.inject({ method: "GET", url: "/v1/standings?season=2026" });
    expect(season.json().standings[0]).toMatchObject({ driverId: "antonelli", points: 427, wins: 10 });

    const control = await app.inject({ method: "GET", url: "/v1/sessions/9165/race-control" });
    expect(control.json()).toMatchObject({ trackStatus: "CHEQUERED", safetyCarDeployments: 2 });
    expect(control.json().messages[0].message).toBe("GREEN LIGHT - PIT EXIT OPEN");

    const weather = await app.inject({ method: "GET", url: "/v1/sessions/9165/weather" });
    expect(weather.json().latest).toMatchObject({ airTemperature: 29.4, trackTemperature: 35, rainfall: 0 });

    const telemetry = await app.inject({ method: "GET", url: "/v1/sessions/9165/telemetry?driverNumber=1" });
    expect(telemetry.json().drivers[0].samples[0].speed).toBe(280);

    const openTelemetry = await app.inject({ method: "GET", url: "/v1/sessions/9165/telemetry" });
    expect(openTelemetry.statusCode).toBe(200);
    expect(openTelemetry.json().drivers.map((driver: { acronym: string }) => driver.acronym)).toEqual(["VER", "LEC"]);
    expect(openTelemetry.json().drivers.map((driver: { samples: unknown[] }) => driver.samples.length)).toEqual([83, 83]);
    expect(openTelemetry.json().drivers[0].samples[0].speed).toBe(280);
    expect(openTelemetry.json().drivers[1].samples[0].speed).toBe(270);

    const emptyPair = await app.inject({
      method: "GET",
      url: "/v1/sessions/9165/telemetry?driverNumber=55&compareTo=4",
    });
    expect(emptyPair.json().drivers.map((driver: { acronym: string; samples: unknown[] }) => [driver.acronym, driver.samples.length])).toEqual([
      ["SAI", 0],
      ["NOR", 0],
    ]);

    const open = await app.inject({
      method: "POST",
      url: "/v1/internal/mcp-usage",
      payload: { toolName: "get_standings", success: true, latencyMs: 4 },
    });
    expect(open.statusCode).toBe(204);
    await app.close();
  });

  it("rejects mcp usage logging when the internal token does not match", async () => {
    process.env.PITWALL_INTERNAL_TOKEN = "secret";
    const app = buildApp(store);
    const denied = await app.inject({
      method: "POST",
      url: "/v1/internal/mcp-usage",
      payload: { toolName: "get_standings", success: true, latencyMs: 4 },
    });
    expect(denied.statusCode).toBe(401);
    const allowed = await app.inject({
      method: "POST",
      url: "/v1/internal/mcp-usage",
      headers: { "x-pitwall-token": "secret" },
      payload: { toolName: "get_standings", success: true, latencyMs: 4 },
    });
    expect(allowed.statusCode).toBe(204);
    delete process.env.PITWALL_INTERNAL_TOKEN;
    await app.close();
  });
});
