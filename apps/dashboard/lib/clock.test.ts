import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessionClockView } from "./clock.ts";

const now = Date.parse("2026-12-04T13:40:00Z");

describe("session clock", () => {
  it("counts forward between extrapolated updates", () => {
    const utc = "2026-12-04T13:39:58.000Z";
    const view = sessionClockView({
      mode: "LIVE",
      asOf: utc,
      clock: { utc, extrapolating: true, status: "Started", remaining: "00:01:00" },
      now,
      receivedAt: now - 2000,
    });
    assert.equal(view.label, "LIVE");
    assert.equal(view.ticking, true);
    assert.equal(view.time, "13:40:00");
  });

  it("shows FINISHED instead of a frozen LIVE clock when the session has ended", () => {
    const utc = "2026-12-04T13:35:14.000Z";
    const view = sessionClockView({
      mode: "LIVE",
      asOf: utc,
      clock: { utc, extrapolating: false, status: "Finished", remaining: null },
      now,
      receivedAt: now,
    });
    assert.equal(view.label, "FINISHED");
    assert.equal(view.ticking, false);
    assert.equal(view.time, "13:35:14");
  });

  it("marks a live feed stale when the clock has stopped and is no longer extrapolating", () => {
    const utc = "2026-12-04T13:35:14.000Z";
    const view = sessionClockView({
      mode: "LIVE",
      asOf: utc,
      clock: { utc, extrapolating: true, status: "Started", remaining: null },
      now,
      receivedAt: now,
    });
    assert.equal(view.label, "STALE");
    assert.equal(view.ticking, false);
    assert.equal(view.time, "13:35:14");
  });

  it("leaves a historical session on its recorded time", () => {
    const view = sessionClockView({
      mode: "HISTORICAL",
      asOf: "2023-09-17T13:51:02.725Z",
      now,
      receivedAt: null,
    });
    assert.equal(view.label, "HISTORICAL");
    assert.equal(view.time, "13:51:02");
    assert.equal(view.ticking, false);
  });
});
