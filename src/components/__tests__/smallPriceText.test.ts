import { describe, expect, it } from 'vitest';
import { __computeSeriesHoverForTests as hoverOf, crosshairText } from '../DWLFChart';

const display = (series: object) => hoverOf({ key: 's', ...series } as never, 0)?.display;

describe('hover text', () => {
  it.each([
    ['candle', { type: 'ohlc', data: [{ t: 0, o: 0.002165, h: 0.0022, l: 0.0021, c: 0.00215 }] }, 'O 0.002165  H 0.002200  L 0.002100  C 0.002150'],
    ['line', { type: 'line', data: [{ t: 0, v: 0.0021654 }] }, '0.002165'],
    ['line from 1 up', { type: 'line', data: [{ t: 0, v: 12.345 }] }, '12.35'],
    ['line at zero', { type: 'line', data: [{ t: 0, v: 0.1 + 0.2 - 0.3 }] }, '0.00'],
    ['marker', { type: 'marker', data: [{ t: 0, v: 0.0021654, label: 'Low' }] }, 'Low 0.002165'],
    ['position', { type: 'position', data: [{ start: 0, entry: 0.002, stop: 0.0019, target: 0.0025 }] }, 'Entry 0.002000  Stop 0.001900  Target 0.002500'],
  ])('writes a %s', (...row) => {
    expect(display(row[1])).toBe(row[2]);
  });
});

describe('crosshairText', () => {
  it.each([
    ['a scale far below 1', 0.0021654, { type: 'linear', domain: [0.0013, 0.0028] }, '0.002165'],
    ['its zero', 1e-17, { type: 'linear', domain: [-0.002, 0.0028] }, '0.000000'],
    ['a scale that passes 1', 0.5, { type: 'linear', domain: [0, 95] }, '0.50'],
    ['a log scale', 0.0021654, { type: 'log', domain: [0.0013, 0.0028] }, '0.002165'],
  ])('writes a price on %s', (...row) => {
    expect(crosshairText(row[1], row[2] as never)).toBe(row[3]);
  });
});
