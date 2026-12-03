const PREFERRED = [1, 16];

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
