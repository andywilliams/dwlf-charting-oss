import { describe, expect, it } from 'vitest';
import { buildPaneScales } from '../scales';
import type { ChartSpec } from '../types';

const bars = Array.from({ length: 10 }, (_, i) => ({ t: i * 86_400_000, o: 100 + i, h: 110 + i, l: 90 + i, c: 105 + i }));
const spec: ChartSpec = {
  panes: [
    { id: 'price', heightRatio: 3, yScale: { mode: 'auto' }, series: [{ key: 'p', type: 'ohlc', data: bars }] },
    { id: 'rsi', heightRatio: 1, yScale: { mode: 'fixed', min: 0, max: 100 }, series: [{ key: 'r', type: 'line', data: bars.map(b => ({ t: b.t, v: 50 })) }] },
  ],
};
const heights = { price: 300, rsi: 100 };

describe('buildPaneScales domainOverrides (axis drag zoom)', () => {
  it('uses a manual domain for its pane and leaves the others on their own', () => {
    const scales = buildPaneScales(spec, heights, { domainOverrides: { price: [50, 250] } });
    expect(scales.price.domain).toEqual([50, 250]);
    expect(scales.price.scale(150)).toBe(150);
    expect(scales.rsi.domain).toEqual([0, 100]);
  });

  it('can override a fixed pane too', () => {
    expect(buildPaneScales(spec, heights, { domainOverrides: { rsi: [20, 80] } }).rsi.domain).toEqual([20, 80]);
  });

  it('is the auto result again once the override is dropped (reset)', () => {
    const auto = buildPaneScales(spec, heights);
    const reset = buildPaneScales(spec, heights, { domainOverrides: {} });
    expect(reset.price.domain).toEqual(auto.price.domain);
    expect(reset.rsi.domain).toEqual(auto.rsi.domain);
  });

  it('ignores a broken override rather than drawing a broken axis', () => {
    const auto = buildPaneScales(spec, heights);
    expect(buildPaneScales(spec, heights, { domainOverrides: { price: [Number.NaN, 1] } }).price.domain).toEqual(auto.price.domain);
    expect(buildPaneScales(spec, heights, { domainOverrides: { price: [5, 5] } }).price.domain).toEqual(auto.price.domain);
  });
});
