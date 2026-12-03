export const PANEL_IDS = ["timing", "focus", "control", "stints", "telemetry", "standings"] as const;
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
  focus: "Focus",
  control: "Control",
  stints: "Stints",
  telemetry: "Telemetry",
  standings: "Standings",
};

export const ROWS = 12;
export const STORAGE_KEY = "pitwall.workbench.v1";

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
    visible: ["timing", "focus", "control", "stints", "telemetry"],
    layout: [
      item("timing", 0, 0, 4, 12),
      item("focus", 4, 0, 4, 5),
      item("control", 4, 5, 4, 7),
      item("stints", 8, 0, 4, 6),
      item("telemetry", 8, 6, 4, 6),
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
    ],
  },
};

const PRIORITY: PanelId[] = ["timing", "telemetry", "stints", "focus", "control", "standings"];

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
              : [
                  [0, 0, 3, 12],
                  [3, 0, 3, 6],
                  [3, 6, 3, 6],
                  [6, 0, 3, 6],
                  [6, 6, 3, 6],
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
