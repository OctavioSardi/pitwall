import { describe, expect, it } from "vitest";
import { pickCurrentSession } from "../src/session.ts";
import { fillMissingDistance } from "../src/telemetry.ts";
import { buildTrackMap, marinaOutline, outlineFromSamples } from "../src/track.ts";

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

describe("buildTrackMap", () => {
  it("draws the fixture lap and parks the leader on it ahead of a car with a gap", () => {
    const outline = marinaOutline();
    const map = buildTrackMap({
      rows: [
        { driverNumber: 55, position: 1, gapToLeader: "0.0" },
        { driverNumber: 43, position: 8, gapToLeader: "+12.5" },
      ],
      fallbackOutline: outline,
    });
    expect(map.source).toBe("derived");
    expect(map.outline.length).toBeGreaterThan(20);
    expect(map.cars).toHaveLength(2);
    const leader = map.cars.find((car) => car.driverNumber === 55);
    const behind = map.cars.find((car) => car.driverNumber === 43);
    expect(leader && behind).toBeTruthy();
    const leaderGap = Math.hypot((leader?.x ?? 0) - outline[0]!.x, (leader?.y ?? 0) - outline[0]!.y);
    const behindGap = Math.hypot((behind?.x ?? 0) - outline[0]!.x, (behind?.y ?? 0) - outline[0]!.y);
    expect(leaderGap).toBeLessThan(30);
    expect(behindGap).toBeGreaterThan(leaderGap);
  });

  it("keeps a GPS fix and ignores samples that are not a lap", () => {
    const map = buildTrackMap({
      samples: [
        { driverNumber: 1, x: 0, y: 0 },
        { driverNumber: 1, x: 1, y: 0 },
      ],
      fixes: [{ driverNumber: 43, x: 10, y: 20, z: 3 }],
      rows: [{ driverNumber: 43, position: 1, gapToLeader: "0" }],
      fallbackOutline: marinaOutline(),
    });
    expect(map.source).toBe("gps");
    expect(map.cars[0]).toMatchObject({ driverNumber: 43, x: 10, y: 20, z: 3 });
    expect(outlineFromSamples([{ driverNumber: 1, x: 0, y: 0 }])).toEqual([]);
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
