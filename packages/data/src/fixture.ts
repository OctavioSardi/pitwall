import { readFileSync } from "node:fs";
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
import { NotFoundError } from "./errors.js";
import type { PitwallStore } from "./types.js";

interface Catalog {
  standings: Record<string, StandingsResponse>;
  constructors: Record<string, ConstructorStandingsResponse>;
  races: Record<string, RacesResponse>;
  results: Record<string, ResultsResponse>;
  sessions: Record<
    string,
    {
      session: SessionResponse;
      timing: TimingResponse;
      laps: LapAnalysisResponse;
      pits: PitsResponse;
      stints: StintsResponse;
    }
  >;
}

export class FixtureStore implements PitwallStore {
  readonly source = "fixture";
  private readonly catalog: Catalog;

  constructor(catalogPath: string) {
    this.catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as Catalog;
  }

  async health() {
    return { ok: true as const, source: this.source };
  }

  async standings(season: number) {
    return required(this.catalog.standings[String(season)], `No standings for ${season}`);
  }

  async constructors(season: number) {
    return required(this.catalog.constructors[String(season)], `No constructor standings for ${season}`);
  }

  async races(season: number) {
    return required(this.catalog.races[String(season)], `No races for ${season}`);
  }

  async results(season: number, round: number) {
    return required(this.catalog.results[`${season}-${round}`], `No results for ${season} round ${round}`);
  }

  async currentSession() {
    const key = String(Math.max(...Object.keys(this.catalog.sessions).map(Number)));
    return this.sessionState(Number(key));
  }

  async session(sessionKey: number) {
    return this.bundle(sessionKey).session;
  }

  async timing(sessionKey: number) {
    return this.bundle(sessionKey).timing;
  }

  async laps(sessionKey: number, driverNumber?: number) {
    const laps = this.bundle(sessionKey).laps;
    if (driverNumber === undefined) return laps;
    return {
      sessionKey,
      drivers: laps.drivers.filter((driver) => driver.driverNumber === driverNumber),
    };
  }

  async pits(sessionKey: number, driverNumber?: number) {
    const pits = this.bundle(sessionKey).pits;
    if (driverNumber === undefined) return pits;
    return { sessionKey, stops: pits.stops.filter((stop) => stop.driverNumber === driverNumber) };
  }

  async stints(sessionKey: number, driverNumber?: number) {
    const stints = this.bundle(sessionKey).stints;
    if (driverNumber === undefined) return stints;
    return {
      sessionKey,
      stints: stints.stints.filter((stint) => stint.driverNumber === driverNumber),
    };
  }

  async compare(sessionKey: number, driverA: number, driverB: number): Promise<CompareResponse> {
    const laps = this.bundle(sessionKey).laps;
    const drivers = [driverA, driverB].map((number) => {
      const driver = laps.drivers.find((row) => row.driverNumber === number);
      if (!driver) throw new NotFoundError(`Driver ${number} has no laps in session ${sessionKey}`);
      return driver;
    });
    const [first, second] = drivers;
    const bestLapDelta =
      first?.bestLap != null && second?.bestLap != null
        ? Math.round((second.bestLap - first.bestLap) * 1000) / 1000
        : null;
    return { sessionKey, drivers, bestLapDelta };
  }

  private bundle(sessionKey: number) {
    return required(this.catalog.sessions[String(sessionKey)], `No session ${sessionKey}`);
  }

  private async sessionState(sessionKey: number): Promise<SessionStateResponse> {
    const bundle = this.bundle(sessionKey);
    const leader = bundle.timing.rows[0];
    return {
      ...bundle.session,
      source: bundle.timing.source,
      leader: leader
        ? {
            driverNumber: leader.driverNumber,
            acronym: leader.acronym,
            fullName: leader.fullName,
            position: leader.position,
          }
        : null,
    };
  }
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new NotFoundError(message);
  return value;
}
