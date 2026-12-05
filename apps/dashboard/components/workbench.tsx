"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GridLayout, { useContainerWidth, type Compactor, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { sessionClockView } from "../lib/clock";
import {
  compareTarget,
  flagKind,
  flagLabel,
  formatTemp,
  formatWind,
  getJson,
  messageOf,
} from "../lib/format";
import {
  PANEL_IDS,
  PANEL_LABEL,
  PRESETS,
  ROWS,
  fitLayout,
  layoutFor,
  loadPersisted,
  sameIds,
  savePersisted,
  type GridItem,
  type PanelId,
  type Persisted,
  type PresetId,
} from "../lib/presets";
import type { SessionOption, Snapshot, StrategyDriver, TelemetryDriver, TimingRow } from "../lib/types";
import { ControlPanel, FocusPanel, StandingsPanel, StintsPanel, TelemetryPanel, TimingPanel, TrackPanel, formatSessionOption } from "./panels";

const MARGIN = 6;
const PAD = 6;

const boundedCompactor: Compactor = {
  type: "vertical",
  allowOverlap: false,
  compact(layout, cols) {
    return fitLayout(
      layout.map((entry) => ({
        ...entry,
        i: entry.i,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        minW: entry.minW ?? 2,
        minH: entry.minH ?? 2,
      })),
      ROWS,
      cols,
    );
  },
};

