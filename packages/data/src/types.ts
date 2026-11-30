import type {
  CompareResponse,
  ConstructorStandingsResponse,
  LapAnalysisResponse,
  PitsResponse,
  RacesResponse,
  ResultsResponse,
  SessionResponse,
  SessionStateResponse,
  StandingsResponse,
  StintsResponse,
  TimingResponse,
} from "@pitwall/contracts";

export interface PitwallStore {
  readonly source: string;
  health(): Promise<{ ok: true; source: string }>;
  standings(season: number): Promise<StandingsResponse>;
  constructors(season: number): Promise<ConstructorStandingsResponse>;
  races(season: number): Promise<RacesResponse>;
  results(season: number, round: number): Promise<ResultsResponse>;
  currentSession(): Promise<SessionStateResponse>;
  session(sessionKey: number): Promise<SessionResponse>;
  timing(sessionKey: number): Promise<TimingResponse>;
  laps(sessionKey: number, driverNumber?: number): Promise<LapAnalysisResponse>;
  pits(sessionKey: number, driverNumber?: number): Promise<PitsResponse>;
  stints(sessionKey: number, driverNumber?: number): Promise<StintsResponse>;
  compare(sessionKey: number, driverA: number, driverB: number): Promise<CompareResponse>;
}
