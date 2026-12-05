export interface TrackPoint {
  x: number;
  y: number;
}

export interface TrackFix {
  driverNumber: number;
  x: number;
  y: number;
  z: number | null;
}

export interface TrackSlot {
  driverNumber: number;
  position: number;
  gapToLeader: string | null;
}

export interface TrackCar {
  driverNumber: number;
  x: number;
  y: number;
  z: number | null;
}

export interface TrackMap {
  outline: TrackPoint[];
  cars: TrackCar[];
  source: "gps" | "derived";
}

/** Synthetic lap used by the committed telemetry fixture (metres, local plane). */
export function marinaOutline(steps = 96): TrackPoint[] {
  const points: TrackPoint[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    points.push({ x: round(Math.cos(angle) * 900), y: round(Math.sin(angle) * 420) });
  }
  return points;
}

export interface TimedSample {
  x: number;
  y: number;
  dateMs: number;
}

/**
 * One clean lap from a time-ordered trace. Large jumps (pit lane, a missed
 * packet, a car returning to the garage) start a new segment so they are not
 * drawn as a chord across the circuit. The points of the lap are kept; a
 * simplifying pass was collapsing Yas Marina's corners into long straights.
 */
export function cleanLapOutline(samples: TimedSample[]): TrackPoint[] {
  const ordered = samples
    .filter((sample) => Number.isFinite(sample.x) && Number.isFinite(sample.y) && Number.isFinite(sample.dateMs))
    .sort((left, right) => left.dateMs - right.dateMs);
  const segments = splitSegments(ordered);
  let best: TimedSample[] = [];
  let bestScore = -1;
  for (const segment of segments) {
    const lap = firstClosedLap(segment);
    const score = lap ? 1_000_000 + lap.length : 0;
    if (score > bestScore) {
      bestScore = score;
      best = lap ?? [];
    }
  }
  if (best.length < 12) {
    const longest = segments.reduce((left, right) => (left.length >= right.length ? left : right), [] as TimedSample[]);
    if (longest.length >= 12) best = longest;
  }
  return best.map((point) => ({ x: round(point.x), y: round(point.y) }));
}

/** Closed laps outrank open traces. Denser laps outrank thinner ones. */
export function lapQuality(points: TrackPoint[]): number {
  if (points.length < 2) return 0;
  const diag = boundingDiagonal(points);
  const start = points[0];
  const end = points[points.length - 1];
  const closed = Boolean(start && end && diag > 0 && Math.hypot(end.x - start.x, end.y - start.y) <= diag * 0.06);
  return (closed ? 1_000_000 : 0) + points.length;
}

export function outlineFromSamples(samples: { driverNumber: number; x: number; y: number; dateMs?: number }[]): TrackPoint[] {
  const timed = samples.filter((sample) => sample.dateMs != null);
  if (timed.length) {
    const grouped = new Map<number, TimedSample[]>();
    for (const sample of timed) {
      const list = grouped.get(sample.driverNumber);
      const point = { x: sample.x, y: sample.y, dateMs: sample.dateMs ?? 0 };
      if (list) list.push(point);
      else grouped.set(sample.driverNumber, [point]);
    }
    let best: TrackPoint[] = [];
    for (const points of grouped.values()) {
      const lap = cleanLapOutline(points);
      if (lapQuality(lap) > lapQuality(best)) best = lap;
    }
    return best;
  }
  const grouped = new Map<number, TrackPoint[]>();
  for (const sample of samples) {
    if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y)) continue;
    const list = grouped.get(sample.driverNumber);
    const point = { x: sample.x, y: sample.y };
    if (list) list.push(point);
    else grouped.set(sample.driverNumber, [point]);
  }
  let best: TrackPoint[] = [];
  for (const points of grouped.values()) {
    if (points.length > best.length) best = points;
  }
  return best.length >= 8 ? best : [];
}

