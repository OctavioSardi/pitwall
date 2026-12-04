"use client";

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { TEAM_COLORS } from "../lib/api";
import { StintChart, TelemetryChart, type Channel } from "./charts";
import { TrackMap } from "./track-map";
import {
  battleFor,
  formatGap,
  formatLap,
  getJson,
  mentionsDriver,
  teamHex,
} from "../lib/format";
import type { RaceMessage, RaceResultRow, StandingRow, StrategyDriver, TelemetryDriver, TimingRow, TrackMap as TrackMapData } from "../lib/types";

export function Grip({ locked }: { locked: boolean }) {
  return (
    <span className={locked ? "grip is-locked" : "grip drag-handle"} aria-hidden={locked} title={locked ? "Layout locked" : "Drag panel"}>
      <svg viewBox="0 0 10 16" width="10" height="14" aria-hidden="true">
        <circle cx="2.5" cy="2.5" r="1.1" />
        <circle cx="7.5" cy="2.5" r="1.1" />
        <circle cx="2.5" cy="8" r="1.1" />
        <circle cx="7.5" cy="8" r="1.1" />
        <circle cx="2.5" cy="13.5" r="1.1" />
        <circle cx="7.5" cy="13.5" r="1.1" />
      </svg>
    </span>
  );
}

export function PanelHead({
  title,
  meta,
  locked,
  children,
}: {
  title: string;
  meta?: string;
  locked: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="panel-head">
      <Grip locked={locked} />
      <h2>{title}</h2>
      {children}
      {meta ? <span className="panel-meta">{meta}</span> : null}
    </header>
  );
}

