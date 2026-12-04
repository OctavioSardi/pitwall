"use client";

import { useEffect, useMemo, useRef } from "react";
import { teamHex } from "../lib/format";
import type { TimingRow, TrackCar, TrackPoint } from "../lib/types";

interface DrawCar extends TrackCar {
  acronym: string;
  teamColour: string;
}

export function TrackMap({
  outline,
  cars,
  focus,
  onFocus,
}: {
  outline: TrackPoint[];
  cars: DrawCar[];
  focus: number | null;
  onFocus: (driverNumber: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const motion = useRef(new Map<number, { x: number; y: number; tx: number; ty: number }>());
  const bounds = useMemo(() => frameOf(outline, cars), [outline, cars]);

  useEffect(() => {
    const live = new Set(cars.map((car) => car.driverNumber));
    for (const car of cars) {
      const current = motion.current.get(car.driverNumber);
      if (!current) motion.current.set(car.driverNumber, { x: car.x, y: car.y, tx: car.x, ty: car.y });
      else {
        current.tx = car.x;
        current.ty = car.y;
      }
    }
    for (const number of motion.current.keys()) {
      if (!live.has(number)) motion.current.delete(number);
    }
  }, [cars]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const span = Math.max(bounds.width, bounds.height, 1);
    const jump = span * 0.18;
    const tick = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      const blend = 1 - Math.exp(-dt / 180);
      const root = svgRef.current;
      if (root) {
        for (const [number, point] of motion.current) {
          const dx = point.tx - point.x;
          const dy = point.ty - point.y;
          if (dx * dx + dy * dy > jump * jump) {
            point.x = point.tx;
            point.y = point.ty;
          } else {
            point.x += dx * blend;
            point.y += dy * blend;
          }
          const node = root.querySelector<SVGGElement>(`[data-car="${number}"]`);
          if (!node) continue;
          const sx = bounds.pad + ((point.x - bounds.minX) / bounds.width) * bounds.inner;
          const sy = bounds.pad + ((bounds.maxY - point.y) / bounds.height) * bounds.inner;
          node.setAttribute("transform", `translate(${sx} ${sy})`);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bounds]);

  if (!outline.length && !cars.length) {
    return <p className="empty">No car positions for this session yet.</p>;
  }

  const path = outline
    .map((point) => {
      const x = bounds.pad + ((point.x - bounds.minX) / bounds.width) * bounds.inner;
      const y = bounds.pad + ((bounds.maxY - point.y) / bounds.height) * bounds.inner;
      return `${x},${y}`;
    })
    .join(" ");
  const ordered = [...cars].sort((left, right) => Number(left.driverNumber === focus) - Number(right.driverNumber === focus));

  return (
    <svg
      ref={svgRef}
      className="track-map"
      viewBox={`0 0 ${bounds.size} ${bounds.size}`}
      role="img"
      aria-label="Track map"
    >
      <rect width={bounds.size} height={bounds.size} fill="#12160f" />
      {path ? <polyline points={path} className="track-line" /> : null}
      {ordered.map((car) => {
        const point = motion.current.get(car.driverNumber) ?? { x: car.x, y: car.y };
        const x = bounds.pad + ((point.x - bounds.minX) / bounds.width) * bounds.inner;
        const y = bounds.pad + ((bounds.maxY - point.y) / bounds.height) * bounds.inner;
        const focused = car.driverNumber === focus;
        const label = car.acronym || String(car.driverNumber);
        return (
          <g key={car.driverNumber} data-car={car.driverNumber} transform={`translate(${x} ${y})`}>
            <circle
              r={focused ? 11 : 7}
              fill={teamHex(car.teamColour)}
              stroke={focused ? "#e2f15a" : "#0e110c"}
              strokeWidth={focused ? 2.5 : 1}
              className="track-dot"
              onClick={() => onFocus(car.driverNumber)}
            />
            <text className={focused ? "track-label is-focus" : "track-label"} x={12} y={4}>
              {focused ? `${car.driverNumber} ${label}` : label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function frameOf(outline: TrackPoint[], cars: TrackCar[]) {
  const points = [...outline, ...cars];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 1;
    minY = 0;
    maxY = 1;
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const padWorld = span * 0.08;
  minX -= padWorld;
  maxX += padWorld;
  minY -= padWorld;
  maxY += padWorld;
  const width = Math.max(maxX - minX, 1);
  const height = Math.max(maxY - minY, 1);
  const size = 1000;
  const pad = 36;
  const inner = size - pad * 2;
  return { minX, maxX, minY, maxY, width, height, size, pad, inner };
}
