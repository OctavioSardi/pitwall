export interface SessionCandidate {
  sessionKey: number;
  live: boolean;
  latestMs: number;
}

/** Prefer a live feed, then the session whose timing or telemetry is newest. */
export function pickCurrentSession(candidates: SessionCandidate[]): number | null {
  const ranked = candidates.filter((row) => row.sessionKey > 0 && (row.live || row.latestMs > 0));
  ranked.sort((left, right) => {
    if (left.live !== right.live) return left.live ? -1 : 1;
    if (left.latestMs !== right.latestMs) return right.latestMs - left.latestMs;
    return right.sessionKey - left.sessionKey;
  });
  return ranked[0]?.sessionKey ?? null;
}
