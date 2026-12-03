import type { RaceMessage, TimingRow } from "./types";

export const api = "/pitwall-api";

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${api}${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as T;
}

export function messageOf(caught: unknown) {
  return caught instanceof Error ? caught.message : "The live view is unavailable";
}

export function formatGap(value: string | null) {
  if (!value) return "—";
  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^-?\d/.test(value.trim())) return numeric.toFixed(3);
  return value;
}

export function formatLap(value: number | null) {
  if (value === null || value === undefined) return "—";
  const minutes = Math.floor(value / 60);
  const seconds = value - minutes * 60;
  return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
}

export function formatClock(value: string | null) {
  if (!value) return "--:--:--";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value.slice(11, 19) || value;
  return parsed.toISOString().slice(11, 19);
}

export function formatTemp(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}°` : `${rounded.toFixed(1)}°`;
}

export function formatWind(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function teamHex(colour: string | null | undefined) {
  if (!colour) return "#8d8d86";
  return colour.startsWith("#") ? colour : `#${colour}`;
}

export function flagKind(status: string) {
  const key = status.toUpperCase();
  if (key === "CLEAR" || key === "GREEN") return "green";
  if (key === "DOUBLE YELLOW") return "double";
  if (key === "YELLOW") return "yellow";
  if (key === "SC") return "sc";
  if (key === "VSC") return "vsc";
  if (key === "RED") return "red";
  if (key === "CHEQUERED") return "chequered";
  return "green";
}

export function flagLabel(status: string) {
  const key = status.toUpperCase();
  if (key === "DOUBLE YELLOW") return "DBL YELLOW";
  if (key === "CLEAR") return "GREEN";
  if (key === "CHEQUERED") return "CHEQUERED";
  return key || "GREEN";
}

export function mentionsDriver(message: RaceMessage, driver: Pick<TimingRow, "driverNumber" | "acronym">) {
  if (message.driverNumber === driver.driverNumber) return true;
  const text = message.message.toUpperCase();
  if (driver.acronym && text.includes(`(${driver.acronym.toUpperCase()})`)) return true;
  return new RegExp(`\\bCAR ${driver.driverNumber}\\b`).test(text);
}

export function orderedRows(rows: TimingRow[]) {
  return [...rows].sort((left, right) => left.position - right.position);
}

export function battleFor(rows: TimingRow[], driverNumber: number) {
  const ordered = orderedRows(rows);
  const index = ordered.findIndex((row) => row.driverNumber === driverNumber);
  if (index < 0) return { self: null, ahead: null, behind: null };
  return {
    self: ordered[index] ?? null,
    ahead: index > 0 ? (ordered[index - 1] ?? null) : null,
    behind: ordered[index + 1] ?? null,
  };
}

export function compareTarget(rows: TimingRow[], driverNumber: number) {
  const { ahead, behind } = battleFor(rows, driverNumber);
  return ahead?.driverNumber ?? behind?.driverNumber ?? null;
}
