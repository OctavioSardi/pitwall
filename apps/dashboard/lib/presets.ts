export const PANEL_IDS = ["timing", "track", "focus", "control", "stints", "telemetry", "standings"] as const;
export type PanelId = (typeof PANEL_IDS)[number];
export type PresetId = "race" | "telemetry" | "strategy";

export interface GridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW: number;
  minH: number;
}

export const PANEL_LABEL: Record<PanelId, string> = {
  timing: "Timing",
  track: "Track",
  focus: "Focus",
  control: "Control",
  stints: "Stints",
  telemetry: "Telemetry",
  standings: "Standings",
};

export const ROWS = 12;
export const STORAGE_KEY = "pitwall.workbench.v2";

function item(i: PanelId, x: number, y: number, w: number, h: number): GridItem {
  return { i, x, y, w, h, minW: 2, minH: 3 };
}

export interface Preset {
  id: PresetId;
  label: string;
  short: string;
  visible: PanelId[];
  layout: GridItem[];
}

export const PRESETS: Record<PresetId, Preset> = {
  race: {
    id: "race",
    label: "Race Wall",
    short: "Wall",
    visible: ["timing", "track", "focus", "stints", "telemetry", "control"],
    layout: [
      item("timing", 0, 0, 4, 12),
      { ...item("track", 4, 0, 4, 7), minH: 4 },
      item("focus", 4, 7, 4, 5),
      item("stints", 8, 0, 4, 4),
      item("telemetry", 8, 4, 4, 4),
      item("control", 8, 8, 4, 4),
      item("standings", 4, 0, 4, 6),
    ],
  },
  telemetry: {
    id: "telemetry",
    label: "Telemetry Focus",
    short: "Telemetry",
    visible: ["telemetry", "timing", "focus", "stints"],
    layout: [
      item("telemetry", 0, 0, 8, 8),
      item("timing", 8, 0, 4, 12),
      item("focus", 0, 8, 4, 4),
      item("stints", 4, 8, 4, 4),
      { ...item("track", 0, 0, 8, 8), minH: 4 },
      item("control", 0, 8, 4, 4),
      item("standings", 4, 8, 4, 4),
    ],
  },
  strategy: {
    id: "strategy",
    label: "Strategy Desk",
    short: "Strategy",
    visible: ["timing", "stints", "standings", "control", "focus"],
    layout: [
      item("timing", 0, 0, 3, 12),
      item("stints", 3, 0, 5, 8),
      item("standings", 3, 8, 5, 4),
      item("control", 8, 0, 4, 6),
      item("focus", 8, 6, 4, 6),
      item("telemetry", 3, 0, 5, 8),
      { ...item("track", 3, 0, 5, 8), minH: 4 },
    ],
  },
};

const PRIORITY: PanelId[] = ["timing", "track", "telemetry", "stints", "focus", "control", "standings"];

export function pack(ids: PanelId[]): GridItem[] {
  const ordered = PRIORITY.filter((id) => ids.includes(id));
  const slots: Array<[number, number, number, number]> =
    ordered.length <= 1
      ? [[0, 0, 12, 12]]
      : ordered.length === 2
        ? [
            [0, 0, 6, 12],
            [6, 0, 6, 12],
          ]
        : ordered.length === 3
          ? [
              [0, 0, 4, 12],
              [4, 0, 8, 6],
              [4, 6, 8, 6],
            ]
          : ordered.length === 4
            ? [
                [0, 0, 4, 12],
                [4, 0, 4, 6],
                [4, 6, 4, 6],
                [8, 0, 4, 12],
              ]
            : ordered.length === 5
              ? [
                  [0, 0, 4, 12],
                  [4, 0, 4, 5],
                  [4, 5, 4, 7],
                  [8, 0, 4, 6],
                  [8, 6, 4, 6],
                ]
              : ordered.length === 6
              ? [
                  [0, 0, 3, 12],
                  [3, 0, 3, 6],
                  [3, 6, 3, 6],
                  [6, 0, 3, 6],
                  [6, 6, 3, 6],
                  [9, 0, 3, 12],
                ]
              : [
                  [0, 0, 3, 12],
                  [3, 0, 3, 6],
                  [3, 6, 3, 6],
                  [6, 0, 3, 4],
                  [6, 4, 3, 4],
                  [6, 8, 3, 4],
                  [9, 0, 3, 12],
                ];
  return ordered.map((id, index) => {
    const slot = slots[index] ?? [0, 0, 4, 6];
    return item(id, slot[0], slot[1], slot[2], slot[3]);
  });
}