export function Workbench() {
  const [seasons, setSeasons] = useState<number[]>([]);
  const [season, setSeason] = useState<number | null>(null);
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [sessionKey, setSessionKey] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [strategy, setStrategy] = useState<StrategyDriver[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryDriver[]>([]);
  const [driverA, setDriverA] = useState<number | null>(null);
  const [driverB, setDriverB] = useState<number | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<"stream" | "poll">("stream");
  const [preset, setPreset] = useState<PresetId>("race");
  const [locked, setLocked] = useState(false);
  const [visible, setVisible] = useState<PanelId[]>(PRESETS.race.visible);
  const [layout, setLayout] = useState<GridItem[]>(layoutFor("race", PRESETS.race.visible));
  const [overrides, setOverrides] = useState<Persisted["byPreset"]>({});
  const [ready, setReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dense, setDense] = useState(true);
  const menuRef = useRef<HTMLDivElement>(null);
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const [stageHeight, setStageHeight] = useState(0);

  useEffect(() => {
    const saved = loadPersisted();
    if (saved) {
      const stored = saved.byPreset[saved.preset];
      const spec = PRESETS[saved.preset];
      setPreset(saved.preset);
      setLocked(Boolean(saved.locked));
      setOverrides(saved.byPreset);
      if (stored && Array.isArray(stored.visible) && Array.isArray(stored.layout)) {
        const nextVisible = stored.visible.filter((id): id is PanelId => PANEL_IDS.includes(id));
        setVisible(nextVisible.length ? nextVisible : spec.visible);
        setLayout(fitLayout(stored.layout.filter((entry) => nextVisible.includes(entry.i as PanelId))));
      }
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    savePersisted({ preset, locked, byPreset: { ...overrides, [preset]: { visible, layout } } });
  }, [ready, preset, locked, visible, layout, overrides]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1100px)");
    const apply = () => setDense(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const measure = () => setStageHeight(node.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [containerRef, mounted, dense]);

  useEffect(() => {
    let stop = false;
    void Promise.all([
      getJson<{ seasons: number[]; currentSeason: number }>("/v1/seasons"),
      getJson<{ sessionKey: number; year: number }>("/v1/sessions/current"),
    ])
      .then(([seasonBody, current]) => {
        if (stop) return;
        setSeasons(seasonBody.seasons);
        setSeason(current.year);
        setSessionKey(current.sessionKey);
      })
      .catch((caught: unknown) => {
        if (!stop) setError(messageOf(caught));
      });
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

    source = new EventSource(`/pitwall-api/v1/sessions/${sessionKey}/stream`);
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
    const numbers = snapshot?.timing.rows.map((row) => row.driverNumber) ?? [];
    if (driverA !== null || numbers.length === 0) return;
    const sampled = telemetry
      .filter((driver) => driver.samples.length > 0 && numbers.includes(driver.driverNumber))
      .map((driver) => driver.driverNumber);
    const universe = sampled.length ? sampled : numbers;
    const preferred = [1, 16].filter((number) => universe.includes(number));
    const pool = preferred.length ? preferred : universe;
    const first = pool[0] ?? null;
    const second = pool[1] ?? numbers.find((number) => number !== first) ?? first;
    setDriverA(first);
    setDriverB(second);
  }, [snapshot, driverA, telemetry]);

  useEffect(() => {
    if (sessionKey === null) return;
    let stop = false;
    let timer: number | undefined;
    const pull = () => {
      void getJson<{ drivers: StrategyDriver[] }>(`/v1/sessions/${sessionKey}/strategy`)
        .then((body) => {
          if (!stop) setStrategy(body.drivers);
        })
        .catch(() => undefined);
    };
    pull();
    const mode = snapshot?.timing.mode;
    if (mode === "LIVE" || mode === "REPLAY") timer = window.setInterval(pull, 5000);
    return () => {
      stop = true;
      if (timer) window.clearInterval(timer);
    };
  }, [sessionKey, snapshot?.timing.mode]);

  useEffect(() => {
    if (sessionKey === null) return;
    let stop = false;
    let timer: number | undefined;
    const query = driverA && driverB ? `?driverNumber=${driverA}&compareTo=${driverB}` : "";
    const pull = () => {
      void getJson<{ drivers: TelemetryDriver[] }>(`/v1/sessions/${sessionKey}/telemetry${query}`)
        .then((body) => {
          if (!stop) setTelemetry(body.drivers);
        })
        .catch(() => undefined);
    };
    pull();
    const mode = snapshot?.timing.mode;
    if (mode === "LIVE" || mode === "REPLAY") timer = window.setInterval(pull, 1000);
    return () => {
      stop = true;
      if (timer) window.clearInterval(timer);
    };
  }, [sessionKey, driverA, driverB, snapshot?.timing.mode]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (event.target instanceof HTMLInputElement && event.target.value) {
        event.target.blur();
      }
      setFocus(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    function onDown(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  const rows = snapshot?.timing.rows ?? [];
  const focusDriver = useCallback(
    (driverNumber: number) => {
      setFocus(driverNumber);
      setDriverA(driverNumber);
      const partner = compareTarget(rows, driverNumber);
      if (partner) setDriverB(partner);
    },
    [rows],
  );

  const applyPreset = useCallback(
    (next: PresetId) => {
      const stored = overrides[next];
      const spec = PRESETS[next];
      const nextVisible = stored?.visible?.length ? stored.visible.filter((id): id is PanelId => PANEL_IDS.includes(id)) : spec.visible;
      const nextLayout = stored?.layout?.length
        ? fitLayout(stored.layout.filter((entry) => nextVisible.includes(entry.i as PanelId)))
        : layoutFor(next, nextVisible);
      setPreset(next);
      setVisible(nextVisible);
      setLayout(nextLayout.length ? nextLayout : layoutFor(next, spec.visible));
    },
    [overrides],
  );

  const togglePanel = useCallback(
    (id: PanelId) => {
      setVisible((current) => {
        const next = current.includes(id) ? current.filter((panel) => panel !== id) : [...current, id];
        if (!next.length) return current;
        const packed = layoutFor(preset, next);
        setLayout(sameIds(next, PRESETS[preset].visible) ? packed : packed);
        setOverrides((existing) => ({ ...existing, [preset]: { visible: next, layout: packed } }));
        return next;
      });
    },
    [preset],
  );

  const resetLayout = useCallback(() => {
    const spec = PRESETS[preset];
    setVisible(spec.visible);
    setLayout(layoutFor(preset, spec.visible));
    setLocked(false);
    setOverrides((existing) => {
      const next = { ...existing };
      delete next[preset];
      return next;
    });
  }, [preset]);

  const onLayoutChange = useCallback((next: Layout) => {
    const cleaned = fitLayout(
      next.map((entry) => ({
        i: entry.i,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        minW: entry.minW ?? 2,
        minH: entry.minH ?? 2,
      })),
    );
    setLayout((current) => (sameLayout(current, cleaned) ? current : cleaned));
    setOverrides((existing) => {
      const stored = existing[preset];
      if (stored && sameIds(stored.visible, visible) && sameLayout(stored.layout, cleaned)) return existing;
      return { ...existing, [preset]: { visible, layout: cleaned } };
    });
  }, [preset, visible]);

  const rowHeight = useMemo(() => {
    if (stageHeight <= 0) return 28;
    return Math.max(16, Math.floor((stageHeight - PAD * 2 - MARGIN * (ROWS - 1)) / ROWS));
  }, [stageHeight]);

  const shown = layout.filter((entry) => visible.includes(entry.i as PanelId));
  const status = snapshot?.raceControl.trackStatus ?? "GREEN";
  const weather = snapshot?.weather.latest;
  const mode = snapshot?.timing.mode ?? "HISTORICAL";
  const focusedRow = rows.find((row) => row.driverNumber === focus) ?? null;

  function changeSeason(next: number) {
    setSeason(next);
    setSessions([]);
    setSessionKey(null);
    setSnapshot(null);
    setDriverA(null);
    setDriverB(null);
    setFocus(null);
    setStrategy([]);
    setTelemetry([]);
  }

  function renderPanel(id: PanelId) {
    if (id === "timing") {
      return (
        <TimingPanel
          rows={rows}
          title={snapshot?.timing.location ?? "Timing"}
          meta={snapshot ? `${snapshot.timing.circuit} · ${snapshot.timing.sessionName}` : "Waiting for the feed"}
          focus={focus}
          compare={driverB}
          locked={locked}
          onFocus={focusDriver}
        />
      );
    }
    if (id === "focus") {
      return (
        <FocusPanel
          rows={rows}
          messages={snapshot?.raceControl.messages ?? []}
          focus={focus}
          compare={driverB}
          locked={locked}
          onFocus={focusDriver}
          onCompare={setDriverB}
          onClear={() => setFocus(null)}
        />
      );
    }
    if (id === "control") return <ControlPanel messages={snapshot?.raceControl.messages ?? []} locked={locked} />;
    if (id === "stints") {
      return <StintsPanel drivers={strategy} focus={focus} compare={driverB} locked={locked} onFocus={focusDriver} />;
    }
    if (id === "track") {
      return (
        <TrackPanel
          rows={rows}
          track={snapshot?.track ?? { outline: [], cars: [], source: "derived" }}
          focus={focus}
          locked={locked}
          onFocus={focusDriver}
        />
      );
    }
    if (id === "telemetry") {
      return (
        <TelemetryPanel
          rows={rows}
          drivers={telemetry}
          driverA={driverA}
          driverB={driverB}
          locked={locked}
          onChangeA={focusDriver}
          onChangeB={setDriverB}
        />
      );
    }
    return <StandingsPanel locked={locked} />;
  }

  return (
    <div className={locked ? "shell is-locked" : "shell"}>
      <header className="command">
        <a className="brand" href="/" aria-label="Pitwall">
          <Mark />
          <span>PITWALL</span>
        </a>
        <label className="field season-field">
          <select
            aria-label="Season"
            value={season ?? ""}
            disabled={!seasons.length}
            onChange={(event) => changeSeason(Number(event.target.value))}
          >
            {seasons.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>
        <label className="field session-field">
          <select
            aria-label="Session"
            value={sessionKey ?? ""}
            onChange={(event) => {
              setSessionKey(Number(event.target.value));
              setDriverA(null);
              setDriverB(null);
              setFocus(null);
            }}
          >
            {sessions.map((session) => (
              <option key={session.sessionKey} value={session.sessionKey}>
                {formatSessionOption(session)}
              </option>
            ))}
          </select>
        </label>
        <SessionClock mode={mode} asOf={snapshot?.timing.asOf ?? null} clock={snapshot?.timing.clock} streamState={streamState} />
        <div className={`flag flag-${flagKind(status)}`} title={snapshot?.raceControl.trackMessage ?? status}>
          <FlagSwatch kind={flagKind(status)} />
          <b>{flagLabel(status)}</b>
        </div>
        <div
          className="wx"
          title={
            weather
              ? `Humidity ${weather.humidity ?? "—"}% · wind ${weather.windDirection ?? "—"}°`
              : "Weather not loaded"
          }
        >
          <span>
            <b>{formatTemp(weather?.trackTemperature)}</b> TRK
          </span>
          <span>
            <b>{formatTemp(weather?.airTemperature)}</b> AIR
          </span>
          <span>
            <b>{weather ? (weather.rainfall ? "YES" : "NO") : "—"}</b> RAIN
          </span>
          <span>
            <b>{formatWind(weather?.windSpeed)}</b> WIND
          </span>
        </div>
        {focusedRow ? (
          <button type="button" className="chip" onClick={() => setFocus(null)}>
            <i style={{ background: `#${focusedRow.teamColour || "888"}` }} />
            {focusedRow.acronym}
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M2 2l8 8M10 2L2 10" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <span className="sr">Clear driver focus</span>
          </button>
        ) : null}
        <div className="layout-tools">
          <div className="seg" role="radiogroup" aria-label="Layout preset">
            {(Object.keys(PRESETS) as PresetId[]).map((id) => (
              <button key={id} type="button" aria-pressed={preset === id} onClick={() => applyPreset(id)} title={PRESETS[id].label}>
                {PRESETS[id].short}
              </button>
            ))}
          </div>
          <div className="menu" ref={menuRef}>
            <button type="button" aria-expanded={menuOpen} aria-haspopup="true" onClick={() => setMenuOpen((open) => !open)}>
              Panels
            </button>
            {menuOpen ? (
              <div className="popover" role="menu">
                {PANEL_IDS.map((id) => (
                  <label key={id}>
                    <input type="checkbox" checked={visible.includes(id)} onChange={() => togglePanel(id)} />
                    {PANEL_LABEL[id]}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
          <button type="button" aria-pressed={locked} onClick={() => setLocked((value) => !value)}>
            {locked ? "Unlock" : "Lock"}
          </button>
          <button type="button" onClick={resetLayout}>
            Reset
          </button>
        </div>
      </header>
      <div className={dense ? "stage" : "stage stack-stage"} ref={containerRef}>
        {error && !snapshot ? (
          <p className="banner-error">
            The API is not answering. Start it with <code>pnpm dev:api</code>. Fixture mode needs no Docker. {error}
          </p>
        ) : null}
        {dense && ready && mounted && width > 0 ? (
          <GridLayout
            className="workbench-grid"
            width={width}
            layout={shown}
            autoSize={false}
            style={{ height: "100%" }}
            gridConfig={{
              cols: 12,
              rowHeight,
              margin: [MARGIN, MARGIN],
              containerPadding: [PAD, PAD],
              maxRows: ROWS,
            }}
            compactor={boundedCompactor}
            dragConfig={{ enabled: !locked, handle: ".drag-handle", bounded: true, threshold: 3 }}
            resizeConfig={{ enabled: !locked, handles: ["se"] }}
            onLayoutChange={onLayoutChange}
          >
            {shown.map((entry) => (
              <section key={entry.i} className="panel" aria-label={PANEL_LABEL[entry.i as PanelId]}>
                {renderPanel(entry.i as PanelId)}
              </section>
            ))}
          </GridLayout>
        ) : null}
        {!dense ? (
          <div className="stack">
            {visible.map((id) => (
              <section key={id} className="panel" aria-label={PANEL_LABEL[id]}>
                {renderPanel(id)}
              </section>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function sameLayout(left: GridItem[], right: GridItem[]) {
  if (left.length !== right.length) return false;
  const byId = new Map(left.map((entry) => [entry.i, entry]));
  return right.every((entry) => {
    const other = byId.get(entry.i);
    return other && other.x === entry.x && other.y === entry.y && other.w === entry.w && other.h === entry.h;
  });
}

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect width="16" height="16" rx="3" fill="#14180f" />
      <path fill="#f4f1e4" d="M3.2 3h4.4c1.8 0 3 1 3 2.6S9.4 8.2 7.6 8.2H5.4V13H3.2V3zm2.2 1.6v2.1h1.9c.7 0 1.1-.4 1.1-1.05S8 4.6 7.3 4.6H5.4z" />
      <rect x="2" y="13.2" width="12" height="1.6" fill="#e2f15a" />
    </svg>
  );
}

function FlagSwatch({ kind }: { kind: string }) {
  if (kind === "chequered") {
    return (
      <svg className="swatch-flag" viewBox="0 0 18 12" aria-hidden="true">
        {Array.from({ length: 6 }, (_, index) => {
          const col = index % 3;
          const row = Math.floor(index / 3);
          const light = (col + row) % 2 === 0;
          return <rect key={index} x={col * 6} y={row * 6} width="6" height="6" fill={light ? "#f4f1e4" : "#14160f"} />;
        })}
      </svg>
    );
  }
  if (kind === "double") {
    return (
      <svg className="swatch-flag" viewBox="0 0 18 12" aria-hidden="true">
        <rect width="18" height="5" fill="#f5d90a" />
        <rect y="7" width="18" height="5" fill="#f5d90a" />
      </svg>
    );
  }
  const fill =
    kind === "yellow" ? "#f5d90a" : kind === "sc" ? "#ff7a1a" : kind === "vsc" ? "#ffb020" : kind === "red" ? "#d01212" : "#3dce6e";
  return (
    <svg className="swatch-flag" viewBox="0 0 18 12" aria-hidden="true">
      <rect width="18" height="12" fill={fill} />
    </svg>
  );
}

function SessionClock({
  mode,
  asOf,
  clock,
  streamState,
}: {
  mode: string;
  asOf: string | null;
  clock?: { utc: string | null; extrapolating: boolean; status: string | null; remaining: string | null } | null;
  streamState: "stream" | "poll";
}) {
  const [now, setNow] = useState(() => Date.now());
  const received = useRef<{ utc: string; at: number } | null>(null);
  if (clock?.utc && received.current?.utc !== clock.utc) {
    received.current = { utc: clock.utc, at: Date.now() };
  }
  const view = sessionClockView({ mode, asOf, clock, now, receivedAt: received.current?.at ?? null });
  useEffect(() => {
    if (!view.ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [view.ticking, clock?.utc]);
  return (
    <div className={`status mode-${view.tone}`} title={streamState === "stream" ? "Streaming" : "Polling"}>
      <i className={view.ticking ? "dot pulse" : "dot"} />
      <b>{view.label}</b>
      <time dateTime={clock?.utc ?? asOf ?? undefined}>{view.time}</time>
    </div>
  );
}
