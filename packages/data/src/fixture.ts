import { readFileSync } from "node:fs";
import path from "node:path";
import type {
  CompareResponse,
  ConstructorStandingsResponse,
  LapAnalysisResponse,
  PitsResponse,
  RaceControlMessage,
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
  TelemetrySample,
  TimingResponse,
  WeatherResponse,
  WeatherSample,
} from "@pitwall/contracts";
import { NotFoundError } from "./errors.js";
import { latestWeather, trackBanner } from "./live.js";
import { pickTelemetryDrivers } from "./telemetry.js";
import { rankTimingRows } from "./timing-order.js";
import { buildTrackMap, marinaOutline } from "./track.js";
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

interface SeasonFile {
  season: number;
  standings: StandingsResponse;
  constructors: ConstructorStandingsResponse;
  races: RacesResponse;
  results: Record<string, ResultsResponse>;
  sessions: SessionResponse[];
}

interface LiveFile {
  [sessionKey: string]: {
    raceControl: RaceControlMessage[];
    weather: WeatherSample[];
    telemetry: Record<string, TelemetrySample[]>;
  };
}

const CURRENT_SEASON = Number(process.env.PITWALL_SEASON ?? 2026);

export class FixtureStore implements PitwallStore {
  readonly source = "fixture";
  private readonly catalog: Catalog;
  private readonly seasonFile: SeasonFile | null;
  private readonly liveFile: LiveFile;

  constructor(catalogPath: string) {
    this.catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as Catalog;
    const directory = path.dirname(catalogPath);
    this.seasonFile = readOptional<SeasonFile>(path.join(directory, "season_2026.json"));
    this.liveFile = readOptional<LiveFile>(path.join(directory, "live_context.json")) ?? {};
  }

  async health() {
    return { ok: true as const, source: this.source };
  }

  async standings(season: number) {
    if (season === this.seasonFile?.season) return this.seasonFile.standings;
    return required(this.catalog.standings[String(season)], `No standings for ${season}`);
  }

  async constructors(season: number) {
    if (season === this.seasonFile?.season) return this.seasonFile.constructors;
    return required(this.catalog.constructors[String(season)], `No constructor standings for ${season}`);
  }

  async races(season: number) {
    if (season === this.seasonFile?.season) return this.seasonFile.races;
    return required(this.catalog.races[String(season)], `No races for ${season}`);
  }

  async results(season: number, round: number) {
    const fromSeason = this.seasonFile?.results[`${season}-${round}`];
    if (fromSeason) return fromSeason;
    return required(this.catalog.results[`${season}-${round}`], `No results for ${season} round ${round}`);
  }

  async seasons(): Promise<SeasonsResponse> {
    const years = new Set<number>([CURRENT_SEASON]);
    for (const season of Object.keys(this.catalog.races)) years.add(Number(season));
    for (const bundle of Object.values(this.catalog.sessions)) years.add(bundle.session.year);
    if (this.seasonFile) years.add(this.seasonFile.season);
    return { currentSeason: CURRENT_SEASON, seasons: [...years].sort((left, right) => right - left) };
  }

  async sessions(season: number): Promise<SessionListResponse> {
    const fromCatalog = Object.values(this.catalog.sessions)
      .map((bundle) => bundle.session)
      .filter((session) => session.year === season);
    const fromSeason = this.seasonFile?.season === season ? this.seasonFile.sessions : [];
    const seen = new Set<number>();
    const sessions = [...fromSeason, ...fromCatalog].filter((session) => {
      if (seen.has(session.sessionKey)) return false;
      seen.add(session.sessionKey);
      return true;
    });
    return { season, sessions };
  }

  async currentSession() {
    const bundles = Object.values(this.catalog.sessions);
    const withRows = bundles.filter((bundle) => bundle.timing.rows.length > 0);
    const pool = (withRows.length ? withRows : bundles).slice().sort((left, right) => {
      const leftMs = Date.parse(left.session.dateStart ?? "") || 0;
      const rightMs = Date.parse(right.session.dateStart ?? "") || 0;
      if (leftMs !== rightMs) return rightMs - leftMs;
      return right.session.sessionKey - left.session.sessionKey;
    });
    const best = pool[0];
    if (!best) throw new NotFoundError("No OpenF1 sessions loaded");
    return this.sessionState(best.session.sessionKey);
  }

  async session(sessionKey: number) {
    return this.findSession(sessionKey);
  }

  async timing(sessionKey: number) {
    const bundle = this.catalog.sessions[String(sessionKey)];
    if (bundle) {
      return { ...bundle.timing, rows: rankTimingRows(bundle.timing.rows, bundle.timing.sessionName) };
    }
    const session = this.findSession(sessionKey);
    return {
      sessionKey,
      sessionName: session.name,
      year: session.year,
      location: session.location,
      circuit: session.circuit,
      source: "historical" as const,
      mode: "HISTORICAL" as const,
      dataset: this.source,
      asOf: session.dateStart,
      rows: [],
    };
  }

