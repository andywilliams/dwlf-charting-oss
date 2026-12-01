import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DWLFChart } from '../../components';
import BrushAnnotationView from '../../components/overlays/BrushAnnotationView';
import { createBrushAnnotation, createHLineAnnotation } from '../../components/overlays/AnnotationLayer';
import { annotationFromDraft } from '../drafts';
import { resolveFractionalIndex, timeAtFractionalIndex } from '../../charting/scales';
import type { ChartSpec, PaneComputedScale, XScale } from '../../charting/types';

const DAY = 86_400_000;
const t0 = Date.UTC(2026, 0, 5);
const bars = Array.from({ length: 20 }, (_, i) => ({ t: t0 + i * DAY, o: 100 + i, h: 105 + i, l: 95 + i, c: 101 + i }));
const spec: ChartSpec = { panes: [{ id: 'price', heightRatio: 1, yScale: { mode: 'auto' }, series: [{ key: 'price', type: 'ohlc', data: bars }] }] };
const annotations = [createHLineAnnotation('BTC/USD', 'daily', 110)];

describe('DWLFChart drawing mode (server-rendered markup)', () => {
  it('with a tool armed: touch-action off, the preview layer drawn, existing annotations let the pointer through', () => {
    const markup = renderToStaticMarkup(<DWLFChart spec={spec} annotations={annotations} activeTool="brush" enablePanZoom />);
    expect(markup).toContain('touch-action:none');
    expect(markup).toContain('dwlf-chart-svg--drawing');
    expect(markup).toContain('class="dwlf-drawing-preview"');
    // The annotation layer's own style (its HLine price label is always pointer-events:none, so match the layer's).
    expect(markup).toContain('opacity:1;pointer-events:none;transition:none');
  });

  it('with no tool: nothing changes (no preview, touch left to the browser, annotations interactive)', () => {
    const markup = renderToStaticMarkup(<DWLFChart spec={spec} annotations={annotations} enablePanZoom />);
    expect(markup).not.toContain('touch-action');
    expect(markup).not.toContain('dwlf-drawing-preview');
    expect(markup).toContain('opacity:1;pointer-events:auto;transition:none');
  });

  it('ignores activeTool on a log price pane: annotations are linear-price objects', () => {
    const logSpec: ChartSpec = { panes: [{ ...spec.panes[0], yScale: { mode: 'auto', type: 'log' } }] };
    const markup = renderToStaticMarkup(<DWLFChart spec={logSpec} activeTool="fibRetracement" />);
    expect(markup).not.toContain('dwlf-drawing-preview');
    expect(markup).not.toContain('touch-action');
  });

  it('stays unarmed with no pane id "price" (nothing to draw on, so nothing is blocked)', () => {
    const other: ChartSpec = { panes: [{ ...spec.panes[0], id: 'main' }] };
    const markup = renderToStaticMarkup(<DWLFChart spec={other} activeTool="brush" enablePanZoom />);
    expect(markup).not.toContain('touch-action');
    expect(markup).not.toContain('dwlf-drawing-preview');
  });

  it('takes the preview colour from drawingStyle', () => {
    const markup = renderToStaticMarkup(<DWLFChart spec={spec} activeTool="trendline" drawingStyle={{ color: '#ff00aa', lineWidth: 3 }} />);
    expect(markup).toContain('stroke="#ff00aa"');
  });
});

