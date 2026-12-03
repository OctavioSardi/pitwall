"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { teamHex } from "../lib/format";
import type { StrategyDriver, TelemetryDriver, TelemetrySample } from "../lib/types";

const COMPOUNDS: Array<[string, string, string]> = [
  ["SOFT", "S", "#ff2d3a"],
  ["MEDIUM", "M", "#f0d23a"],
  ["HARD", "H", "#f4f1e4"],
  ["INTERMEDIATE", "I", "#3dce6e"],
  ["WET", "W", "#3aa0ff"],
];

const COMPOUND_COLOR: Record<string, string> = Object.fromEntries(COMPOUNDS.map(([name, , color]) => [name, color]));

export function StintChart({
  drivers,
  focus,
  compare,
  onFocus,
}: {
  drivers: StrategyDriver[];
  focus: number | null;
  compare: number | null;
  onFocus: (driverNumber: number) => void;
}) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const total = useMemo(() => {
    const ends = drivers.flatMap((driver) => driver.stints.map((stint) => stint.lapEnd));
    return Math.max(1, ...ends);
  }, [drivers]);

  if (!drivers.length) return <p className="empty">No stint data for this session.</p>;

  const step = total > 40 ? 10 : 5;
  const marks = [0];
  for (let lap = step; lap < total; lap += step) marks.push(lap);
  if (marks[marks.length - 1] !== total) marks.push(total);

  return (
    <div className="stint-chart">
      <div className="legend" aria-hidden="true">
        {COMPOUNDS.map(([name, letter, color]) => (
          <span key={name}>
            <i style={{ background: color }} />
            {letter}
          </span>
        ))}
      </div>
      <div className="stint-scroll">
        {drivers.map((driver) => {
          const tone = teamHex(driver.teamColour);
          const className = [
            "stint-row",
            driver.driverNumber === focus ? "is-focus" : "",
            driver.driverNumber === compare ? "is-compare" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={driver.driverNumber}
              type="button"
              className={className}
              style={{ "--team": tone } as CSSProperties}
              onClick={() => onFocus(driver.driverNumber)}
            >
              <b>{driver.acronym || driver.driverNumber}</b>
              <span className="stint-track">
                {driver.stints.map((stint) => {
                  const laps = Math.max(stint.stintLaps, 1);
                  const text =
                    stint.lapStart === stint.lapEnd
                      ? `Lap ${stint.lapStart} · ${stint.compound}`
                      : `Laps ${stint.lapStart}–${stint.lapEnd} · ${stint.compound} · ${laps} laps`;
                  return (
                    <i
                      key={`${driver.driverNumber}-${stint.lapStart}-${stint.compound}`}
                      style={{
                        left: `${(Math.max(stint.lapStart - 1, 0) / total) * 100}%`,
                        width: `${(laps / total) * 100}%`,
                        background: COMPOUND_COLOR[stint.compound] ?? "#8d8d86",
                      }}
                      onMouseEnter={(event) => setTip({ x: event.clientX, y: event.clientY, text })}
                      onMouseMove={(event) => setTip({ x: event.clientX, y: event.clientY, text })}
                      onMouseLeave={() => setTip(null)}
                    />
                  );
                })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="stint-axis" aria-hidden="true">
        <span />
        <span className="axis-line">
          {marks.map((lap) => (
            <em key={lap} style={{ left: `${(lap / total) * 100}%` }}>
              {lap}
            </em>
          ))}
        </span>
      </div>
      {tip ? (
        <div className="tip" style={{ left: tip.x + 12, top: tip.y + 14 }}>
          {tip.text}
        </div>
      ) : null}
    </div>
  );
}

type Channel = "speed" | "throttle" | "brake";

function channelValue(sample: TelemetrySample, channel: Channel) {
  if (channel === "speed") return sample.speed;
  if (channel === "throttle") return sample.throttle;
  const brake = sample.brake;
  if (brake === null) return null;
  return brake <= 1 ? brake * 100 : brake;
}

export function TelemetryChart({
  drivers,
  channel,
}: {
  drivers: TelemetryDriver[];
  channel: Channel;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 320, h: 160 });
  const [hover, setHover] = useState<number | null>(null);
  const labelId = useId();

  const plotted = drivers.filter((driver) =>
    driver.samples.some((sample) => sample.distance !== null && channelValue(sample, channel) !== null),
  );

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => setSize({ w: Math.max(160, node.clientWidth), h: Math.max(96, node.clientHeight) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [plotted.length, channel]);

  if (!plotted.length) {
    return (
      <div className="trace" ref={wrapRef}>
        <p className="empty">No telemetry for this pair.</p>
      </div>
    );
  }

  const pad = { l: 36, r: 8, t: 8, b: 20 };
  const innerW = Math.max(10, size.w - pad.l - pad.r);
  const innerH = Math.max(10, size.h - pad.t - pad.b);
  const maxDistance = Math.max(1, ...plotted.flatMap((driver) => driver.samples.map((sample) => sample.distance ?? 0)));
  const rawMax = Math.max(1, ...plotted.flatMap((driver) => driver.samples.map((sample) => channelValue(sample, channel) ?? 0)));
  const yMax = channel === "speed" ? Math.max(100, Math.ceil(rawMax / 50) * 50) : 100;
  const yStep = channel === "speed" ? (yMax > 300 ? 100 : 50) : 50;
  const xStep = maxDistance > 2500 ? 1000 : 500;

  const xOf = (distance: number) => pad.l + (distance / maxDistance) * innerW;
  const yOf = (value: number) => pad.t + (1 - value / yMax) * innerH;

  const yTicks: number[] = [];
  for (let tick = 0; tick <= yMax; tick += yStep) yTicks.push(tick);
  const xTicks: number[] = [];
  for (let tick = 0; tick <= maxDistance; tick += xStep) xTicks.push(tick);

  function nearest(driver: TelemetryDriver, distance: number) {
    let best: TelemetrySample | null = null;
    let bestDelta = Infinity;
    for (const sample of driver.samples) {
      if (sample.distance === null || channelValue(sample, channel) === null) continue;
      const delta = Math.abs(sample.distance - distance);
      if (delta < bestDelta) {
        best = sample;
        bestDelta = delta;
      }
    }
    return best;
  }

  const unit = channel === "speed" ? "km/h" : "%";
  const names = plotted.map((driver) => driver.acronym || String(driver.driverNumber)).join(" and ");

  return (
    <div className="trace" ref={wrapRef}>
      <svg
        width={size.w}
        height={size.h}
        role="img"
        aria-labelledby={labelId}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const distance = ((event.clientX - rect.left - pad.l) / innerW) * maxDistance;
          setHover(distance < 0 || distance > maxDistance ? null : distance);
        }}
        onMouseLeave={() => setHover(null)}
      >
        <title id={labelId}>
          {channel} against distance for {names}
        </title>
        <rect x={pad.l} y={pad.t} width={innerW} height={innerH} fill="#12160f" />
        {yTicks.map((tick) => (
          <g key={`y-${tick}`}>
            <line x1={pad.l} x2={size.w - pad.r} y1={yOf(tick)} y2={yOf(tick)} className="grid-line" />
            <text x={pad.l - 4} y={yOf(tick) + 3} className="axis-label" textAnchor="end">
              {tick}
            </text>
          </g>
        ))}
        {xTicks.map((tick) => (
          <g key={`x-${tick}`}>
            <line x1={xOf(tick)} x2={xOf(tick)} y1={pad.t} y2={size.h - pad.b} className="grid-line" />
            <text x={xOf(tick)} y={size.h - 6} className="axis-label" textAnchor="middle">
              {tick}
            </text>
          </g>
        ))}
        {plotted.map((driver, index) => {
          const points = driver.samples
            .filter((sample) => sample.distance !== null && channelValue(sample, channel) !== null)
            .map((sample) => `${xOf(sample.distance ?? 0)},${yOf(channelValue(sample, channel) ?? 0)}`)
            .join(" ");
          const colour = teamHex(driver.teamColour);
          return (
            <polyline
              key={driver.driverNumber}
              points={points}
              fill="none"
              stroke={colour}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={index === 1 && plotted[0] && teamHex(plotted[0].teamColour) === colour ? "5 3" : undefined}
            />
          );
        })}
        {hover !== null ? (
          <g>
            <line x1={xOf(hover)} x2={xOf(hover)} y1={pad.t} y2={size.h - pad.b} className="crosshair" />
            {plotted.map((driver) => {
              const sample = nearest(driver, hover);
              const value = sample ? channelValue(sample, channel) : null;
              if (!sample || sample.distance === null || value === null) return null;
              return <circle key={driver.driverNumber} cx={xOf(sample.distance)} cy={yOf(value)} r={3} fill={teamHex(driver.teamColour)} />;
            })}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div className="readout">
          <b>{Math.round(hover)} m</b>
          {plotted.map((driver) => {
            const sample = nearest(driver, hover);
            const value = sample ? channelValue(sample, channel) : null;
            return (
              <span key={driver.driverNumber}>
                <i style={{ background: teamHex(driver.teamColour) }} />
                {driver.acronym || driver.driverNumber} {value === null ? "—" : Math.round(value)} {unit}
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export type { Channel };