export function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const bag = new Set(left);
  return right.every((id) => bag.has(id));
}

export function layoutFor(preset: PresetId, visible: PanelId[]): GridItem[] {
  const spec = PRESETS[preset];
  if (sameIds(visible, spec.visible)) return spec.layout.filter((entry) => visible.includes(entry.i as PanelId));
  return pack(visible);
}

export function sanitize(items: GridItem[]): GridItem[] {
  return items.map((entry) => {
    const w = Math.min(12, Math.max(2, entry.w));
    const h = Math.min(ROWS, Math.max(2, entry.h));
    const x = Math.min(12 - w, Math.max(0, entry.x));
    const y = Math.min(ROWS - h, Math.max(0, entry.y));
    return { ...entry, x, y, w, h, minW: 2, minH: 2 };
  });
}

function finite(value: number, fallback: number) {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

function clampItem<T extends GridItem>(entry: T, rows = ROWS, cols = 12): T & { within: boolean } {
  const minW = Math.min(cols, Math.max(1, finite(entry.minW, 2)));
  const minH = Math.min(rows, Math.max(1, finite(entry.minH, 2)));
  const w = Math.min(cols, Math.max(minW, finite(entry.w, minW)));
  const h = Math.min(rows, Math.max(minH, finite(entry.h, minH)));
  const x = Math.min(cols - w, Math.max(0, finite(entry.x, 0)));
  const rawY = finite(entry.y, 0);
  const within = rawY >= 0 && rawY + h <= rows;
  const y = Math.min(Math.max(0, rawY), rows - h);
  return { ...entry, x, y, w, h, minW, minH, within };
}

function dropWithin<T extends GridItem>(entry: T & { within?: boolean }): T {
  const next = { ...entry };
  delete next.within;
  return next;
}

function overlaps(left: GridItem, right: GridItem) {
  return left.x < right.x + right.w && left.x + left.w > right.x && left.y < right.y + right.h && left.y + left.h > right.y;
}

function hits<T extends GridItem>(items: T[], item: GridItem) {
  return items.some((other) => other.i !== item.i && overlaps(other, item));
}

function compactUp<T extends GridItem>(items: T[], rows: number): T[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x || a.i.localeCompare(b.i));
  const placed: T[] = [];
  for (const item of sorted) {
    let y = 0;
    while (y < rows - item.h && hits(placed, { ...item, y })) y += 1;
    if (y + item.h > rows || hits(placed, { ...item, y })) y = Math.min(item.y, Math.max(0, rows - item.h));
    placed.push({ ...item, y });
  }
  return placed;
}

