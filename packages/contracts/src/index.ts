import { z } from "zod";

export const DriverStanding = z.object({
  position: z.number().nullable(),
  points: z.number(),
  wins: z.number(),
  driverId: z.string(),
  code: z.string().nullable(),
  givenName: z.string(),
  familyName: z.string(),
  constructorId: z.string(),
  constructorName: z.string(),
});

export const StandingsResponse = z.object({
  season: z.number(),
  round: z.number(),
  dataset: z.string(),
  standings: z.array(DriverStanding),
});

export const ConstructorStanding = z.object({
  position: z.number().nullable(),
  points: z.number(),
  wins: z.number(),
  constructorId: z.string(),
  constructorName: z.string(),
  nationality: z.string(),
});

export const ConstructorStandingsResponse = z.object({
  season: z.number(),
  round: z.number(),
  dataset: z.string(),
  standings: z.array(ConstructorStanding),
});

export const RaceSummary = z.object({
  season: z.number(),
  round: z.number(),
  name: z.string(),
  circuitId: z.string(),
  circuitName: z.string(),
  locality: z.string(),
  country: z.string(),
  date: z.string().nullable(),
  time: z.string().nullable(),
});

export const RacesResponse = z.object({
  season: z.number(),
  races: z.array(RaceSummary),
});

export const RaceResult = z.object({
  position: z.number().nullable(),
  positionText: z.string(),
  points: z.number(),
  driverId: z.string(),
  code: z.string().nullable(),
  driverNumber: z.number().nullable(),
  givenName: z.string(),
  familyName: z.string(),
  constructorId: z.string(),
  constructorName: z.string(),
  grid: z.number().nullable(),
  laps: z.number(),
  status: z.string(),
  timeMillis: z.number().nullable(),
});

export const ResultsResponse = z.object({
  season: z.number(),
  round: z.number(),
  raceName: z.string(),
  date: z.string().nullable(),
  results: z.array(RaceResult),
});

export const SessionResponse = z.object({
  sessionKey: z.number(),
  meetingKey: z.number(),
  year: z.number(),
  name: z.string(),
  type: z.string(),
  location: z.string(),
  country: z.string(),
  circuit: z.string(),
  dateStart: z.string().nullable(),
  dateEnd: z.string().nullable(),
});

export const TimingRow = z.object({
  position: z.number(),
  driverNumber: z.number(),
  acronym: z.string(),
  fullName: z.string(),
  teamName: z.string(),
  teamColour: z.string(),
  gapToLeader: z.string().nullable(),
  interval: z.string().nullable(),
  compound: z.string().nullable(),
  pitStops: z.number(),
  bestLap: z.number().nullable(),
});

export const TimingResponse = z.object({
  sessionKey: z.number(),
  sessionName: z.string(),
  year: z.number(),
  location: z.string(),
  circuit: z.string(),
  source: z.enum(["historical", "live"]),
  dataset: z.string(),
  asOf: z.string().nullable(),
  rows: z.array(TimingRow),
});

export const LapDriver = z.object({
  driverNumber: z.number(),
  acronym: z.string(),
  fullName: z.string(),
  teamName: z.string(),
  laps: z.number(),
  cleanLaps: z.number(),
  bestLap: z.number().nullable(),
  bestLapNumber: z.number().nullable(),
  avgCleanLap: z.number().nullable(),
  pitStops: z.number(),
  compounds: z.array(z.string()),
});

export const LapAnalysisResponse = z.object({
  sessionKey: z.number(),
  drivers: z.array(LapDriver),
});

export const PitStop = z.object({
  driverNumber: z.number(),
  acronym: z.string(),
  lapNumber: z.number(),
  laneDuration: z.number().nullable(),
  stopDuration: z.number().nullable(),
  date: z.string().nullable(),
});

export const PitsResponse = z.object({
  sessionKey: z.number(),
  stops: z.array(PitStop),
});

export const Stint = z.object({
  driverNumber: z.number(),
  stintNumber: z.number(),
  compound: z.string(),
  lapStart: z.number(),
  lapEnd: z.number(),
  tyreAgeAtStart: z.number(),
});

export const StintsResponse = z.object({
  sessionKey: z.number(),
  stints: z.array(Stint),
});

export const CompareResponse = z.object({
  sessionKey: z.number(),
  drivers: z.array(LapDriver),
  bestLapDelta: z.number().nullable(),
});

export const SessionStateResponse = z.object({
  sessionKey: z.number(),
  meetingKey: z.number(),
  year: z.number(),
  name: z.string(),
  type: z.string(),
  location: z.string(),
  country: z.string(),
  circuit: z.string(),
  source: z.enum(["historical", "live"]),
  leader: z.object({
    driverNumber: z.number(),
    acronym: z.string(),
    fullName: z.string(),
    position: z.number(),
  }).nullable(),
});

export const HealthResponse = z.object({
  ok: z.literal(true),
  source: z.string(),
});

export type StandingsResponse = z.infer<typeof StandingsResponse>;
export type ConstructorStandingsResponse = z.infer<typeof ConstructorStandingsResponse>;
export type RacesResponse = z.infer<typeof RacesResponse>;
export type ResultsResponse = z.infer<typeof ResultsResponse>;
export type SessionResponse = z.infer<typeof SessionResponse>;
export type TimingResponse = z.infer<typeof TimingResponse>;
export type LapAnalysisResponse = z.infer<typeof LapAnalysisResponse>;
export type LapDriver = z.infer<typeof LapDriver>;
export type PitsResponse = z.infer<typeof PitsResponse>;
export type StintsResponse = z.infer<typeof StintsResponse>;
export type CompareResponse = z.infer<typeof CompareResponse>;
export type SessionStateResponse = z.infer<typeof SessionStateResponse>;
