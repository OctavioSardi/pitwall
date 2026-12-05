"use client";

import { useEffect, useMemo, useRef } from "react";
import { teamHex } from "../lib/format";
import { trackFrame } from "../lib/track-frame";
import type { TrackCar, TrackPoint } from "../lib/types";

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
  const frame = useMemo(() => trackFrame([...outline, ...cars]), [outline, cars]);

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
    let frameId = 0;
    let last = performance.now();
    const xs = cars.map((car) => car.x);
    const ys = cars.map((car) => car.y);
    const span = Math.max(Math.max(...xs, 0) - Math.min(...xs, 0), Math.max(...ys, 0) - Math.min(...ys, 0), 1);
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
          const projected = frame.project(point);
          node.setAttribute("transform", `translate(${projected.x} ${projected.y})`);
        }
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [frame, cars]);

  if (!outline.length && !cars.length) {
    return <p className="empty">No car positions for this session yet.</p>;
  }

  const path = outline
    .map((point) => {
      const projected = frame.project(point);
      return `${projected.x},${projected.y}`;
    })
    .join(" ");
  const ordered = [...cars].sort((left, right) => Number(left.driverNumber === focus) - Number(right.driverNumber === focus));

  return (
    <svg ref={svgRef} className="track-map" viewBox={`0 0 ${frame.size} ${frame.size}`} role="img" aria-label="Track map">
      <rect width={frame.size} height={frame.size} fill="#12160f" />
      {path ? <polyline points={path} className="track-line" /> : null}
      {ordered.map((car) => {
        const point = motion.current.get(car.driverNumber) ?? { x: car.x, y: car.y };
        const projected = frame.project(point);
        const focused = car.driverNumber === focus;
        const label = car.acronym || String(car.driverNumber);
        return (
          <g key={car.driverNumber} data-car={car.driverNumber} transform={`translate(${projected.x} ${projected.y})`}>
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