  async laps(sessionKey: number, driverNumber?: number) {
    const bundle = this.catalog.sessions[String(sessionKey)];
    if (!bundle) {
      this.findSession(sessionKey);
      return { sessionKey, drivers: [] };
    }
    if (driverNumber === undefined) return bundle.laps;
    return {
      sessionKey,
      drivers: bundle.laps.drivers.filter((driver) => driver.driverNumber === driverNumber),
    };
  }

  async pits(sessionKey: number, driverNumber?: number) {
    const bundle = this.catalog.sessions[String(sessionKey)];
    if (!bundle) {
      this.findSession(sessionKey);
      return { sessionKey, stops: [] };
    }
    if (driverNumber === undefined) return bundle.pits;
    return { sessionKey, stops: bundle.pits.stops.filter((stop) => stop.driverNumber === driverNumber) };
  }

  async stints(sessionKey: number, driverNumber?: number) {
    const bundle = this.catalog.sessions[String(sessionKey)];
    if (!bundle) {
      this.findSession(sessionKey);
      return { sessionKey, stints: [] };
    }
    if (driverNumber === undefined) return bundle.stints;
    return {
      sessionKey,
      stints: bundle.stints.stints.filter((stint) => stint.driverNumber === driverNumber),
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

  async raceControl(sessionKey: number): Promise<RaceControlResponse> {
    this.findSession(sessionKey);
    const messages = this.liveFile[String(sessionKey)]?.raceControl ?? [];
    const banner = trackBanner(messages);
    return { sessionKey, ...banner, messages };
  }

  async weather(sessionKey: number): Promise<WeatherResponse> {
    this.findSession(sessionKey);
    const samples = this.liveFile[String(sessionKey)]?.weather ?? [];
    return { sessionKey, samples, latest: latestWeather(samples) };
  }

  async strategy(sessionKey: number, driverNumber?: number): Promise<StrategyResponse> {
    const [stints, laps] = await Promise.all([this.stints(sessionKey, driverNumber), this.laps(sessionKey)]);
    const grouped = new Map<number, StrategyResponse["drivers"][number]>();
    for (const lap of laps.drivers) {
      if (driverNumber !== undefined && lap.driverNumber !== driverNumber) continue;
      grouped.set(lap.driverNumber, {
        driverNumber: lap.driverNumber,
        acronym: lap.acronym,
        fullName: lap.fullName,
        teamName: lap.teamName,
        teamColour: "",
        pitStops: lap.pitStops,
        stints: [],
      });
    }
    const timing = await this.timing(sessionKey);
    for (const row of timing.rows) {
      const driver = grouped.get(row.driverNumber);
      if (driver) driver.teamColour = row.teamColour;
    }
    for (const stint of stints.stints) {
      const driver = grouped.get(stint.driverNumber);
      if (!driver) continue;
      driver.stints.push({ ...stint, stintLaps: stint.lapEnd - stint.lapStart + 1 });
    }
    return { sessionKey, drivers: [...grouped.values()] };
  }

  async telemetry(sessionKey: number, driverNumber?: number, compareTo?: number): Promise<TelemetryResponse> {
    this.findSession(sessionKey);
    const wanted = [driverNumber, compareTo].filter((value): value is number => value !== undefined);
    const stored = this.liveFile[String(sessionKey)]?.telemetry ?? {};
    const timing = await this.timing(sessionKey);
    const numbers = wanted.length
      ? wanted
      : pickTelemetryDrivers(timing.rows, (number) => stored[String(number)]?.length ?? 0);
    return {
      sessionKey,
      drivers: numbers.map((number) => ({
        driverNumber: number,
        acronym: timing.rows.find((row) => row.driverNumber === number)?.acronym ?? "",
        teamColour: timing.rows.find((row) => row.driverNumber === number)?.teamColour ?? "",
        samples: stored[String(number)] ?? [],
      })),
    };
  }

  async snapshot(sessionKey: number): Promise<SnapshotResponse> {
    const [timing, raceControl, weather] = await Promise.all([
      this.timing(sessionKey),
      this.raceControl(sessionKey),
      this.weather(sessionKey),
    ]);
    const track = buildTrackMap({
      rows: timing.rows.map((row) => ({
        driverNumber: row.driverNumber,
        position: row.position,
        gapToLeader: row.gapToLeader,
      })),
      fallbackOutline: marinaOutline(),
    });
    return { sessionKey, mode: timing.mode, asOf: timing.asOf, timing, raceControl, weather, track };
  }

  private findSession(sessionKey: number): SessionResponse {
    const bundled = this.catalog.sessions[String(sessionKey)]?.session;
    if (bundled) return bundled;
    const seasonSession = this.seasonFile?.sessions.find((session) => session.sessionKey === sessionKey);
    if (seasonSession) return seasonSession;
    throw new NotFoundError(`No session ${sessionKey}`);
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
      mode: bundle.timing.mode,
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

function readOptional<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}
