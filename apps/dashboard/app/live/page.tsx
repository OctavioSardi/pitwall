"use client";

import { useEffect, useMemo, useState } from "react";

interface TimingRow {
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

interface Timing {
  sessionKey: number;
  sessionName: string;
  year: number;
  location: string;
  circuit: string;
  mode: "LIVE" | "REPLAY" | "HISTORICAL";
  asOf: string | null;
  rows: TimingRow[];
}

interface SessionOption {
  sessionKey: number;
  name: string;
  type: string;
  location: string;
  circuit: string;
  year: number;
  dateStart: string | null;
}

interface RaceMessage {
  date: string | null;
  category: string;
  flag: string | null;
  message: string;
  sector: number | null;
}

interface Snapshot {
  mode: Timing["mode"];
  asOf: string | null;
  timing: Timing;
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

interface StrategyDriver {
  driverNumber: number;
  acronym: string;
  teamColour: string;
  stints: { compound: string; lapStart: number; lapEnd: number; stintLaps: number }[];
}

interface TelemetryDriver {
  driverNumber: number;
  acronym: string;
  teamColour: string;
  samples: { distance: number | null; speed: number | null }[];
}

const api = "/pitwall-api";

export default function LivePage() {
  const [seasons, setSeasons] = useState<number[]>([2026]);
  const [season, setSeason] = useState(2026);
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [sessionKey, setSessionKey] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [strategy, setStrategy] = useState<StrategyDriver[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryDriver[]>([]);
  const [driverA, setDriverA] = useState<number | null>(null);
  const [driverB, setDriverB] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<"stream" | "poll">("stream");

  useEffect(() => {
    let stop = false;
    async function boot() {
      const [seasonBody, current] = await Promise.all([
        getJson<{ seasons: number[]; currentSeason: number }>("/v1/seasons"),
        getJson<{ sessionKey: number; year: number }>("/v1/sessions/current"),
      ]);
      if (stop) return;
      setSeasons(seasonBody.seasons);
      setSeason(current.year);
      setSessionKey(current.sessionKey);
    }
    void boot().catch((caught: unknown) => setError(messageOf(caught)));
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (!season) return;
    let stop = false;
    void getJson<{ sessions: SessionOption[] }>(`/v1/sessions?season=${season}`)
      .then((body) => {
        if (!stop) setSessions(body.sessions);
      })
      .catch((caught: unknown) => setError(messageOf(caught)));
    return () => {
      stop = true;
    };
  }, [season]);

  useEffect(() => {
    if (sessionKey === null && sessions.length > 0) {
      setSessionKey(sessions[sessions.length - 1]?.sessionKey ?? null);
    }
  }, [sessions, sessionKey]);

  useEffect(() => {
    if (sessionKey === null) return;
    let stop = false;
    let source: EventSource | null = null;
    let poll: number | undefined;

    async function pull() {
      const body = await getJson<Snapshot>(`/v1/sessions/${sessionKey}/snapshot`);
      if (!stop) {
        setSnapshot(body);
        setError(null);
      }
    }

    function startPoll() {
      setStreamState("poll");
      void pull().catch((caught: unknown) => setError(messageOf(caught)));
      poll = window.setInterval(() => {
        void pull().catch((caught: unknown) => setError(messageOf(caught)));
      }, 2000);
    }

    source = new EventSource(`${api}/v1/sessions/${sessionKey}/stream`);
    source.addEventListener("snapshot", (event) => {
      if (stop) return;
      setStreamState("stream");
      setSnapshot(JSON.parse((event as MessageEvent).data) as Snapshot);
      setError(null);
    });
    source.onerror = () => {
      source?.close();
      if (!stop) startPoll();
    };

    return () => {
      stop = true;
      source?.close();
      if (poll) window.clearInterval(poll);
    };
  }, [sessionKey]);

  useEffect(() => {
    if (sessionKey === null) return;
    const numbers = snapshot?.timing.rows.map((row) => row.driverNumber) ?? [];
    if (driverA !== null || numbers.length === 0) return;
    const preferred = [1, 16].filter((number) => numbers.includes(number));
    const first = preferred[0] ?? numbers[0];
    const second = preferred[1] ?? numbers.find((number) => number !== first) ?? first;
    setDriverA(first ?? null);
    setDriverB(second ?? null);
  }, [snapshot, sessionKey, driverA]);

  useEffect(() => {
    if (sessionKey === null) return;
    let stop = false;
    const query = driverA && driverB ? `?driverNumber=${driverA}&compareTo=${driverB}` : "";
    void Promise.all([
      getJson<{ drivers: StrategyDriver[] }>(`/v1/sessions/${sessionKey}/strategy`),
      getJson<{ drivers: TelemetryDriver[] }>(`/v1/sessions/${sessionKey}/telemetry${query}`),
    ])
      .then(([stints, trace]) => {
        if (stop) return;
        setStrategy(stints.drivers);
        setTelemetry(trace.drivers);
      })
      .catch(() => {
        if (!stop) {
          setStrategy([]);
          setTelemetry([]);
        }
      });
    return () => {
      stop = true;
    };
  }, [sessionKey, driverA, driverB]);

  const timing = snapshot?.timing ?? null;
  const chart = useMemo(() => buildChart(telemetry), [telemetry]);

  if (error && !snapshot) return <div className="error">{error}</div>;
  if (!timing) return <div className="empty">Waiting for the live feed…</div>;

  const status = snapshot?.raceControl.trackStatus ?? "GREEN";
  const weather = snapshot?.weather.latest;

  return (
    <div className="live-shell">
      <div className="toolbar">
        <label>
          Season
          <select
            value={season}
            onChange={(event) => {
              const next = Number(event.target.value);
              setSeason(next);
              setSessions([]);
              setSessionKey(null);
              setSnapshot(null);
              setDriverA(null);
              setDriverB(null);
            }}
          >
            {seasons.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>
        <label>
          Session
          <select
            value={sessionKey ?? ""}
            onChange={(event) => {
              setSessionKey(Number(event.target.value));
              setDriverA(null);
              setDriverB(null);
            }}
          >
            {sessions.map((session) => (
              <option key={session.sessionKey} value={session.sessionKey}>
                {session.dateStart?.slice(0, 10) ?? ""} {session.location} · {session.name}
              </option>
            ))}
          </select>
        </label>
        <span className={`badge ${timing.mode.toLowerCase()}`}>{timing.mode}</span>
        <span className="meta">
          {streamState === "stream" ? "Streaming" : "Polling"} · {formatWhen(timing.asOf)}
        </span>
      </div>

      <div className={`banner ${status}`}>
        <strong>{status}</strong>
        <span>{snapshot?.raceControl.trackMessage ?? "No race control yet"}</span>
      </div>

      <section className="weather">
        <div>
          <span>Track</span>
          <b>{degrees(weather?.trackTemperature)}</b>
        </div>
        <div>
          <span>Air</span>
          <b>{degrees(weather?.airTemperature)}</b>
        </div>
        <div>
          <span>Humidity</span>
          <b>{weather?.humidity ?? "—"}%</b>
        </div>
        <div>
          <span>Rain</span>
          <b>{weather?.rainfall ? "Yes" : "No"}</b>
        </div>
        <div>
          <span>Wind</span>
          <b>
            {weather?.windSpeed ?? "—"}
            <small> m/s {weather?.windDirection ?? ""}°</small>
          </b>
        </div>
      </section>

      <section className="panel">
        <header>
          <h1>
            {timing.location} {timing.year}
          </h1>
          <p>
            {timing.circuit} · {timing.sessionName}
          </p>
        </header>
        {timing.rows.length === 0 ? (
          <p className="empty">No timing loaded for this session yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th>Gap</th>
                <th>Int</th>
                <th>Last</th>
                <th>Best</th>
                <th>Tyre</th>
                <th className="right">Stops</th>
              </tr>
            </thead>
            <tbody>
              {timing.rows.map((row) => (
                <tr key={row.driverNumber} className={row.position === 1 ? "p1" : undefined}>
                  <td className="pos">{row.position}</td>
                  <td>
                    <div className="who">
                      <b>
                        <i className="swatch" style={{ background: `#${row.teamColour || "888"}` }} /> {row.driverNumber}{" "}
                        {row.acronym}
                      </b>
                      <span>
                        {row.fullName} · {row.teamName}
                      </span>
                    </div>
                  </td>
                  <td>{formatGap(row.gapToLeader)}</td>
                  <td>{formatGap(row.interval)}</td>
                  <td>{formatLap(row.lastLap)}</td>
                  <td>{formatLap(row.bestLap)}</td>
                  <td>
                    {row.compound ?? "—"}
                    {row.stintLap ? ` L${row.stintLap}` : ""}
                  </td>
                  <td className="right">{row.pitStops}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="split">
        <section className="panel">
          <header>
            <h2>Race control</h2>
            <p>{snapshot?.raceControl.messages.length ?? 0} messages</p>
          </header>
          <div className="feed">
            <ul>
              {[...(snapshot?.raceControl.messages ?? [])].reverse().slice(0, 40).map((message, index) => (
                <li key={`${message.date}-${index}`}>
                  <span className="meta">{message.flag || message.category}</span>
                  <span>{message.message}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="panel">
          <header>
            <h2>Stints</h2>
            <p>Compound and lap age</p>
          </header>
          <div className="stints">
            {strategy.map((driver) => (
              <div className="stint-row" key={driver.driverNumber}>
                <b>{driver.acronym || driver.driverNumber}</b>
                <div className="stint-bar" title={driver.stints.map((stint) => stint.compound).join(" · ")}>
                  {driver.stints.map((stint) => (
                    <i
                      key={`${driver.driverNumber}-${stint.lapStart}`}
                      className={`compound-${stint.compound}`}
                      style={{ flex: Math.max(stint.stintLaps, 1) }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel">
        <header>
          <h2>Telemetry</h2>
          <p>Speed against distance</p>
        </header>
        <div className="compare">
          <div className="toolbar">
            <label>
              Driver A
              <select value={driverA ?? ""} onChange={(event) => setDriverA(Number(event.target.value))}>
                {timing.rows.map((row) => (
                  <option key={row.driverNumber} value={row.driverNumber}>
                    {row.acronym}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Driver B
              <select value={driverB ?? ""} onChange={(event) => setDriverB(Number(event.target.value))}>
                {timing.rows.map((row) => (
                  <option key={row.driverNumber} value={row.driverNumber}>
                    {row.acronym}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <svg className="chart" viewBox="0 0 320 160" role="img" aria-label="Speed traces">
            {chart}
          </svg>
        </div>
      </section>
    </div>
  );
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${api}${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as T;
}

function messageOf(caught: unknown) {
  return caught instanceof Error ? caught.message : "live view unavailable";
}

function formatGap(value: string | null) {
  if (!value) return "—";
  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^-?\d/.test(value.trim())) return numeric.toFixed(3);
  return value;
}

function formatLap(value: number | null) {
  if (value === null || value === undefined) return "—";
  const minutes = Math.floor(value / 60);
  const seconds = value - minutes * 60;
  return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
}

function formatWhen(value: string | null) {
  if (!value) return "no update yet";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().replace(".000Z", "Z");
}

function degrees(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : `${value}°`;
}

function buildChart(drivers: TelemetryDriver[]) {
  const colours = ["#dff25a", "#ff5d3a"];
  return drivers.slice(0, 2).map((driver, index) => {
    const points = driver.samples.filter((sample) => sample.distance !== null && sample.speed !== null);
    if (!points.length) return null;
    const maxDistance = Math.max(...points.map((sample) => sample.distance ?? 0), 1);
    const maxSpeed = Math.max(...points.map((sample) => sample.speed ?? 0), 1);
    const line = points
      .map((sample) => {
        const x = ((sample.distance ?? 0) / maxDistance) * 300 + 10;
        const y = 150 - ((sample.speed ?? 0) / maxSpeed) * 130;
        return `${x},${y}`;
      })
      .join(" ");
    return <polyline key={driver.driverNumber} points={line} stroke={colours[index] ?? "#fff"} />;
  });
}
