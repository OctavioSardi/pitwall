const PREFERRED = [1, 16];

export interface DistanceSample {
  driverNumber: number;
  dateMs: number;
  distance: number | null;
  speed: number | null;
}

/**
 * Live SignalR car data has speed but no lap distance, and the chart plots
 * against distance. Integrate speed over the sample clock when a driver has
 * no stored distance. Samples that already have a distance are left alone.
 */
export function fillMissingDistance<T extends DistanceSample>(samples: T[]): T[] {
  const groups = new Map<number, T[]>();
  for (const sample of samples) {
    const list = groups.get(sample.driverNumber);
    if (list) list.push(sample);
    else groups.set(sample.driverNumber, [sample]);
  }
  const filled: T[] = [];
  for (const list of groups.values()) {
    list.sort((left, right) => left.dateMs - right.dateMs);
    if (list.some((sample) => sample.distance !== null)) {
      filled.push(...list);
      continue;
    }
    let cursor = 0;
    let previous = list[0]?.dateMs ?? 0;
    list.forEach((sample, index) => {
      if (index > 0 && sample.speed !== null) {
        const dt = Math.max(0, (sample.dateMs - previous) / 1000);
        cursor += (sample.speed / 3.6) * dt;
      }
      previous = sample.dateMs;
      filled.push({ ...sample, distance: Math.round(cursor * 10) / 10 });
    });
  }
  return filled;
}

/** Keep the shape of a long live trace without sending every 4 Hz sample. */
export function thinSamples<T>(samples: T[], limit: number): T[] {
  if (limit < 2 || samples.length <= limit) return samples;
  const step = (samples.length - 1) / (limit - 1);
  const kept: T[] = [];
  for (let index = 0; index < limit; index += 1) kept.push(samples[Math.round(index * step)] as T);
  return kept;
}

/** Drivers for an unfiltered telemetry read: cars that have samples, VER then LEC when both do. */
export function pickTelemetryDrivers(
  rows: { driverNumber: number }[],
  sampleCount: (driverNumber: number) => number,
  limit = 2,
): number[] {
  const sampled = rows.filter((row) => sampleCount(row.driverNumber) > 0).map((row) => row.driverNumber);
  const preferred = PREFERRED.filter((number) => sampled.includes(number));
  const chosen = [...preferred, ...sampled.filter((number) => !preferred.includes(number))];
  if (chosen.length >= limit) return chosen.slice(0, limit);
  if (chosen.length === 1) {
    const partner = rows.find((row) => row.driverNumber !== chosen[0])?.driverNumber;
    return partner === undefined ? chosen : [...chosen, partner];
  }
  return rows.slice(0, limit).map((row) => row.driverNumber);
}
