import { describe, expect, it } from "vitest";
import { pickCurrentSession } from "../src/session.ts";
import { fillMissingDistance } from "../src/telemetry.ts";

describe("pickCurrentSession", () => {
  it("prefers a live session over a later key that merely has older data", () => {
    const chosen = pickCurrentSession([
      { sessionKey: 12000, live: false, latestMs: 0 },
      { sessionKey: 11430, live: true, latestMs: 1_700_000_000_000 },
      { sessionKey: 9165, live: false, latestMs: 1_800_000_000_000 },
    ]);
    expect(chosen).toBe(11430);
  });

  it("uses the newest session that actually has data when nothing is live", () => {
    const chosen = pickCurrentSession([
      { sessionKey: 13000, live: false, latestMs: 0 },
      { sessionKey: 9165, live: false, latestMs: 1_694_000_000_000 },
      { sessionKey: 11430, live: false, latestMs: 1_764_800_000_000 },
    ]);
    expect(chosen).toBe(11430);
  });

  it("returns null when every candidate is an empty calendar row", () => {
    expect(pickCurrentSession([{ sessionKey: 13000, live: false, latestMs: 0 }])).toBeNull();
  });
});

describe("fillMissingDistance", () => {
  it("integrates speed when live samples have no distance and keeps stored distances", () => {
    const live = fillMissingDistance([
      { driverNumber: 43, dateMs: 0, distance: null, speed: 280 },
      { driverNumber: 43, dateMs: 250, distance: null, speed: 280 },
    ]);
    expect(live.map((sample) => sample.distance)).toEqual([0, 19.4]);

    const stored = fillMissingDistance([
      { driverNumber: 1, dateMs: 0, distance: 0, speed: 280 },
      { driverNumber: 1, dateMs: 220, distance: 62, speed: 300 },
    ]);
    expect(stored.map((sample) => sample.distance)).toEqual([0, 62]);
  });
});
