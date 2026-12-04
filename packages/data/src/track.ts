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

export function outlineFromSamples(samples: { driverNumber: number; x: number; y: number }[]): TrackPoint[] {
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
    if (pathLength(points) > pathLength(best)) best = points;
  }
  if (best.length < 8) return [];
  return simplify(best, autoEpsilon(best));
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

function autoEpsilon(points: TrackPoint[]): number {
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
  return Math.max(Math.hypot(maxX - minX, maxY - minY) * 0.004, 1e-6);
}

function simplify(points: TrackPoint[], epsilon: number): TrackPoint[] {
  if (points.length < 3) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const range = stack.pop();
    if (!range) break;
    const [start, end] = range;
    const left = points[start];
    const right = points[end];
    if (!left || !right) continue;
    let farthest = -1;
    let best = 0;
    for (let index = start + 1; index < end; index += 1) {
      const point = points[index];
      if (!point) continue;
      const distance = segmentDistance(point, left, right);
      if (distance > best) {
        best = distance;
        farthest = index;
      }
    }
    if (farthest >= 0 && best > epsilon) {
      keep[farthest] = true;
      stack.push([start, farthest], [farthest, end]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function segmentDistance(point: TrackPoint, left: TrackPoint, right: TrackPoint): number {
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(point.x - left.x, point.y - left.y);
  const t = Math.min(1, Math.max(0, ((point.x - left.x) * dx + (point.y - left.y) * dy) / (length * length)));
  return Math.hypot(point.x - (left.x + t * dx), point.y - (left.y + t * dy));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
