import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { trackFrame } from "./track-frame.ts";

describe("track frame", () => {
  it("uses the same scale on both axes", () => {
    const frame = trackFrame([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 0, y: 100 },
    ]);
    const origin = frame.project({ x: 0, y: 0 });
    const east = frame.project({ x: 200, y: 0 });
    const north = frame.project({ x: 0, y: 100 });
    const dx = Math.hypot(east.x - origin.x, east.y - origin.y);
    const dy = Math.hypot(north.x - origin.x, north.y - origin.y);
    assert.ok(Math.abs(dx / dy - 2) < 0.001);
  });
});