function nearestSlot<T extends GridItem>(placed: T[], item: GridItem, cols: number, rows: number) {
  let best: { x: number; y: number; score: number } | null = null;
  for (let y = 0; y <= rows - item.h; y += 1) {
    for (let x = 0; x <= cols - item.w; x += 1) {
      if (hits(placed, { ...item, x, y })) continue;
      const score = Math.abs(x - item.x) + Math.abs(y - item.y);
      if (!best || score < best.score || (score === best.score && (y < best.y || (y === best.y && x < best.x)))) {
        best = { x, y, score };
      }
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function shrinkInto<T extends GridItem>(placed: T[], item: T, cols: number, rows: number): T | null {
  const minW = item.minW ?? 2;
  const minH = item.minH ?? 2;
  for (let h = item.h; h >= minH; h -= 1) {
    for (let w = item.w; w >= minW; w -= 1) {
      const slot = nearestSlot(placed, { ...item, w, h }, cols, rows);
      if (slot) return { ...item, ...slot, w, h };
    }
  }
  return null;
}

/** Shorten the panel blocking the bottom of the grid so `item` keeps its size. */
function relaxBlocker<T extends GridItem>(placed: T[], item: T, rows: number): T[] | null {
  const minH = item.minH ?? 2;
  for (let h = item.h; h >= minH; h -= 1) {
    const y = rows - h;
    const candidate = { ...item, y, h };
    const blockers = placed.filter((other) => overlaps(other, candidate));
    if (blockers.length !== 1) continue;
    const blocker = blockers[0];
    if (!blocker) continue;
    const blockerH = y - blocker.y;
    if (blockerH < (blocker.minH ?? 2)) continue;
    const nextBlocker = { ...blocker, h: blockerH };
    const others = placed.map((other) => (other.i === blocker.i ? nextBlocker : other));
    if (hits(others, candidate) || hits(others.filter((other) => other.i !== blocker.i), nextBlocker)) continue;
    return compactUp([...others, candidate], rows);
  }
  return null;
}

function placeLoose<T extends GridItem>(placed: T[], item: T, cols: number, rows: number): T[] {
  const slot = nearestSlot(placed, item, cols, rows);
  if (slot) return compactUp([...placed, { ...item, x: slot.x, y: slot.y }], rows);
  const relaxed = relaxBlocker(placed, item, rows);
  if (relaxed) return relaxed;
  const shrunk = shrinkInto(placed, item, cols, rows);
  if (shrunk) return compactUp([...placed, shrunk], rows);

  let donors = placed;
  for (let attempt = 0; attempt < rows * 2; attempt += 1) {
    const opened = shrinkInto(donors, item, cols, rows);
    if (opened) return compactUp([...donors, opened], rows);
    const donor = [...donors].sort((a, b) => b.h - a.h).find((entry) => entry.h > (entry.minH ?? 2));
    if (!donor) break;
    donors = compactUp(
      donors.map((entry) => {
        if (entry.i !== donor.i) return entry;
        const h = entry.h - 1;
        return { ...entry, h, y: Math.min(entry.y, rows - h) };
      }),
      rows,
    );
  }
  const h = item.minH ?? 2;
  const w = item.minW ?? 2;
  return [
    ...placed,
    { ...item, w, h, x: Math.min(item.x, Math.max(0, cols - w)), y: Math.max(0, rows - h) },
  ];
}

/**
 * Pull a dragged layout back inside the fixed row budget.
 * Panels that still fit stay put. A panel pushed past the bottom moves into
 * a free cell, or the blocker gives up rows, so nothing is left off-screen.
 */
export function fitLayout<T extends GridItem>(items: T[], rows = ROWS, cols = 12): T[] {
  const prepared = items.map((item) => clampItem(item, rows, cols));
  const anchored: T[] = [];
  const loose: T[] = [];
  const reading = [...prepared].sort((a, b) => a.y - b.y || a.x - b.x || a.i.localeCompare(b.i));
  for (const item of reading) {
    const plain = dropWithin(item);
    if (item.within && !hits(anchored, plain)) anchored.push(plain);
    else loose.push(plain);
  }
  let placed = compactUp(anchored, rows);
  const pending = [...loose].sort((a, b) => b.w * b.h - a.w * a.h || a.y - b.y || a.x - b.x || a.i.localeCompare(b.i));
  for (const item of pending) placed = placeLoose(placed, item, cols, rows);
  const byId = new Map(placed.map((item) => [item.i, item]));
  return items.map((item) => byId.get(item.i) ?? dropWithin(clampItem(item, rows, cols)));
}

export interface PresetState {
  visible: PanelId[];
  layout: GridItem[];
}

export interface Persisted {
  preset: PresetId;
  locked: boolean;
  byPreset: Partial<Record<PresetId, PresetState>>;
}

export function loadPersisted(): Persisted | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Persisted;
    if (!parsed || !PRESETS[parsed.preset]) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePersisted(value: Persisted) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private mode and full storage both leave the in-memory layout working.
  }
}
