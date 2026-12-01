import { describe, expect, it } from 'vitest';
import { farEnough, polylineWithDots, simplifyIndices, simplifyStroke, smoothPath, type PixelPoint } from '../geometry';

const segmentDistance = (p: PixelPoint, a: PixelPoint, b: PixelPoint): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** A 2,000-sample hand-drawn-like stroke: a wobbly spiral with sub-pixel jitter (seeded). */
const stroke = (n: number): PixelPoint[] => {
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 6;
    const r = 40 + i * 0.1;
    return { x: 400 + r * Math.cos(a) + rand() * 0.6, y: 300 + r * Math.sin(a) + rand() * 0.6 };
  });
};

describe('stroke geometry', () => {
  it('RDP keeps both ends and no dropped point strays more than epsilon from the kept line', () => {
    const points = stroke(800);
    const kept = simplifyIndices(points, 1.25);
    expect(kept[0]).toBe(0);
    expect(kept.at(-1)).toBe(points.length - 1);
    for (let k = 0; k < kept.length - 1; k += 1) {
      for (let i = kept[k] + 1; i < kept[k + 1]; i += 1) {
        expect(segmentDistance(points[i], points[kept[k]], points[kept[k + 1]])).toBeLessThanOrEqual(1.25 + 1e-9);
      }
    }
  });

  it('stores a 2,000-sample stroke in 300 points or fewer', () => {
    expect(simplifyStroke(stroke(2000)).length).toBeLessThanOrEqual(300);
    expect(simplifyStroke(stroke(2000), { maxPoints: 50 }).length).toBeLessThanOrEqual(50);
  });

  it('a straight line simplifies to its two ends; short inputs come back whole', () => {
    const line = Array.from({ length: 100 }, (_, i) => ({ x: i, y: 2 * i }));
    expect(simplifyIndices(line, 1)).toEqual([0, 99]);
    expect(simplifyIndices(line.slice(0, 2), 1)).toEqual([0, 1]);
  });

  it('smooths with cubic Béziers through every point, ending on the last', () => {
    const d = smoothPath([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }, { x: 30, y: 10 }]);
    expect(d.startsWith('M0,0')).toBe(true);
    expect(d.match(/C/g)).toHaveLength(3);
    expect(d).toContain(' 10,10C');
    expect(d.endsWith(' 30,10')).toBe(true);
    expect(smoothPath([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe('M1,2L3,4');
    expect(smoothPath([])).toBe('');
  });

  it('thins samples closer than the minimum distance', () => {
    expect(farEnough({ x: 0, y: 0 }, { x: 1, y: 1 }, 2)).toBe(false);
    expect(farEnough({ x: 0, y: 0 }, { x: 2, y: 0 }, 2)).toBe(true);
  });

  it('draws a placement preview as a polyline with a dot per point', () => {
    const { line, dots } = polylineWithDots([{ x: 0, y: 0 }, { x: 10, y: 5 }]);
    expect(line).toBe('M0,0L10,5');
    expect(dots.match(/M/g)).toHaveLength(2);
    expect(polylineWithDots([{ x: 0, y: 0 }]).line).toBe('');
  });
});
