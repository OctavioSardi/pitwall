import { createClient, type ClickHouseClient } from "@clickhouse/client";
import type {
  CompareResponse,
  ConstructorStandingsResponse,
  LapAnalysisResponse,
  LapDriver,
  PitsResponse,
  RaceControlMessage,
  RaceControlResponse,
  RacesResponse,
  SeasonsResponse,
  SessionListResponse,
  SnapshotResponse,
  StrategyResponse,
  TelemetryResponse,
  WeatherResponse,
  WeatherSample,
  ResultsResponse,
  SessionResponse,
  SessionStateResponse,
  StandingsResponse,
  StintsResponse,
  TimingResponse,
} from "@pitwall/contracts";
import { NotFoundError } from "./errors.js";
import { latestWeather, trackBanner } from "./live.js";
import { pickCurrentSession, type SessionCandidate } from "./session.js";
import { fillMissingDistance, pickTelemetryDrivers, thinSamples } from "./telemetry.js";
import { rankTimingRows } from "./timing-order.js";
import { buildTrackMap, cleanLapOutline, lapQuality, type TrackFix, type TrackPoint } from "./track.js";
import type { PitwallStore } from "./types.js";

export interface ClickHouseConfig {
  url: string;
  username: string;
  password: string;
  database: string;
}

interface DriverRow {
  driver_number: number;
  name_acronym: string;
  full_name: string;
  team_name: string;
  team_colour: string;
}

export class ClickHouseStore implements PitwallStore {
  readonly source = "clickhouse";
  private readonly client: ClickHouseClient;
  private readonly timingCache = new Map<number, { at: number; value?: TimingResponse; pending?: Promise<TimingResponse> }>();
  private readonly outlineCache = new Map<number, { at: number; outline: TrackPoint[] }>();
  private readonly bestOutline = new Map<number, TrackPoint[]>();

  constructor(config: ClickHouseConfig) {
    this.client = createClient({
      url: config.url,
      username: config.username,
      password: config.password,
      database: config.database,
    });
  }

  async health() {
    await this.query("SELECT 1 AS ok");
    return { ok: true as const, source: this.source };
  }

  async standings(season: number): Promise<StandingsResponse> {
    const fromMart = await this.tryQuery<Record<string, unknown>>(
      `SELECT season, round, position, points, wins, driver_id, driver_code, given_name, family_name,
              constructor_id, constructor_name
       FROM mart_driver_championship
       WHERE season = {season:UInt16}
       ORDER BY position`,
      { season },
    );
    const rows =
      fromMart ??
      (await this.query<Record<string, unknown>>(
        `SELECT season, round, position, points, wins, driver_id, driver_code, given_name, family_name,
                constructor_id, constructor_name
         FROM driver_standings FINAL
         WHERE season = {season:UInt16}
           AND round = (SELECT max(round) FROM driver_standings FINAL WHERE season = {season:UInt16})
         ORDER BY position`,
        { season },
      ));
    if (!rows.length) throw new NotFoundError(`No standings for ${season}`);
    return {
      season,
      round: num(rows[0]?.round),
      dataset: fromMart ? "mart" : "raw",
      standings: rows.map((row) => ({
        position: numOrNull(row.position),
        points: num(row.points),
        wins: num(row.wins),
        driverId: String(row.driver_id),
        code: textOrNull(row.driver_code),
        givenName: String(row.given_name),
        familyName: String(row.family_name),
        constructorId: String(row.constructor_id),
        constructorName: String(row.constructor_name),
      })),
    };
  }

  async constructors(season: number): Promise<ConstructorStandingsResponse> {
    const fromMart = await this.tryQuery<Record<string, unknown>>(
      `SELECT season, round, position, points, wins, constructor_id, constructor_name, nationality
       FROM mart_constructor_championship
       WHERE season = {season:UInt16}
       ORDER BY position`,
      { season },
    );
    const rows =
      fromMart ??
      (await this.query<Record<string, unknown>>(
        `SELECT season, round, position, points, wins, constructor_id, constructor_name, nationality
         FROM constructor_standings FINAL
         WHERE season = {season:UInt16}
           AND round = (SELECT max(round) FROM constructor_standings FINAL WHERE season = {season:UInt16})
         ORDER BY position`,
        { season },
      ));
    if (!rows.length) throw new NotFoundError(`No constructor standings for ${season}`);
    return {
      season,
      round: num(rows[0]?.round),
      dataset: fromMart ? "mart" : "raw",
      standings: rows.map((row) => ({
        position: numOrNull(row.position),
        points: num(row.points),
        wins: num(row.wins),
        constructorId: String(row.constructor_id),
        constructorName: String(row.constructor_name),
        nationality: String(row.nationality ?? ""),
      })),
    };
  }

