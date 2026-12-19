import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DWLFChart } from '../../components';
import type { ChartSpec } from '../types';

const bars = Array.from({ length: 30 }, (_, i) => ({ t: Date.UTC(2026, 0, 1) + i * 86_400_000, o: 100 + i, h: 110 + i, l: 90 + i, c: 105 + i }));
const spec: ChartSpec = { panes: [{ id: 'price', heightRatio: 1, yScale: { mode: 'auto' }, series: [{ key: 'p', type: 'ohlc', data: bars }] }] };

describe('axisZoom is opt-in', () => {
  // An unmeasured chart's fallback time scale reads the clock: pin it so two renders compare.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 11, 17)); });
  afterEach(() => { vi.useRealTimers(); });

  it('treats axisZoom={false} exactly as absent (the existing snapshot pins absent against main)', () => {
    const before = renderToStaticMarkup(<DWLFChart spec={spec} enablePanZoom />);
    expect(before).not.toContain('dwlf-axis-zoom');
    // false is the same as absent.
    expect(renderToStaticMarkup(<DWLFChart spec={spec} enablePanZoom axisZoom={false} />)).toBe(before);
  });

  it('renders nothing extra on the server, where the chart is never measured (DOM behaviour: axisZoomGestures.test)', () => {
    const off = renderToStaticMarkup(<DWLFChart spec={spec} enablePanZoom />);
    const on = renderToStaticMarkup(<DWLFChart spec={spec} enablePanZoom axisZoom />);
    // The server never measures the container (width 0), so there are no strips to draw; the chart is otherwise identical.
    expect(on).toBe(off);
  });
});
