const base = process.env["PITWALL_API_URL"] || "http://127.0.0.1:4000";

export interface Standing {
  position: number;
  points: number;
  wins: number;
  driverId: string;
  code: string | null;
  givenName: string;
  familyName: string;
  constructorId: string;
  constructorName: string;
}

export interface RaceResult {
  position: number | null;
  points: number;
  driverId: string;
  code: string | null;
  givenName: string;
  familyName: string;
  constructorName: string;
  status: string;
}

export async function loadJson<T>(path: string): Promise<T> {
  const response = await fetch(`${base}${path}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

export const TEAM_COLORS: Record<string, string> = {
  mclaren: "#FF8000",
  ferrari: "#E8002D",
  red_bull: "#3671C6",
  mercedes: "#27F4D2",
  aston_martin: "#229971",
  alpine: "#FF87BC",
  haas: "#B6BABD",
  rb: "#6692FF",
  williams: "#64C4FF",
  sauber: "#52E252",
  alfa: "#9B0000",
  audi: "#F50537",
  cadillac: "#C4B48A",
};
