import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CompareResponse,
  LapAnalysisResponse,
  ResultsResponse,
  SessionStateResponse,
  StandingsResponse,
  TimingResponse,
} from "../src/index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const catalog = JSON.parse(readFileSync(path.join(root, "fixtures/serving/catalog.json"), "utf8"));

describe("serving catalog matches the API contract", () => {
  it("parses 2024 standings, 1950 results, and the Singapore timing board", () => {
    expect(StandingsResponse.parse(catalog.standings["2024"]).standings[0]?.driverId).toBe(
      "max_verstappen",
    );
    expect(ResultsResponse.parse(catalog.results["1950-1"]).results[0]?.driverId).toBe("farina");
    const timing = TimingResponse.parse(catalog.sessions["9165"].timing);
    expect(timing.rows[0]?.driverNumber).toBe(55);
    expect(LapAnalysisResponse.parse(catalog.sessions["9165"].laps).drivers.length).toBeGreaterThan(0);
    const laps = catalog.sessions["9165"].laps.drivers.filter(
      (driver: { driverNumber: number }) => driver.driverNumber === 1 || driver.driverNumber === 16,
    );
    const ordered = [laps.find((d: { driverNumber: number }) => d.driverNumber === 1), laps.find((d: { driverNumber: number }) => d.driverNumber === 16)];
    const delta = Math.round((ordered[1].bestLap - ordered[0].bestLap) * 1000) / 1000;
    expect(CompareResponse.parse({ sessionKey: 9165, drivers: ordered, bestLapDelta: delta }).bestLapDelta).toBe(1.7);
    const session = catalog.sessions["9165"].session;
    expect(
      SessionStateResponse.parse({
        ...session,
        source: "historical",
        mode: "HISTORICAL",
        leader: {
          driverNumber: timing.rows[0].driverNumber,
          acronym: timing.rows[0].acronym,
          fullName: timing.rows[0].fullName,
          position: timing.rows[0].position,
        },
      }).leader?.acronym,
    ).toBe("SAI");
  });
});
