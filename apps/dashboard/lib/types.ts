export interface TimingRow {
  position: number;
  driverNumber: number;
  acronym: string;
  fullName: string;
  teamName: string;
  teamColour: string;
  gapToLeader: string | null;
  interval: string | null;
  compound: string | null;
  pitStops: number;
  bestLap: number | null;
  lastLap: number | null;
  stintLap: number | null;
}

export interface Timing {
  sessionKey: number;
  sessionName: string;
  year: number;
  location: string;
  circuit: string;
  mode: "LIVE" | "REPLAY" | "HISTORICAL";
  asOf: string | null;
  clock?: {
    utc: string | null;
    extrapolating: boolean;
    status: string | null;
    remaining: string | null;
  } | null;
  rows: TimingRow[];
}

export interface SessionOption {
  sessionKey: number;
  name: string;
  type: string;
  location: string;
  circuit: string;
  year: number;
  dateStart: string | null;
}

export interface RaceMessage {
  date: string | null;
  driverNumber: number | null;
  lapNumber: number | null;
  category: string;
  flag: string | null;
  scope: string | null;
  sector: number | null;
  message: string;
}

export interface TrackPoint {
  x: number;
  y: number;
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

export interface Snapshot {
  mode: Timing["mode"];
  asOf: string | null;
  timing: Timing;
  track: TrackMap;
  raceControl: {
    trackStatus: string;
    trackMessage: string | null;
    sector: number | null;
    messages: RaceMessage[];
  };
  weather: {
    latest: {
      airTemperature: number | null;
      trackTemperature: number | null;
      humidity: number | null;
      rainfall: number | null;
      windSpeed: number | null;
      windDirection: number | null;
    } | null;
  };
}

export interface StrategyStint {
  compound: string;
  lapStart: number;
  lapEnd: number;
  stintLaps: number;
}

export interface StrategyDriver {
  driverNumber: number;
  acronym: string;
  teamColour: string;
  pitStops: number;
  stints: StrategyStint[];
}

export interface TelemetrySample {
  distance: number | null;
  speed: number | null;
  throttle: number | null;
  brake: number | null;
  gear: number | null;
  rpm: number | null;
  drs: number | null;
}

export interface TelemetryDriver {
  driverNumber: number;
  acronym: string;
  teamColour: string;
  samples: TelemetrySample[];
}

export interface StandingRow {
  position: number | null;
  points: number;
  wins: number;
  driverId: string;
  code: string | null;
  givenName: string;
  familyName: string;
  constructorId: string;
  constructorName: string;
}

export interface RaceResultRow {
  position: number | null;
  points: number;
  code: string | null;
  familyName: string;
  constructorId: string;
  status: string;
  driverId: string;
}