  async races(season: number): Promise<RacesResponse> {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT season, round, race_name, circuit_id, circuit_name, locality, country,
              toString(date) AS date, race_time
       FROM races FINAL
       WHERE season = {season:UInt16}
       ORDER BY round`,
      { season },
    );
    if (!rows.length) throw new NotFoundError(`No races for ${season}`);
    return {
      season,
      races: rows.map((row) => ({
        season: num(row.season),
        round: num(row.round),
        name: String(row.race_name),
        circuitId: String(row.circuit_id),
        circuitName: String(row.circuit_name),
        locality: String(row.locality),
        country: String(row.country),
        date: textOrNull(row.date),
        time: textOrNull(row.race_time),
      })),
    };
  }

  async results(season: number, round: number): Promise<ResultsResponse> {
    const fromMart = await this.tryQuery<Record<string, unknown>>(
      `SELECT position, position_text, points, driver_id, driver_code, driver_number, given_name,
              family_name, constructor_id, constructor_name, grid, laps, status, time_millis
       FROM mart_race_results
       WHERE season = {season:UInt16} AND round = {round:UInt8}
       ORDER BY position`,
      { season, round },
    );
    const rows =
      fromMart ??
      (await this.query<Record<string, unknown>>(
        `SELECT position, position_text, points, driver_id, driver_code, driver_number, given_name,
                family_name, constructor_id, constructor_name, grid, laps, status, time_millis
         FROM race_results FINAL
         WHERE season = {season:UInt16} AND round = {round:UInt8}
         ORDER BY position`,
        { season, round },
      ));
    if (!rows.length) throw new NotFoundError(`No results for ${season} round ${round}`);
    const race = await this.query<Record<string, unknown>>(
      `SELECT race_name, toString(date) AS date FROM races FINAL
       WHERE season = {season:UInt16} AND round = {round:UInt8}`,
      { season, round },
    );
    return {
      season,
      round,
      raceName: String(race[0]?.race_name ?? ""),
      date: textOrNull(race[0]?.date),
      results: rows.map((row) => ({
        position: numOrNull(row.position),
        positionText: String(row.position_text ?? ""),
        points: num(row.points),
        driverId: String(row.driver_id),
        code: textOrNull(row.driver_code),
        driverNumber: numOrNull(row.driver_number),
        givenName: String(row.given_name),
        familyName: String(row.family_name),
        constructorId: String(row.constructor_id),
        constructorName: String(row.constructor_name),
        grid: numOrNull(row.grid),
        laps: num(row.laps),
        status: String(row.status ?? ""),
        timeMillis: numOrNull(row.time_millis),
      })),
    };
  }

  async currentSession(): Promise<SessionStateResponse> {
    const rows = await this.query<{ session_key: number; live: number; latest_ms: number }>(
      `SELECT session_key, max(live) AS live, toUnixTimestamp64Milli(max(ts)) AS latest_ms
       FROM (
         SELECT session_key, 1 AS live, updated_at AS ts
         FROM live_feed FINAL
         WHERE mode IN ('signalr', 'mqtt', 'poll')
           AND updated_at >= now() - INTERVAL 12 HOUR
         UNION ALL
         SELECT session_key, 0 AS live, max(date) AS ts FROM live_messages GROUP BY session_key
         UNION ALL
         SELECT session_key, 0 AS live, max(date) AS ts FROM openf1_positions GROUP BY session_key
         UNION ALL
         SELECT session_key, 0 AS live, max(date_start) AS ts
         FROM openf1_laps
         WHERE date_start IS NOT NULL
         GROUP BY session_key
         UNION ALL
         SELECT session_key, 0 AS live, max(date) AS ts FROM car_telemetry GROUP BY session_key
         UNION ALL
         SELECT session_key, 0 AS live, max(date) AS ts FROM live_timing_state GROUP BY session_key
       )
       GROUP BY session_key`,
    );
    const candidates: SessionCandidate[] = rows.map((row) => ({
      sessionKey: num(row.session_key),
      live: num(row.live) === 1,
      latestMs: num(row.latest_ms),
    }));
    const sessionKey = pickCurrentSession(candidates);
    if (sessionKey) return this.sessionState(sessionKey);
    const fallback = await this.query<{ session_key: number }>(
      `SELECT session_key FROM openf1_sessions FINAL
       ORDER BY date_start DESC, session_key DESC
       LIMIT 1`,
    );
    const key = num(fallback[0]?.session_key);
    if (!key) throw new NotFoundError("No OpenF1 sessions loaded");
    return this.sessionState(key);
  }

  async session(sessionKey: number) {
    return this.loadSession(sessionKey);
  }

  async timing(sessionKey: number): Promise<TimingResponse> {
    const cached = this.timingCache.get(sessionKey);
    const now = Date.now();
    if (cached?.value && now - cached.at < 250) return cached.value;
    if (cached?.pending) return cached.pending;
    const pending = this.loadTiming(sessionKey);
    this.timingCache.set(sessionKey, { at: now, pending });
    try {
      const value = await pending;
      this.timingCache.set(sessionKey, { at: Date.now(), value });
      return value;
    } catch (error) {
      this.timingCache.delete(sessionKey);
      throw error;
    }
  }

  private async loadTiming(sessionKey: number): Promise<TimingResponse> {
    const [session, drivers, liveProbe, compounds, stops, bestLaps, lastLaps, stintLaps, clock] = await Promise.all([
      this.loadSession(sessionKey),
      this.drivers(sessionKey),
      this.query<{ n: string }>(
        `SELECT 1 AS n FROM live_messages
         WHERE session_key = {sessionKey:UInt32} AND topic = 'v1/position'
         LIMIT 1`,
        { sessionKey },
      ),
      this.currentCompounds(sessionKey),
      this.pitCounts(sessionKey),
      this.bestLaps(sessionKey),
      this.lastLaps(sessionKey),
      this.stintLaps(sessionKey),
      this.sessionClock(sessionKey),
    ]);
    const live = liveProbe.length > 0;
    const [positions, intervals, mode] = await Promise.all([
      live ? this.latestLivePositions(sessionKey) : this.latestHistoricalPositions(sessionKey),
      live ? this.latestLiveIntervals(sessionKey) : this.latestHistoricalIntervals(sessionKey),
      this.feedMode(sessionKey, live),
    ]);
    const latestPos = latestByDriver(positions);
    const latestGap = latestByDriver(intervals);
    const rows = [...latestPos.entries()]
      .map(([driverNumber, position]) => {
        const driver = drivers.get(driverNumber);
        const gap = latestGap.get(driverNumber);
        return {
          position: num(position.position),
          driverNumber,
          acronym: driver?.name_acronym ?? "",
          fullName: displayName(driver?.full_name ?? ""),
          teamName: driver?.team_name ?? "",
          teamColour: driver?.team_colour ?? "",
          gapToLeader: textOrNull(gap?.gap_to_leader),
          interval: textOrNull(gap?.gap_interval),
          compound: compounds.get(driverNumber) ?? null,
          pitStops: stops.get(driverNumber) ?? 0,
          bestLap: bestLaps.get(driverNumber) ?? null,
          lastLap: lastLaps.get(driverNumber) ?? null,
          stintLap: stintLaps.get(driverNumber) ?? null,
          dateMs: num(position.date_ms),
        };
      });
    const ranked = rankTimingRows(rows, session.name, session.type);
    const asOf = ranked.reduce((max, row) => Math.max(max, row.dateMs ?? 0), 0);
    return {
      sessionKey,
      sessionName: session.name,
      year: session.year,
      location: session.location,
      circuit: session.circuit,
      source: live ? "live" : "historical",
      mode,
      dataset: this.source,
      asOf: asOf ? new Date(asOf).toISOString().replace(".000Z", "Z") : null,
      clock,
      rows: ranked.map(({ dateMs: _dateMs, ...row }) => row),
    };
  }

  async laps(sessionKey: number, driverNumber?: number): Promise<LapAnalysisResponse> {
    const drivers = await this.driverLaps(sessionKey);
    return {
      sessionKey,
      drivers: driverNumber === undefined ? drivers : drivers.filter((row) => row.driverNumber === driverNumber),
    };
  }

  async pits(sessionKey: number, driverNumber?: number): Promise<PitsResponse> {
    const drivers = await this.drivers(sessionKey);
    const fromMart = await this.tryQuery<Record<string, unknown>>(
      `SELECT driver_number, lap_number, lane_duration, stop_duration, toString(date) AS date
       FROM mart_pit_stops
       WHERE session_key = {sessionKey:UInt32}
       ORDER BY date`,
      { sessionKey },
    );
    const rows =
      fromMart ??
      (await this.query<Record<string, unknown>>(
        `SELECT driver_number, lap_number, lane_duration, stop_duration, toString(date) AS date
         FROM openf1_pits FINAL
         WHERE session_key = {sessionKey:UInt32}
         ORDER BY date`,
        { sessionKey },
      ));
    const stops = rows
      .filter((row) => driverNumber === undefined || num(row.driver_number) === driverNumber)
      .map((row) => ({
        driverNumber: num(row.driver_number),
        acronym: drivers.get(num(row.driver_number))?.name_acronym ?? "",
        lapNumber: num(row.lap_number),
        laneDuration: numOrNull(row.lane_duration),
        stopDuration: numOrNull(row.stop_duration),
        date: textOrNull(row.date),
      }));
    return { sessionKey, stops };
  }

  async stints(sessionKey: number, driverNumber?: number): Promise<StintsResponse> {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number, stint_number, compound, lap_start, lap_end, tyre_age_at_start
       FROM openf1_stints FINAL
       WHERE session_key = {sessionKey:UInt32}
       ORDER BY driver_number, stint_number`,
      { sessionKey },
    );
    return {
      sessionKey,
      stints: rows
        .filter((row) => driverNumber === undefined || num(row.driver_number) === driverNumber)
        .map((row) => ({
          driverNumber: num(row.driver_number),
          stintNumber: num(row.stint_number),
          compound: String(row.compound),
          lapStart: num(row.lap_start),
          lapEnd: num(row.lap_end),
          tyreAgeAtStart: num(row.tyre_age_at_start),
        })),
    };
  }

  async compare(sessionKey: number, driverA: number, driverB: number): Promise<CompareResponse> {
    const analysis = await this.laps(sessionKey);
    const drivers = [driverA, driverB].map((number) => {
      const driver = analysis.drivers.find((row) => row.driverNumber === number);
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

  private async loadSession(sessionKey: number): Promise<SessionResponse> {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT session_key, meeting_key, year, session_name, session_type, location, country_name,
              circuit_short_name, toString(date_start) AS date_start, toString(date_end) AS date_end
       FROM openf1_sessions FINAL
       WHERE session_key = {sessionKey:UInt32}`,
      { sessionKey },
    );
    const row = rows[0];
    if (!row) throw new NotFoundError(`No session ${sessionKey}`);
    return {
      sessionKey,
      meetingKey: num(row.meeting_key),
      year: num(row.year),
      name: String(row.session_name),
      type: String(row.session_type),
      location: String(row.location),
      country: String(row.country_name),
      circuit: String(row.circuit_short_name),
      dateStart: textOrNull(row.date_start),
      dateEnd: textOrNull(row.date_end),
    };
  }

  private async sessionState(sessionKey: number): Promise<SessionStateResponse> {
    const session = await this.loadSession(sessionKey);
    const timing = await this.timing(sessionKey);
    const leader = timing.rows[0];
    return {
      ...session,
      source: timing.source,
      mode: timing.mode,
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

  async seasons(): Promise<SeasonsResponse> {
    const rows = await this.query<{ season: number }>(
      `SELECT DISTINCT season FROM (
         SELECT season FROM races FINAL
         UNION ALL
         SELECT year AS season FROM openf1_sessions FINAL
       )
       ORDER BY season DESC`,
    );
    const seasons = rows.map((row) => num(row.season)).filter((season) => season > 0);
    const currentSeason = Number(process.env.PITWALL_SEASON ?? 2026);
    if (!seasons.includes(currentSeason)) seasons.unshift(currentSeason);
    return { currentSeason, seasons };
  }

  async sessions(season: number): Promise<SessionListResponse> {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT session_key, meeting_key, year, session_name, session_type, location, country_name,
              circuit_short_name, toString(date_start) AS date_start, toString(date_end) AS date_end
       FROM openf1_sessions FINAL
       WHERE year = {season:UInt16}
       ORDER BY date_start, session_key`,
      { season },
    );
    return {
      season,
      sessions: rows.map((row) => ({
        sessionKey: num(row.session_key),
        meetingKey: num(row.meeting_key),
        year: num(row.year),
        name: String(row.session_name),
        type: String(row.session_type),
        location: String(row.location),
        country: String(row.country_name),
        circuit: String(row.circuit_short_name),
        dateStart: textOrNull(row.date_start),
        dateEnd: textOrNull(row.date_end),
      })),
    };
  }

  async raceControl(sessionKey: number): Promise<RaceControlResponse> {
    await this.loadSession(sessionKey);
    const rows = await this.query<Record<string, unknown>>(
      `SELECT toString(date) AS date, driver_number, lap_number, category, flag, scope, sector, message
       FROM live_race_control FINAL
       WHERE session_key = {sessionKey:UInt32}
       ORDER BY date`,
      { sessionKey },
    );
    const messages: RaceControlMessage[] = rows.map((row) => ({
      date: textOrNull(row.date),
      driverNumber: numOrNull(row.driver_number),
      lapNumber: numOrNull(row.lap_number),
      category: String(row.category ?? ""),
      flag: textOrNull(row.flag),
      scope: textOrNull(row.scope),
      sector: numOrNull(row.sector),
      message: String(row.message ?? ""),
    }));
    return { sessionKey, ...trackBanner(messages), messages };
  }

  async weather(sessionKey: number): Promise<WeatherResponse> {
    await this.loadSession(sessionKey);
    const rows = await this.query<Record<string, unknown>>(
      `SELECT toString(date) AS date, air_temperature, track_temperature, humidity, pressure,
              rainfall, wind_direction, wind_speed
       FROM live_weather FINAL
       WHERE session_key = {sessionKey:UInt32}
       ORDER BY date`,
      { sessionKey },
    );
    const samples: WeatherSample[] = rows.map((row) => ({
      date: textOrNull(row.date),
      airTemperature: numOrNull(row.air_temperature),
      trackTemperature: numOrNull(row.track_temperature),
      humidity: numOrNull(row.humidity),
      pressure: numOrNull(row.pressure),
      rainfall: numOrNull(row.rainfall),
      windDirection: numOrNull(row.wind_direction),
      windSpeed: numOrNull(row.wind_speed),
    }));
    return { sessionKey, samples, latest: latestWeather(samples) };
  }

  async strategy(sessionKey: number, driverNumber?: number): Promise<StrategyResponse> {
    const [stints, laps, timing] = await Promise.all([
      this.stints(sessionKey, driverNumber),
      this.laps(sessionKey),
      this.timing(sessionKey),
    ]);
    const colours = new Map(timing.rows.map((row) => [row.driverNumber, row.teamColour]));
    const grouped = new Map<number, StrategyResponse["drivers"][number]>();
    for (const lap of laps.drivers) {
      if (driverNumber !== undefined && lap.driverNumber !== driverNumber) continue;
      grouped.set(lap.driverNumber, {
        driverNumber: lap.driverNumber,
        acronym: lap.acronym,
        fullName: lap.fullName,
        teamName: lap.teamName,
        teamColour: colours.get(lap.driverNumber) ?? "",
        pitStops: lap.pitStops,
        stints: [],
      });
    }
    for (const stint of stints.stints) {
      const driver = grouped.get(stint.driverNumber);
      if (!driver) continue;
      driver.stints.push({ ...stint, stintLaps: stint.lapEnd - stint.lapStart + 1 });
    }
    return { sessionKey, drivers: [...grouped.values()] };
  }

  async telemetry(sessionKey: number, driverNumber?: number, compareTo?: number): Promise<TelemetryResponse> {
    const timing = await this.timing(sessionKey);
    const wanted = [driverNumber, compareTo].filter((value): value is number => value !== undefined);
    const counts = await this.query<{ driver_number: number; n: string }>(
      `SELECT driver_number, count() AS n
       FROM car_telemetry
       WHERE session_key = {sessionKey:UInt32}
         AND date >= (
           SELECT max(date) - INTERVAL 6 MINUTE FROM car_telemetry WHERE session_key = {sessionKey:UInt32}
         )
       GROUP BY driver_number`,
      { sessionKey },
    );
    const countOf = new Map(counts.map((row) => [num(row.driver_number), num(row.n)]));
    const numbers = wanted.length ? wanted : pickTelemetryDrivers(timing.rows, (number) => countOf.get(number) ?? 0);
    const rows = numbers.length
      ? await this.query<Record<string, unknown>>(
          `SELECT driver_number, toUnixTimestamp64Milli(date) AS date_ms,
                  distance, speed, throttle, brake, n_gear, rpm, drs
           FROM car_telemetry FINAL
           WHERE session_key = {sessionKey:UInt32}
             AND driver_number IN {drivers:Array(UInt16)}
             AND date >= (
               SELECT max(date) - INTERVAL 6 MINUTE FROM car_telemetry WHERE session_key = {sessionKey:UInt32}
             )
           ORDER BY driver_number, date`,
          { sessionKey, drivers: numbers },
        )
      : [];
    const filled = fillMissingDistance(
      rows.map((row) => ({
        driverNumber: num(row.driver_number),
        dateMs: num(row.date_ms),
        distance: numOrNull(row.distance),
        speed: numOrNull(row.speed),
        throttle: numOrNull(row.throttle),
        brake: numOrNull(row.brake),
        gear: numOrNull(row.n_gear),
        rpm: numOrNull(row.rpm),
        drs: numOrNull(row.drs),
      })),
    );
    return {
      sessionKey,
      drivers: numbers.map((number) => {
        const samples = thinSamples(
          filled.filter((sample) => sample.driverNumber === number),
          500,
        );
        return {
          driverNumber: number,
          acronym: timing.rows.find((row) => row.driverNumber === number)?.acronym ?? "",
          teamColour: timing.rows.find((row) => row.driverNumber === number)?.teamColour ?? "",
          samples: samples.map(({ driverNumber: _driver, dateMs: _date, ...sample }) => sample),
        };
      }),
    };
  }

  async snapshot(sessionKey: number): Promise<SnapshotResponse> {
    const [timing, raceControl, weather, outline, fixes] = await Promise.all([
      this.timing(sessionKey),
      this.raceControl(sessionKey),
      this.weather(sessionKey),
      this.trackOutline(sessionKey),
      this.trackFixes(sessionKey),
    ]);
    const track = buildTrackMap({
      fixes,
      rows: timing.rows.map((row) => ({
        driverNumber: row.driverNumber,
        position: row.position,
        gapToLeader: row.gapToLeader,
      })),
      fallbackOutline: outline,
    });
    return { sessionKey, mode: timing.mode, asOf: timing.asOf, timing, raceControl, weather, track };
  }

  private async trackOutline(sessionKey: number): Promise<TrackPoint[]> {
    const cached = this.outlineCache.get(sessionKey);
    const kept = this.bestOutline.get(sessionKey) ?? [];
    if (cached && Date.now() - cached.at < 8000) return kept.length ? kept : cached.outline;
    const rows =
      (await this.tryQuery<{ x: number; y: number; date_ms: number }>(
        `SELECT x, y, date_ms
         FROM (
           SELECT x, y, toUnixTimestamp64Milli(date) AS date_ms, date
           FROM car_telemetry
           WHERE session_key = {sessionKey:UInt32}
             AND x IS NOT NULL AND y IS NOT NULL
             AND driver_number = (
               SELECT driver_number
               FROM car_telemetry
               WHERE session_key = {sessionKey:UInt32} AND x IS NOT NULL AND y IS NOT NULL
               GROUP BY driver_number
               ORDER BY count() DESC
               LIMIT 1
             )
             AND date >= (
               SELECT ifNull(max(date), toDateTime64(0, 3, 'UTC')) - INTERVAL 12 MINUTE
               FROM car_telemetry
               WHERE session_key = {sessionKey:UInt32} AND x IS NOT NULL
             )
           ORDER BY date DESC
           LIMIT 4000
         )
         ORDER BY date`,
        { sessionKey },
      )) ?? [];
    const candidate = cleanLapOutline(rows.map((row) => ({ x: num(row.x), y: num(row.y), dateMs: num(row.date_ms) })));
    const outline = lapQuality(candidate) > lapQuality(kept) ? candidate : kept;
    if (outline.length) this.bestOutline.set(sessionKey, outline);
    this.outlineCache.set(sessionKey, { at: Date.now(), outline });
    return outline;
  }

  private async sessionClock(sessionKey: number) {
    const rows = await this.tryQuery<Record<string, unknown>>(
      `SELECT if(clock_utc IS NULL, '', toString(clock_utc)) AS clock_utc,
              extrapolating, session_status, remaining
       FROM live_session_clock FINAL
       WHERE session_key = {sessionKey:UInt32}`,
      { sessionKey },
    );
    const row = rows?.[0];
    if (!row) return null;
    return {
      utc: textOrNull(row.clock_utc),
      extrapolating: row.extrapolating === true || row.extrapolating === 1 || row.extrapolating === "1",
      status: textOrNull(row.session_status),
      remaining: textOrNull(row.remaining),
    };
  }

  private async trackFixes(sessionKey: number): Promise<TrackFix[]> {
    const live = await this.tryQuery<Record<string, unknown>>(
      `SELECT driver_number, x, y, z
       FROM live_car_position FINAL
       WHERE session_key = {sessionKey:UInt32}`,
      { sessionKey },
    );
    const rows = live?.length
      ? live
      : ((await this.tryQuery<Record<string, unknown>>(
          `SELECT driver_number,
                  argMax(x, date) AS x,
                  argMax(y, date) AS y,
                  argMax(z, date) AS z
           FROM car_telemetry
           WHERE session_key = {sessionKey:UInt32} AND x IS NOT NULL AND y IS NOT NULL
           GROUP BY driver_number`,
          { sessionKey },
        )) ?? []);
    return rows
      .map((row) => ({
        driverNumber: num(row.driver_number),
        x: num(row.x),
        y: num(row.y),
        z: numOrNull(row.z),
      }))
      .filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y));
  }

  private async drivers(sessionKey: number) {
    // A DriverList delta used to replace the car with blank names. Prefer any
    // non-empty name from this session, then from another session in the same year.
    const rows =
      (await this.tryQuery<DriverRow>(
        `SELECT
           driver_number,
           argMax(name_acronym, (name_acronym != '', session_key = {sessionKey:UInt32}, ingested_at)) AS name_acronym,
           argMax(full_name, (full_name != '', session_key = {sessionKey:UInt32}, ingested_at)) AS full_name,
           argMax(team_name, (team_name != '', session_key = {sessionKey:UInt32}, ingested_at)) AS team_name,
           argMax(team_colour, (team_colour != '', session_key = {sessionKey:UInt32}, ingested_at)) AS team_colour
         FROM openf1_drivers
         WHERE session_key IN (
           SELECT session_key FROM openf1_sessions
           WHERE year = (SELECT year FROM openf1_sessions WHERE session_key = {sessionKey:UInt32} LIMIT 1)
         )
         GROUP BY driver_number`,
        { sessionKey },
      )) ??
      (await this.query<DriverRow>(
        `SELECT driver_number, name_acronym, full_name, team_name, team_colour
         FROM openf1_drivers FINAL WHERE session_key = {sessionKey:UInt32}`,
        { sessionKey },
      ));
    return new Map(rows.map((row) => [num(row.driver_number), row]));
  }

  private latestLivePositions(sessionKey: number) {
    return this.query<Record<string, unknown>>(
      `SELECT driver_number, argMax(position, date) AS position, toUnixTimestamp64Milli(max(date)) AS date_ms
       FROM live_messages FINAL
       WHERE session_key = {sessionKey:UInt32} AND topic = 'v1/position' AND position IS NOT NULL
       GROUP BY driver_number`,
      { sessionKey },
    );
  }

  private latestHistoricalPositions(sessionKey: number) {
    return this.query<Record<string, unknown>>(
      `SELECT driver_number, argMax(position, date) AS position, toUnixTimestamp64Milli(max(date)) AS date_ms
       FROM openf1_positions FINAL
       WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
  }

  private latestLiveIntervals(sessionKey: number) {
    return this.query<Record<string, unknown>>(
      `SELECT driver_number,
              argMax(gap_to_leader, date) AS gap_to_leader,
              argMax(\`interval\`, date) AS gap_interval,
              toUnixTimestamp64Milli(max(date)) AS date_ms
       FROM live_messages FINAL
       WHERE session_key = {sessionKey:UInt32} AND topic = 'v1/intervals'
       GROUP BY driver_number`,
      { sessionKey },
    );
  }

  private latestHistoricalIntervals(sessionKey: number) {
    return this.query<Record<string, unknown>>(
      `SELECT driver_number,
              argMax(gap_to_leader, date) AS gap_to_leader,
              argMax(\`interval\`, date) AS gap_interval,
              toUnixTimestamp64Milli(max(date)) AS date_ms
       FROM openf1_intervals FINAL
       WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
  }

  private async currentCompounds(sessionKey: number) {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number, argMax(compound, stint_number) AS compound
       FROM openf1_stints FINAL WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
    return new Map(rows.map((row) => [num(row.driver_number), String(row.compound)]));
  }

  private async pitCounts(sessionKey: number) {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number, count() AS stops
       FROM openf1_pits FINAL WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
    return new Map(rows.map((row) => [num(row.driver_number), num(row.stops)]));
  }

  private async feedMode(sessionKey: number, live: boolean): Promise<"LIVE" | "REPLAY" | "HISTORICAL"> {
    const rows = await this.tryQuery<{ mode: string }>(
      `SELECT mode FROM live_feed FINAL WHERE session_key = {sessionKey:UInt32}`,
      { sessionKey },
    );
    const mode = rows?.[0]?.mode;
    if (mode === "replay") return "REPLAY";
    if (mode === "signalr" || mode === "poll" || mode === "mqtt") return "LIVE";
    return live ? "LIVE" : "HISTORICAL";
  }

  private async bestLaps(sessionKey: number) {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number,
              minIf(lap_duration, lap_duration IS NOT NULL AND NOT is_pit_out_lap) AS best_lap
       FROM openf1_laps FINAL
       WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
    return new Map(rows.map((row) => [num(row.driver_number), roundOrNull(row.best_lap)]));
  }

  private async lastLaps(sessionKey: number) {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number, argMax(lap_duration, lap_number) AS last_lap
       FROM openf1_laps FINAL
       WHERE session_key = {sessionKey:UInt32} AND lap_duration IS NOT NULL
       GROUP BY driver_number`,
      { sessionKey },
    );
    return new Map(rows.map((row) => [num(row.driver_number), roundOrNull(row.last_lap)]));
  }

  private async stintLaps(sessionKey: number) {
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number,
              argMax(lap_end, stint_number) - argMax(lap_start, stint_number) + 1 AS stint_laps
       FROM openf1_stints FINAL
       WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
    return new Map(rows.map((row) => [num(row.driver_number), num(row.stint_laps)]));
  }

  private async driverLaps(sessionKey: number): Promise<LapDriver[]> {
    const drivers = await this.drivers(sessionKey);
    const rows = await this.query<Record<string, unknown>>(
      `SELECT driver_number,
              count() AS laps,
              countIf(lap_duration IS NOT NULL AND NOT is_pit_out_lap) AS clean_laps,
              minIf(lap_duration, lap_duration IS NOT NULL AND NOT is_pit_out_lap) AS best_lap,
              argMinIf(lap_number, lap_duration, lap_duration IS NOT NULL AND NOT is_pit_out_lap) AS best_lap_number,
              avgIf(lap_duration, lap_duration IS NOT NULL AND NOT is_pit_out_lap) AS avg_clean_lap
       FROM openf1_laps FINAL
       WHERE session_key = {sessionKey:UInt32}
       GROUP BY driver_number`,
      { sessionKey },
    );
    const stints = await this.stints(sessionKey);
    const stops = await this.pitCounts(sessionKey);
    const compounds = new Map<number, string[]>();
    for (const stint of stints.stints) {
      const list = compounds.get(stint.driverNumber) ?? [];
      list.push(stint.compound);
      compounds.set(stint.driverNumber, list);
    }
    return rows
      .map((row) => {
        const driverNumber = num(row.driver_number);
        const driver = drivers.get(driverNumber);
        return {
          driverNumber,
          acronym: driver?.name_acronym ?? "",
          fullName: displayName(driver?.full_name ?? ""),
          teamName: driver?.team_name ?? "",
          laps: num(row.laps),
          cleanLaps: num(row.clean_laps),
          bestLap: roundOrNull(row.best_lap),
          bestLapNumber: numOrNull(row.best_lap_number),
          avgCleanLap: roundOrNull(row.avg_clean_lap),
          pitStops: stops.get(driverNumber) ?? 0,
          compounds: compounds.get(driverNumber) ?? [],
        };
      })
      .sort((a, b) => (a.bestLap ?? 1e9) - (b.bestLap ?? 1e9) || a.driverNumber - b.driverNumber);
  }

  private async tryQuery<T>(query: string, params: Record<string, unknown>): Promise<T[] | null> {
    try {
      return await this.query<T>(query, params);
    } catch {
      return null;
    }
  }

  private async query<T>(query: string, params: Record<string, unknown> = {}): Promise<T[]> {
    const result = await this.client.query({ query, query_params: params, format: "JSONEachRow" });
    return result.json<T>();
  }
}

function latestByDriver(rows: Record<string, unknown>[]) {
  const latest = new Map<number, Record<string, unknown>>();
  for (const row of rows) {
    const driver = num(row.driver_number);
    const previous = latest.get(driver);
    if (!previous || num(row.date_ms) >= num(previous.date_ms)) latest.set(driver, row);
  }
  return latest;
}

function displayName(full: string) {
  const parts = full.trim().split(/\s+/);
  if (!parts[0]) return "";
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
}

function num(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isInteger(parsed) ? parsed : parsed;
}

function numOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  return num(value);
}

function textOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

function roundOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  return Math.round(Number(value) * 1000) / 1000;
}
