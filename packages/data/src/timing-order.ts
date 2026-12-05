export interface RankRow {
  position: number;
  driverNumber: number;
  bestLap: number | null;
  dateMs?: number;
}

/** Practice and qualifying are classified by best lap. A race uses the running order. */
export function isClassificationOrder(sessionName: string, sessionType = ""): boolean {
  const text = `${sessionType} ${sessionName}`.toLowerCase();
  return /practice|qualifying|shootout/.test(text);
}

/**
 * TimingData publishes each car's Position on its own. A partial update leaves
 * two cars on the same number. Practice order is the best-lap classification.
 * A race keeps the running order and gives a duplicated slot to the newer claim.
 */
export function rankTimingRows<T extends RankRow>(rows: T[], sessionName: string, sessionType = ""): T[] {
  if (isClassificationOrder(sessionName, sessionType)) {
    const ranked = [...rows].sort(compareBest);
    return ranked.map((row, index) => ({ ...row, position: index + 1 }));
  }
  const sorted = [...rows].sort(
    (left, right) => left.position - right.position || (right.dateMs ?? 0) - (left.dateMs ?? 0) || left.driverNumber - right.driverNumber,
  );
  const used = new Set<number>();
  return sorted
    .map((row) => {
      let position = Math.max(1, Math.round(row.position) || 1);
      while (used.has(position)) position += 1;
      used.add(position);
      return { ...row, position };
    })
    .sort((left, right) => left.position - right.position || left.driverNumber - right.driverNumber);
}

function compareBest(left: RankRow, right: RankRow): number {
  if (left.bestLap == null && right.bestLap == null) return left.driverNumber - right.driverNumber;
  if (left.bestLap == null) return 1;
  if (right.bestLap == null) return -1;
  return left.bestLap - right.bestLap || left.driverNumber - right.driverNumber;
}
