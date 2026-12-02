"use client";

import { useEffect, useState } from "react";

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
}

interface Timing {
  sessionName: string;
  year: number;
  location: string;
  circuit: string;
  source: string;
  asOf: string | null;
  rows: TimingRow[];
}

export default function LivePage() {
  const [timing, setTiming] = useState<Timing | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    async function pull() {
      try {
        const response = await fetch("/pitwall-api/v1/sessions/9165/timing", { cache: "no-store" });
        if (!response.ok) throw new Error(await response.text());
        const body = (await response.json()) as Timing;
        if (!stop) {
          setTiming(body);
          setError(null);
        }
      } catch (caught) {
        if (!stop) setError(caught instanceof Error ? caught.message : "timing unavailable");
      }
    }
    void pull();
    const timer = setInterval(() => void pull(), 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  if (error && !timing) return <div className="error">{error}</div>;
  if (!timing) return <div className="empty">Waiting for timing…</div>;

  return (
    <section className="panel">
      <header>
        <h1>
          {timing.location} {timing.year}
        </h1>
        <p>
          <span className="tag">{timing.source}</span> {timing.circuit} · {timing.sessionName}
          {timing.asOf ? ` · ${timing.asOf}` : ""}
        </p>
      </header>
      <p className="live-note">Replay of the recorded position feed. The board refreshes every two seconds.</p>
      <table>
        <thead>
          <tr>
            <th>Pos</th>
            <th>Car</th>
            <th>Gap</th>
            <th>Int</th>
            <th>Tyre</th>
            <th className="right">Stops</th>
            <th className="right">Best</th>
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
              <td>{row.gapToLeader ?? "—"}</td>
              <td>{row.interval ?? "—"}</td>
              <td>{row.compound ?? "—"}</td>
              <td className="right">{row.pitStops}</td>
              <td className="right">{row.bestLap ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
