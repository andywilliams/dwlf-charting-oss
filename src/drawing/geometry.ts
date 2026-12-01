/**
 * Stroke geometry for freehand drawing (DWLF-998), all in screen pixels: thinning samples while a
 * stroke is captured, simplifying it on commit, and smoothing it when drawn.
 */

export interface PixelPoint {
  x: number;
  y: number;
}

const distSq = (a: PixelPoint, b: PixelPoint): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Squared distance from `p` to the segment a–b. */
const segmentDistSq = (p: PixelPoint, a: PixelPoint, b: PixelPoint): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return distSq(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return distSq(p, { x: a.x + t * dx, y: a.y + t * dy });
};

/** True when `next` is at least `minDistance` px from `last`: the 2px thinning applied while capturing. */
export const farEnough = (last: PixelPoint, next: PixelPoint, minDistance: number): boolean =>
  distSq(last, next) >= minDistance * minDistance;

/**
 * Ramer–Douglas–Peucker: the indices of the points to keep so no dropped point lies more than
 * `epsilon` px from the simplified line. Iterative, so a long stroke cannot overflow the stack.
 * The first and last points are always kept.
 */
export const simplifyIndices = (points: readonly PixelPoint[], epsilon: number): number[] => {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const epsSq = epsilon * epsilon;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop() as [number, number];
    let worst = -1;
    let worstSq = epsSq;
    for (let i = first + 1; i < last; i += 1) {
      const d = segmentDistSq(points[i], points[first], points[last]);
      if (d > worstSq) {
        worst = i;
        worstSq = d;
      }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => { if (k) out.push(i); });
  return out;
};

export interface SimplifyStrokeOptions {
  /** Starting tolerance in px (default 1.25). */
  epsilon?: number;
  /** The most points a stroke keeps (default 300); the tolerance grows until it fits. */
  maxPoints?: number;
}

/** The indices of a stroke's points to store: RDP at ~1.25px, loosened until at most `maxPoints` remain. */
export const simplifyStroke = (points: readonly PixelPoint[], { epsilon = 1.25, maxPoints = 300 }: SimplifyStrokeOptions = {}): number[] => {
  let eps = epsilon;
  let kept = simplifyIndices(points, eps);
  while (kept.length > Math.max(2, maxPoints)) {
    eps *= 1.5;
    kept = simplifyIndices(points, eps);
  }
  return kept;
};

const fmt = (n: number): string => (Math.round(n * 100) / 100).toString();

/**
 * An SVG path through every point, smoothed as a Catmull–Rom spline (as cubic Béziers), so a stroke
 * stored as a few hundred points draws as a curve rather than straight segments. Old strokes
 * (snapped to candles) draw through the same points, only rounder.
 */
export const smoothPath = (points: readonly PixelPoint[]): string => {
  const n = points.length;
  if (n === 0) return '';
  const [p0] = points;
  if (n === 1) return `M${fmt(p0.x)},${fmt(p0.y)}l0.01,0`;
  if (n === 2) return `M${fmt(p0.x)},${fmt(p0.y)}L${fmt(points[1].x)},${fmt(points[1].y)}`;
  const parts = [`M${fmt(p0.x)},${fmt(p0.y)}`];
  for (let i = 0; i < n - 1; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const a = points[i];
    const b = points[i + 1];
    const next = points[Math.min(n - 1, i + 2)];
    const c1x = a.x + (b.x - prev.x) / 6;
    const c1y = a.y + (b.y - prev.y) / 6;
    const c2x = b.x - (next.x - a.x) / 6;
    const c2y = b.y - (next.y - a.y) / 6;
    parts.push(`C${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(b.x)},${fmt(b.y)}`);
  }
  return parts.join('');
};

/** A straight path through the points (a placement preview), with a small dot on each. */
export const polylineWithDots = (points: readonly PixelPoint[], radius = 3): { line: string; dots: string } => {
  const line = points.length >= 2 ? points.map((p, i) => `${i ? 'L' : 'M'}${fmt(p.x)},${fmt(p.y)}`).join('') : '';
  const dots = points
    .map((p) => `M${fmt(p.x - radius)},${fmt(p.y)}a${radius},${radius} 0 1,0 ${radius * 2},0a${radius},${radius} 0 1,0 ${-radius * 2},0`)
    .join('');
  return { line, dots };
};