export function buildTrackMap(input: {
  samples?: { driverNumber: number; x: number; y: number }[];
  fixes?: TrackFix[];
  rows: TrackSlot[];
  fallbackOutline?: TrackPoint[];
}): TrackMap {
  const fixes = (input.fixes ?? []).filter((fix) => Number.isFinite(fix.x) && Number.isFinite(fix.y));
  const traced = outlineFromSamples(input.samples ?? []);
  const outline = traced.length >= 8 ? traced : input.fallbackOutline && input.fallbackOutline.length >= 8 ? input.fallbackOutline : traced;
  const byNumber = new Map(fixes.map((fix) => [fix.driverNumber, fix]));
  const cars: TrackCar[] = [];
  const seen = new Set<number>();
  const length = pathLength(outline);
  for (const row of [...input.rows].sort((left, right) => left.position - right.position || left.driverNumber - right.driverNumber)) {
    seen.add(row.driverNumber);
    const fix = byNumber.get(row.driverNumber);
    if (fix) {
      cars.push({ driverNumber: row.driverNumber, x: round(fix.x), y: round(fix.y), z: fix.z });
      continue;
    }
    if (length <= 0) continue;
    const along = Math.max(0, length - gapMetres(row, length, input.rows.length));
    const point = pointAlong(outline, along);
    cars.push({ driverNumber: row.driverNumber, x: round(point.x), y: round(point.y), z: null });
  }
  for (const fix of fixes) {
    if (seen.has(fix.driverNumber)) continue;
    cars.push({ driverNumber: fix.driverNumber, x: round(fix.x), y: round(fix.y), z: fix.z });
  }
  return { outline, cars, source: fixes.length ? "gps" : "derived" };
}

function gapMetres(row: TrackSlot, lapMetres: number, field: number): number {
  const text = (row.gapToLeader ?? "").trim();
  const laps = text.match(/(\d+(?:\.\d+)?)\s*lap/i);
  if (laps) return Number(laps[1]) * lapMetres;
  const seconds = Number(text.replace(/^\+/, ""));
  if (Number.isFinite(seconds) && text !== "") return Math.max(0, seconds) * (lapMetres / 95);
  return Math.max(0, row.position - 1) * (lapMetres / Math.max(field, 1));
}

function pathLength(points: TrackPoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (!previous || !point) continue;
    total += Math.hypot(point.x - previous.x, point.y - previous.y);
  }
  return total;
}

function pointAlong(points: TrackPoint[], distance: number): TrackPoint {
  const first = points[0] ?? { x: 0, y: 0 };
  let remaining = distance;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (!previous || !point) continue;
    const span = Math.hypot(point.x - previous.x, point.y - previous.y);
    if (remaining <= span || index === points.length - 1) {
      const blend = span === 0 ? 0 : Math.min(1, remaining / span);
      return { x: previous.x + (point.x - previous.x) * blend, y: previous.y + (point.y - previous.y) * blend };
    }
    remaining -= span;
  }
  return first;
}

function splitSegments(points: TimedSample[]): TimedSample[][] {
  if (!points.length) return [];
  const steps: number[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (!previous || !point) continue;
    const step = Math.hypot(point.x - previous.x, point.y - previous.y);
    if (step > 0) steps.push(step);
  }
  steps.sort((left, right) => left - right);
  const median = steps[Math.floor(steps.length / 2)] ?? 1;
  const jump = Math.max(median * 20, boundingDiagonal(points) * 0.12);
  const segments: TimedSample[][] = [];
  let current: TimedSample[] = [];
  const first = points[0];
  if (first) current.push(first);
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (!previous || !point) continue;
    const step = Math.hypot(point.x - previous.x, point.y - previous.y);
    const gap = point.dateMs - previous.dateMs;
    if (step > jump || gap > 5000) {
      if (current.length) segments.push(current);
      current = [point];
    } else current.push(point);
  }
  if (current.length) segments.push(current);
  return segments;
}

function firstClosedLap(points: TimedSample[]): TimedSample[] | null {
  if (points.length < 30) return null;
  const diag = boundingDiagonal(points);
  const origin = points[0];
  if (!origin || diag <= 0) return null;
  const near = diag * 0.04;
  const minTravel = diag * 1.5;
  let travel = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (!previous || !point) continue;
    travel += Math.hypot(point.x - previous.x, point.y - previous.y);
    if (travel < minTravel) continue;
    if (Math.hypot(point.x - origin.x, point.y - origin.y) <= near) return points.slice(0, index + 1);
  }
  return null;
}

function boundingDiagonal(points: { x: number; y: number }[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return 0;
  return Math.hypot(maxX - minX, maxY - minY);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
