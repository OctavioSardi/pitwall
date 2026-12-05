export interface TrackFrame {
  size: number;
  project: (point: { x: number; y: number }) => { x: number; y: number };
}

/** One scale for both axes, so a metre of track is the same length on screen in x and y. */
export function trackFrame(points: { x: number; y: number }[]): TrackFrame {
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
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const span = Math.max(spanX, spanY);
  const size = 1000;
  const pad = 48;
  const inner = size - pad * 2;
  const scale = inner / span;
  const offsetX = pad + (inner - spanX * scale) / 2;
  const offsetY = pad + (inner - spanY * scale) / 2;
  return {
    size,
    project(point) {
      return {
        x: offsetX + (point.x - minX) * scale,
        y: offsetY + (maxY - point.y) * scale,
      };
    },
  };
}
