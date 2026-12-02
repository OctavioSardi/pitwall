import type {
  CompareResponse,
  ConstructorStandingsResponse,
  LapAnalysisResponse,
  PitsResponse,
  RaceControlResponse,
  RacesResponse,
  ResultsResponse,
  SeasonsResponse,
  SessionListResponse,
  SessionResponse,
  SessionStateResponse,
  SnapshotResponse,
  StandingsResponse,
  StintsResponse,
  StrategyResponse,
  TelemetryResponse,
  TimingResponse,
  WeatherResponse,
} from "@pitwall/contracts";

export interface PitwallStore {
  readonly source: string;
  health(): Promise<{ ok: true; source: string }>;
  standings(season: number): Promise<StandingsResponse>;
  constructors(season: number): Promise<ConstructorStandingsResponse>;
  races(season: number): Promise<RacesResponse>;
  results(season: number, round: number): Promise<ResultsResponse>;
  seasons(): Promise<SeasonsResponse>;
  sessions(season: number): Promise<SessionListResponse>;
  currentSession(): Promise<SessionStateResponse>;
  session(sessionKey: number): Promise<SessionResponse>;
  timing(sessionKey: number): Promise<TimingResponse>;
  laps(sessionKey: number, driverNumber?: number): Promise<LapAnalysisResponse>;
  pits(sessionKey: number, driverNumber?: number): Promise<PitsResponse>;
  stints(sessionKey: number, driverNumber?: number): Promise<StintsResponse>;
  compare(sessionKey: number, driverA: number, driverB: number): Promise<CompareResponse>;
  raceControl(sessionKey: number): Promise<RaceControlResponse>;
  weather(sessionKey: number): Promise<WeatherResponse>;
  strategy(sessionKey: number, driverNumber?: number): Promise<StrategyResponse>;
  telemetry(sessionKey: number, driverNumber?: number, compareTo?: number): Promise<TelemetryResponse>;
  snapshot(sessionKey: number): Promise<SnapshotResponse>;
}
