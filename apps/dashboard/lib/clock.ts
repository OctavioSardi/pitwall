export interface SessionClock {
  utc: string | null;
  extrapolating: boolean;
  status: string | null;
  remaining: string | null;
}

export interface ClockView {
  label: string;
  time: string;
  tone: string;
  ticking: boolean;
}

const FINISHED = new Set(["FINISHED", "FINALISED", "FINALIZED", "ENDS", "INACTIVE", "ABORTED"]);

export function isFinishedStatus(status: string | null | undefined): boolean {
  return FINISHED.has((status ?? "").trim().toUpperCase());
}

/**
 * The header clock. While ExtrapolatedClock is running, count forward from the
 * last Utc using local time. A finished session, or a live feed whose clock
 * has stopped moving, must not keep a frozen LIVE badge.
 */
export function sessionClockView(input: {
  mode: string;
  asOf: string | null;
  clock?: SessionClock | null;
  now: number;
  receivedAt: number | null;
}): ClockView {
  const utcMs = millis(input.clock?.utc);
  const asOfMs = millis(input.asOf);
  const anchor = utcMs ?? asOfMs;
  if (isFinishedStatus(input.clock?.status)) {
    return { label: "FINISHED", time: formatClockMs(anchor), tone: "finished", ticking: false };
  }
  const fresh = utcMs != null && Math.abs(input.now - utcMs) <= 15_000;
  if (input.clock?.extrapolating && fresh && input.receivedAt != null && utcMs != null) {
    return { label: "LIVE", time: formatClockMs(utcMs + (input.now - input.receivedAt)), tone: "live", ticking: true };
  }
  const age = anchor == null ? Infinity : input.now - anchor;
  if (input.mode === "LIVE" && age > 20_000) {
    return { label: "STALE", time: formatClockMs(anchor), tone: "stale", ticking: false };
  }
  const label = input.mode || "HISTORICAL";
  return { label, time: formatClockMs(anchor), tone: label.toLowerCase(), ticking: label === "LIVE" || label === "REPLAY" };
}

function millis(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function formatClockMs(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "--:--:--";
  return new Date(value).toISOString().slice(11, 19);
}