describe('BrushAnnotationView', () => {
  const yScale = { scale: (v: number) => 500 - v, invert: (y: number) => 500 - y, domain: [0, 500], type: 'linear' } as unknown as PaneComputedScale;

  it('draws a curve (Catmull–Rom), not straight segments', () => {
    const xScale = ((t: number) => (t - t0) / DAY * 10) as unknown as XScale;
    const brush = createBrushAnnotation('X', 'daily', [0, 1, 2, 3].map((i) => ({ t: t0 + i * DAY, v: 100 + (i % 2) * 10 })));
    const markup = renderToStaticMarkup(<svg><BrushAnnotationView annotation={brush} xScale={xScale} yScale={yScale} /></svg>);
    expect(markup).toMatch(/d="M0,400C/);
  });

  it('with compressGaps, a point between two bars draws between them, not on the nearest bar', () => {
    const times = [t0, t0 + DAY, t0 + 4 * DAY]; // a gap after bar 1
    const xScale = ((i: number) => i * 100) as unknown as XScale;
    const timeToIndex = (t: number) => { const i = times.indexOf(t); return i === -1 ? undefined : i; };
    const brush = createBrushAnnotation('X', 'daily', [{ t: t0, v: 100 }, { t: t0 + 2.5 * DAY, v: 100 }]);
    const markup = renderToStaticMarkup(
      <svg><BrushAnnotationView annotation={brush} xScale={xScale} yScale={yScale} timeToIndex={timeToIndex} compressedTimes={times} indexToTime={(i) => times[i]} /></svg>,
    );
    // Halfway through the 3-day gap is index 1.5: 150px. The old snap drew it at bar 1 or 2 (100px or 200px).
    expect(markup).toContain('d="M0,400L150,400"');
  });
});

describe('timeAtFractionalIndex', () => {
  const times = [0, 10, 30, 60];
  it('inverts resolveFractionalIndex inside, before and after the bars', () => {
    for (const t of [0, 5, 10, 22, 59, -10, 75]) {
      expect(timeAtFractionalIndex(times, resolveFractionalIndex(times, t) as number)).toBeCloseTo(t, 9);
    }
    expect(timeAtFractionalIndex([], 1)).toBeUndefined();
    expect(timeAtFractionalIndex([5], 0)).toBe(5);
  });
});

describe('annotationFromDraft', () => {
  const ctx = { symbol: 'BTC/USD', timeframe: 'daily', color: '#123456' };
  const p = (time: number, price: number) => ({ time, price });

  it('builds the library\'s annotations from drafts, with the host\'s symbol and colour', () => {
    expect(annotationFromDraft({ tool: 'hline', points: [p(1, 100)] }, ctx)).toMatchObject({ type: 'hline', price: 100, symbol: 'BTC/USD', color: '#123456' });
    expect(annotationFromDraft({ tool: 'trendline', points: [p(1, 100), p(2, 110)] }, ctx)).toMatchObject({ type: 'trendline', time1: 1, price2: 110 });
    expect(annotationFromDraft({ tool: 'timerange', points: [p(9, 1), p(3, 1)] }, ctx)).toMatchObject({ time1: 3, time2: 9 });
    expect(annotationFromDraft({ tool: 'channel', points: [p(1, 100), p(2, 120)] }, ctx)).toMatchObject({ type: 'channel', priceOffset: 10 });
    expect(annotationFromDraft({ tool: 'pitchfork', points: [p(1, 1), p(2, 2), p(3, 3)] }, ctx)).toMatchObject({ type: 'pitchfork', time3: 3 });
    expect(annotationFromDraft({ tool: 'brush', points: [p(1, 1), p(2, 2)] }, ctx)).toMatchObject({ type: 'brush', points: [{ t: 1, v: 1 }, { t: 2, v: 2 }] });
    expect(annotationFromDraft({ tool: 'arrow', points: [p(1, 1), p(2, 2)] }, { ...ctx, text: 'Look' })).toMatchObject({ type: 'arrow', text: 'Look', color: '#123456' });
  });

  it('returns null for a tool without a factory, or too few points', () => {
    expect(annotationFromDraft({ tool: 'long_position', points: [p(1, 1), p(2, 2)] }, ctx)).toBeNull();
    expect(annotationFromDraft({ tool: 'trendline', points: [p(1, 1)] }, ctx)).toBeNull();
    expect(annotationFromDraft({ tool: 'brush', points: [p(1, 1)] }, ctx)).toBeNull();
  });
});
