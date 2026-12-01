import { describe, expect, it } from 'vitest';
import { chartDrawingConverter, drawingSnaps, type ChartConverterInput } from '../chartConverter';
import { ALL_DRAWING_TOOLS, type DrawingTool } from '../registry';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 5);
const tool = (id: string) => ALL_DRAWING_TOOLS.find((t) => t.id === id) as DrawingTool;
// Time axis: 10px a day from T0. Price pane 100px tall from y = 20, price = 200 - (y - top).
const timeX = Object.assign((t: number) => ((t - T0) / DAY) * 10, { invert: (x: number) => new Date(T0 + (x / 10) * DAY) });
const pane = { y: 20, height: 100 };
const scale = { scale: (v: number) => 200 - v, invert: (y: number) => 200 - y };
const times = Array.from({ length: 10 }, (_, i) => T0 + i * DAY);
const base: ChartConverterInput = { pane, scale, xScale: timeX, times, snap: false };

describe('drawingSnaps', () => {
  it('point tools snap and freehand does not, unless snapToCandles says otherwise', () => {
    expect(drawingSnaps(tool('vline'), undefined)).toBe(true);
    expect(drawingSnaps(tool('trendline'), undefined)).toBe(true);
    expect(drawingSnaps(tool('brush'), undefined)).toBe(false);
    expect(drawingSnaps(tool('brush'), true)).toBe(true);
    expect(drawingSnaps(tool('vline'), false)).toBe(false);
  });
});

describe('chartDrawingConverter', () => {
  it('starts a gesture only inside the price pane, and holds price to its height after', () => {
    const c = chartDrawingConverter(base);
    expect(c.canStart?.(0, 19)).toBe(false);
    expect(c.canStart?.(0, 70)).toBe(true);
    expect(c.canStart?.(0, 121)).toBe(false);
    expect(c.toData(0, 500)?.price).toBe(100);
    expect(c.toData(0, -50)?.price).toBe(200);
  });

  it('keeps time between candles unless snapping, and round-trips through toPixel', () => {
    const free = chartDrawingConverter(base);
    expect(free.toData(25, 70)).toEqual({ time: T0 + 2.5 * DAY, price: 150 });
    expect(free.toPixel({ time: T0 + 2.5 * DAY, price: 150 })).toEqual({ x: 25, y: 70 });
    expect(chartDrawingConverter({ ...base, snap: true }).toData(26, 70)?.time).toBe(T0 + 3 * DAY);
  });

  it('under compressGaps: a fractional index between two bars gives the time between them; snapping rounds to a bar', () => {
    const indexToRaw = [T0, T0 + DAY, T0 + 4 * DAY]; // a 3-day gap after bar 1
    const indexX = Object.assign((i: number) => i * 100, { invert: (x: number) => x / 100 });
    const c = chartDrawingConverter({ ...base, xScale: indexX, indexToRaw });
    expect(c.toData(150, 70)?.time).toBe(T0 + 2.5 * DAY);
    expect(c.toPixel({ time: T0 + 2.5 * DAY, price: 150 })?.x).toBe(150);
    expect(chartDrawingConverter({ ...base, xScale: indexX, indexToRaw, snap: true }).toData(160, 70)?.time).toBe(T0 + 4 * DAY);
  });

  it('with no price pane: nothing starts and nothing converts', () => {
    const c = chartDrawingConverter({ ...base, pane: undefined, scale: undefined });
    expect(c.canStart?.(0, 50)).toBe(false);
    expect(c.toData(0, 50)).toBeNull();
    expect(c.toPixel({ time: T0, price: 1 })).toBeNull();
  });
});