export function TimingPanel({
  rows,
  title,
  meta,
  focus,
  compare,
  locked,
  onFocus,
}: {
  rows: TimingRow[];
  title: string;
  meta: string;
  focus: number | null;
  compare: number | null;
  locked: boolean;
  onFocus: (driverNumber: number) => void;
}) {
  const battle = focus === null ? null : battleFor(rows, focus);
  return (
    <>
      <PanelHead title={title} meta={meta} locked={locked} />
      <div className="panel-body">
        {rows.length === 0 ? (
          <p className="empty">No timing for this session.</p>
        ) : (
          <table className="tower">
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th>Gap</th>
                <th>Int</th>
                <th className="col-last">Last</th>
                <th className="col-best">Best</th>
                <th>Tyre</th>
                <th className="col-stops right">Stops</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const focused = row.driverNumber === focus;
                const classes = [
                  row.position === 1 ? "is-leader" : "",
                  focused ? "is-focus" : "",
                  row.driverNumber === battle?.ahead?.driverNumber ? "is-ahead" : "",
                  row.driverNumber === battle?.behind?.driverNumber ? "is-behind" : "",
                  row.driverNumber === compare && !focused ? "is-compare" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <tr
                    key={row.driverNumber}
                    className={classes}
                    style={{ "--team": teamHex(row.teamColour) } as CSSProperties}
                    onClick={() => onFocus(row.driverNumber)}
                  >
                    <td className="pos">{row.position}</td>
                    <td>
                      <button type="button" className="who" aria-pressed={focused} onClick={() => onFocus(row.driverNumber)}>
                        <i className="swatch" style={{ background: teamHex(row.teamColour) }} />
                        <b>{row.driverNumber}</b>
                        <strong>{row.acronym || row.driverNumber}</strong>
                      </button>
                    </td>
                    <td className="num">{formatGap(row.gapToLeader)}</td>
                    <td className="num">{formatGap(row.interval)}</td>
                    <td className="num col-last">{formatLap(row.lastLap)}</td>
                    <td className="num col-best">{formatLap(row.bestLap)}</td>
                    <td className="tyre">
                      {row.compound ? row.compound.slice(0, 1) : "—"}
                      {row.stintLap ? <small> {row.stintLap}</small> : null}
                    </td>
                    <td className="num col-stops right">{row.pitStops}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function FocusPanel({
  rows,
  messages,
  focus,
  compare,
  locked,
  onFocus,
  onCompare,
  onClear,
}: {
  rows: TimingRow[];
  messages: RaceMessage[];
  focus: number | null;
  compare: number | null;
  locked: boolean;
  onFocus: (driverNumber: number) => void;
  onCompare: (driverNumber: number) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const driver = rows.find((row) => row.driverNumber === focus) ?? null;
  const battle = driver ? battleFor(rows, driver.driverNumber) : null;
  const notes = useMemo(
    () => (driver ? messages.filter((message) => mentionsDriver(message, driver)).slice().reverse() : []),
    [messages, driver],
  );

  useEffect(() => {
    setQuery(driver?.acronym ?? "");
  }, [driver?.acronym]);

  return (
    <>
      <PanelHead title="Focus" locked={locked}>
        <input
          className="finder"
          aria-label="Focus a driver"
          placeholder="Driver"
          list="pitwall-drivers"
          value={query}
          onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            const match = rows.find(
              (row) =>
                row.acronym.toLowerCase() === value.trim().toLowerCase() ||
                String(row.driverNumber) === value.trim() ||
                row.fullName.toLowerCase() === value.trim().toLowerCase(),
            );
            if (match) onFocus(match.driverNumber);
          }}
        />
        <datalist id="pitwall-drivers">
          {rows.map((row) => (
            <option key={row.driverNumber} value={row.acronym || String(row.driverNumber)}>
              {row.fullName || row.acronym || `Car ${row.driverNumber}`}
            </option>
          ))}
        </datalist>
        {driver ? (
          <button type="button" className="tool" onClick={onClear}>
            Clear
          </button>
        ) : null}
      </PanelHead>
      <div className="panel-body focus-body">
        {!driver || !battle?.self ? (
          <p className="empty">Select a driver in the tower, the stint chart, or the search.</p>
        ) : (
          <>
            <div className="focus-card" style={{ "--team": teamHex(driver.teamColour) } as CSSProperties}>
              <div className="focus-id">
                <b>{driver.driverNumber}</b>
                <div>
                  <strong>{driver.acronym || driver.driverNumber}</strong>
                  <span>
                    {driver.fullName || `Car ${driver.driverNumber}`}
                    {driver.teamName ? ` · ${driver.teamName}` : ""}
                  </span>
                </div>
                <em>P{driver.position}</em>
              </div>
              <i className="team-bar" />
              <dl>
                <div>
                  <dt>Tyre</dt>
                  <dd>
                    {driver.compound ?? "—"}
                    {driver.stintLap ? ` · L${driver.stintLap}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Stops</dt>
                  <dd>{driver.pitStops}</dd>
                </div>
                <div>
                  <dt>Last</dt>
                  <dd>{formatLap(driver.lastLap)}</dd>
                </div>
                <div>
                  <dt>Best</dt>
                  <dd>{formatLap(driver.bestLap)}</dd>
                </div>
              </dl>
              <div className="battle">
                <span>
                  Ahead{" "}
                  <b>
                    {battle.ahead ? `${battle.ahead.acronym} ${formatGap(driver.interval)}` : "Leader"}
                  </b>
                </span>
                <span>
                  Behind <b>{battle.behind ? `${battle.behind.acronym} ${formatGap(battle.behind.interval)}` : "—"}</b>
                </span>
              </div>
              <label className="compare-field">
                Compare
                <select value={compare ?? ""} onChange={(event) => onCompare(Number(event.target.value))}>
                  {rows
                    .filter((row) => row.driverNumber !== driver.driverNumber)
                    .map((row) => (
                      <option key={row.driverNumber} value={row.driverNumber}>
                        {driverOptionLabel(row)}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <ul className="notes">
              {notes.length === 0 ? <li className="quiet">No race control messages for this car.</li> : null}
              {notes.slice(0, 12).map((message, index) => (
                <li key={`${message.date}-${index}`}>
                  <span>{message.flag || message.category}</span>
                  <p>{message.message}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

export function ControlPanel({ messages, locked }: { messages: RaceMessage[]; locked: boolean }) {
  const ordered = useMemo(() => [...messages].reverse(), [messages]);
  return (
    <>
      <PanelHead title="Control" meta={messages.length ? String(messages.length) : undefined} locked={locked} />
      <div className="panel-body">
        {ordered.length === 0 ? (
          <p className="empty">No race control messages.</p>
        ) : (
          <ul className="feed">
            {ordered.map((message, index) => (
              <li key={`${message.date}-${index}`}>
                <span>{message.flag || message.category}</span>
                <p>{message.message}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

export function StintsPanel({
  drivers,
  focus,
  compare,
  locked,
  onFocus,
}: {
  drivers: StrategyDriver[];
  focus: number | null;
  compare: number | null;
  locked: boolean;
  onFocus: (driverNumber: number) => void;
}) {
  return (
    <>
      <PanelHead title="Stints" locked={locked} />
      <div className="panel-body bare">
        <StintChart drivers={drivers} focus={focus} compare={compare} onFocus={onFocus} />
      </div>
    </>
  );
}

export function TrackPanel({
  rows,
  track,
  focus,
  locked,
  onFocus,
}: {
  rows: TimingRow[];
  track: TrackMapData;
  focus: number | null;
  locked: boolean;
  onFocus: (driverNumber: number) => void;
}) {
  const byNumber = new Map(rows.map((row) => [row.driverNumber, row]));
  const cars = track.cars.map((car) => {
    const row = byNumber.get(car.driverNumber);
    return {
      ...car,
      acronym: row?.acronym || String(car.driverNumber),
      teamColour: row?.teamColour || "",
    };
  });
  return (
    <>
      <PanelHead title="Track" meta={track.source === "gps" ? "GPS" : cars.length ? "Derived" : undefined} locked={locked} />
      <div className="panel-body bare chart-body">
        <TrackMap outline={track.outline} cars={cars} focus={focus} onFocus={onFocus} />
      </div>
    </>
  );
}

export function TelemetryPanel({
  rows,
  drivers,
  driverA,
  driverB,
  locked,
  onChangeA,
  onChangeB,
}: {
  rows: TimingRow[];
  drivers: TelemetryDriver[];
  driverA: number | null;
  driverB: number | null;
  locked: boolean;
  onChangeA: (driverNumber: number) => void;
  onChangeB: (driverNumber: number) => void;
}) {
  const [channel, setChannel] = useState<Channel>("speed");
  const hasPedals = drivers.some((driver) => driver.samples.some((sample) => sample.throttle !== null || sample.brake !== null));
  return (
    <>
      <PanelHead title="Telemetry" locked={locked}>
        <label className="mini">
          <span className="sr">Driver A</span>
          <select aria-label="Driver A" value={driverA ?? ""} onChange={(event) => onChangeA(Number(event.target.value))}>
            {rows.map((row) => (
              <option key={row.driverNumber} value={row.driverNumber}>
                {driverOptionLabel(row)}
              </option>
            ))}
          </select>
        </label>
        <label className="mini">
          <span className="sr">Driver B</span>
          <select aria-label="Driver B" value={driverB ?? ""} onChange={(event) => onChangeB(Number(event.target.value))}>
            {rows.map((row) => (
              <option key={row.driverNumber} value={row.driverNumber}>
                {driverOptionLabel(row)}
              </option>
            ))}
          </select>
        </label>
        {hasPedals ? (
          <div className="seg" role="radiogroup" aria-label="Telemetry channel">
            {(
              [
                ["speed", "Speed"],
                ["throttle", "Thr"],
                ["brake", "Brk"],
              ] as const
            ).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={channel === value} onClick={() => setChannel(value)}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </PanelHead>
      <div className="legend trace-legend">
        {drivers.map((driver) => (
          <span key={driver.driverNumber}>
            <i style={{ background: teamHex(driver.teamColour) }} />
            {driver.acronym || driver.driverNumber}
          </span>
        ))}
        <span className="quiet">{channel === "speed" ? "km/h · m" : "% · m"}</span>
      </div>
      <div className="panel-body bare chart-body">
        <TelemetryChart drivers={drivers} channel={channel} />
      </div>
    </>
  );
}

export function StandingsPanel({ locked }: { locked: boolean }) {
  const [season, setSeason] = useState(2026);
  const [view, setView] = useState<"drivers" | "round">("drivers");
  const [standings, setStandings] = useState<{ round: number; standings: StandingRow[] } | null>(null);
  const [race, setRace] = useState<{ raceName: string; date: string | null; results: RaceResultRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    setError(null);
    void getJson<{ season: number; round: number; standings: StandingRow[] }>(`/v1/standings?season=${season}`)
      .then((body) => {
        if (stop) return;
        setStandings({ round: body.round, standings: body.standings });
        return getJson<{ raceName: string; date: string | null; results: RaceResultRow[] }>(
          `/v1/races/${season}/${body.round}/results`,
        );
      })
      .then((body) => {
        if (!stop && body) setRace(body);
      })
      .catch((caught: unknown) => {
        if (!stop) setError(caught instanceof Error ? caught.message : "Standings unavailable");
      });
    return () => {
      stop = true;
    };
  }, [season]);

  return (
    <>
      <PanelHead title="Standings" meta={standings ? `Round ${standings.round}` : undefined} locked={locked}>
        <div className="seg" role="radiogroup" aria-label="Championship season">
          {[2026, 2024].map((year) => (
            <button key={year} type="button" aria-pressed={season === year} onClick={() => setSeason(year)}>
              {year}
            </button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="Standings view">
          <button type="button" aria-pressed={view === "drivers"} onClick={() => setView("drivers")}>
            Drivers
          </button>
          <button type="button" aria-pressed={view === "round"} onClick={() => setView("round")}>
            Round
          </button>
        </div>
      </PanelHead>
      <div className="panel-body">
        {error ? <p className="empty error-copy">{error}</p> : null}
        {!error && view === "drivers" && standings ? (
          <table className="tower standings">
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th className="right">Wins</th>
                <th className="right">Pts</th>
              </tr>
            </thead>
            <tbody>
              {standings.standings.map((row) => (
                <tr key={row.driverId} className={row.position === 1 ? "is-leader" : undefined}>
                  <td className="pos">{row.position ?? "—"}</td>
                  <td>
                    <span className="who static">
                      <i className="swatch" style={{ background: TEAM_COLORS[row.constructorId] ?? "#8d8d86" }} />
                      <b>{row.code ?? row.familyName.slice(0, 3).toUpperCase()}</b>
                      <span>{row.familyName}</span>
                    </span>
                  </td>
                  <td className="num right">{row.wins}</td>
                  <td className="num points right">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {!error && view === "round" && race ? (
          <table className="tower standings">
            <caption>{race.raceName}</caption>
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th className="right">Pts</th>
              </tr>
            </thead>
            <tbody>
              {race.results.map((row) => (
                <tr key={row.driverId}>
                  <td className="pos">{row.position ?? "—"}</td>
                  <td>
                    <span className="who static">
                      <i className="swatch" style={{ background: TEAM_COLORS[row.constructorId] ?? "#8d8d86" }} />
                      <b>{row.code ?? row.familyName.slice(0, 3).toUpperCase()}</b>
                      <span>{row.status}</span>
                    </span>
                  </td>
                  <td className="num right">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {!error && !standings ? <p className="empty">Loading the championship…</p> : null}
      </div>
    </>
  );
}

export function formatSessionOption(session: { sessionKey: number; location: string; name: string }) {
  const place = session.location.trim();
  const name = session.name.trim();
  if (place && name) return `${place} · ${name}`;
  if (place || name) return place || name;
  return `Session ${session.sessionKey}`;
}

function driverOptionLabel(row: { driverNumber: number; acronym: string }) {
  return row.acronym || String(row.driverNumber);
}
