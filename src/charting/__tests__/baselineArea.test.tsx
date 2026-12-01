import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DWLFChart, __computeSeriesHoverForTests } from '../../components';
import type { ChartSpec, PaneSpec, SeriesSpec } from '../types';
import { resolvePaneDomain } from '../scales';

vi.mock('../../hooks/useContainerSize', () => ({
  default: () => [{ current: null }, { width: 800, height: 400 }],
}));

// An area filled to a baseline (an "underwater" chart: unrealised profit and loss around 0). The part above is in
// `color`, the part below in `belowColor`, and the two meet at the interpolated crossing.
const T0 = Date.UTC(2024, 0, 1);
const DAY = 86400000;
const ABOVE = '#0a0a0a';
const BELOW = '#b0b0b0';
const pane = (series: SeriesSpec[], yScale: PaneSpec['yScale'] = { mode: 'auto' }): PaneSpec => ({ id: 'pnl', heightRatio: 1, yScale, series });
const pnl = (values: number[], style: SeriesSpec['style'] = {}): SeriesSpec => ({
  key: 'pnl',
  type: 'area',
  data: values.map((v, i) => ({ t: T0 + i * DAY, v })),
  style: { color: ABOVE, belowColor: BELOW, baseline: 0, ...style },
});

const render = (panes: PaneSpec[]) => renderToStaticMarkup(<DWLFChart spec={{ panes } as ChartSpec} />);
const pathFill = (markup: string, fill: string) => new RegExp(`<path d="([^"]+)" fill="${fill}"`).exec(markup)?.[1];
// d3 writes paths to 3 decimals, so positions compare to 0.01 px.
const points = (d: string) => [...d.matchAll(/([-\d.e]+),([-\d.e]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));

describe('area baseline', () => {
  it('puts the baseline in the auto-scaled domain, so it is on screen', () => {
    const [min] = resolvePaneDomain(pane([pnl([5, 8, 6], { baseline: 0 })]), { includeOverlaysInAutoScale: true });
    expect(min).toBeLessThanOrEqual(0);
    const [, max] = resolvePaneDomain(pane([pnl([-5, -8, -6], { baseline: 1 })]), { includeOverlaysInAutoScale: true });
    expect(max).toBeGreaterThanOrEqual(1);
    // without a baseline an area's domain is its values alone, as before
    const plain = { ...pnl([5, 8, 6]), style: { color: ABOVE } };
    expect(resolvePaneDomain(pane([plain]), { includeOverlaysInAutoScale: true })[0]).toBeGreaterThan(0);
  });

  it('fills above in color and below in belowColor, meeting at the crossing with no gap or overlap', () => {
    const markup = render([pane([pnl([10, -10, -10, 10])])]);
    const above = pathFill(markup, ABOVE);
    const below = pathFill(markup, BELOW);
    expect(above && below).toBeTruthy();
    const ys = (d: string) => points(d).map((p) => p.y);
    const baseY = Math.max(...ys(above as string)); // the above fill's lowest edge is the baseline
    expect(Math.min(...ys(below as string))).toBeCloseTo(baseY, 2); // and the below fill's highest edge
    // the crossings sit halfway between the points either side (10 to -10), at the baseline, in both fills
    const xs = points(above as string).map((p) => p.x);
    const step = (Math.max(...xs) - Math.min(...xs)) / 3;
    const crossings = (d: string) => points(d).filter((p) => Math.abs(p.y - baseY) < 0.01).map((p) => p.x);
    for (const fill of [above, below] as string[]) {
      const at = crossings(fill);
      expect(at.some((x) => Math.abs(x - (Math.min(...xs) + step / 2)) < 0.01)).toBe(true);
      expect(at.some((x) => Math.abs(x - (Math.min(...xs) + 2.5 * step)) < 0.01)).toBe(true);
    }
  });

  it('fills below in color when belowColor is unset, and draws only the side that has points', () => {
    const allBelow = render([pane([pnl([-1, -3, -2], { belowColor: undefined })])]);
    const paths = [...allBelow.matchAll(/<g class="area-baseline">(.*?)<\/g>/g)][0][1];
    expect(paths.match(/<path /g)).toHaveLength(1);
    expect(paths).toContain(`fill="${ABOVE}"`);
  });

  it('is ignored when fullHeight is set', () => {
    const markup = render([pane([pnl([10, -10, 10], { fullHeight: true })])]);
    expect(markup).not.toContain('area-baseline');
    expect(pathFill(markup, ABOVE)).toBeTruthy();
  });

  it('is ignored on a log pane when it is <= 0, filling to the floor as without it', () => {
    const log = { mode: 'auto', type: 'log' } as PaneSpec['yScale'];
    const withZero = render([pane([pnl([10, 100, 50], { baseline: 0 })], log)]);
    const without = render([pane([pnl([10, 100, 50], { baseline: undefined })], log)]);
    expect(withZero).not.toContain('area-baseline');
    expect(withZero).toBe(without);
    // a positive baseline on a log pane is drawn
    expect(render([pane([pnl([10, 100, 50], { baseline: 20 })], log)])).toContain('area-baseline');
  });

  it('clamps the fill to the pane where the baseline is not in the domain (fixed, or an overlay beside candles)', () => {
    // A plain area fills to the pane's floor; a baseline far below the pane must fill to that same edge, not past it.
    const maxY = (markup: string, fill: string) => Math.max(...points(pathFill(markup, fill) as string).map((p) => p.y));
    const fixed = { mode: 'fixed', min: 50, max: 150 } as PaneSpec['yScale'];
    const plainStyle = { color: BELOW };
    const both = (yScale: PaneSpec['yScale'], extra: SeriesSpec[] = []) => render([pane([
      ...extra,
      pnl([100, 120, 110], { baseline: 0 }),
      { ...pnl([100, 120, 110]), key: 'plain', style: plainStyle },
    ], yScale)]);
    const onFixed = both(fixed);
    expect(maxY(onFixed, ABOVE)).toBeCloseTo(maxY(onFixed, BELOW), 2);
    const candles = { key: 'c', type: 'ohlc' as const, data: [0, 1, 2].map((i) => ({ t: T0 + i * DAY, o: 100, h: 125, l: 95, c: 110 })) };
    const beside = both({ mode: 'auto' }, [candles]);
    expect(maxY(beside, ABOVE)).toBeCloseTo(maxY(beside, BELOW), 2);
  });

  it('follows the line to where it leaves the pane, as a clip would, not to the next point', () => {
    // fixed [0, 100], baseline 50: 90 -> 120 -> 90 leaves the top a third of the way along the first segment and
    // comes back two thirds of the way along the second.
    const markup = render([pane([pnl([90, 120, 90], { baseline: 50 })], { mode: 'fixed', min: 0, max: 100 })]);
    const pts = points(pathFill(markup, ABOVE) as string);
    const xs = pts.map((p) => p.x);
    const [x0, x2] = [Math.min(...xs), Math.max(...xs)];
    const step = (x2 - x0) / 2;
    const topY = Math.min(...pts.map((p) => p.y));
    const atTop = pts.filter((p) => Math.abs(p.y - topY) < 0.01).map((p) => p.x);
    expect(atTop.some((x) => Math.abs(x - (x0 + step / 3)) < 0.01)).toBe(true);
    expect(atTop.some((x) => Math.abs(x - (x0 + step + (2 * step) / 3)) < 0.01)).toBe(true);
  });

  it('leaves the hover value unchanged', () => {
    const series = pnl([10, -10, 10]);
    const hover = __computeSeriesHoverForTests(series, T0 + DAY);
    expect(hover.value).toBe(-10);
  });
});
