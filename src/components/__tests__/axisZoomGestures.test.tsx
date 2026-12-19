// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import DWLFChart, { type DwlfChartHandle, type DWLFChartProps } from '../DWLFChart';
import type { ChartSpec } from '../../charting/types';

/**
 * Axis drag zoom gestures in a DOM (DWLF-1090). jsdom does no layout, so the container and svg report a fixed
 * 1000x500 box; that is enough for the strips to render and for every pixel the handlers read.
 */
const W = 1000;
const H = 500;
const DAY = 86_400_000;
const bars = Array.from({ length: 300 }, (_, i) => {
  const c = 100 + 20 * Math.sin(i / 15) + i * 0.1;
  return { t: Date.UTC(2026, 0, 1) + i * DAY, o: c - 1, h: c + 2, l: c - 2, c };
});
const rsiPane = { id: 'rsi', heightRatio: 1, yScale: { mode: 'fixed' as const, min: 0, max: 100 }, series: [{ key: 'r', type: 'line' as const, data: bars.map(b => ({ t: b.t, v: 50 })) }] };
const pricePane = { id: 'price', heightRatio: 3, yScale: { mode: 'auto' as const }, series: [{ key: 'p', type: 'ohlc' as const, data: bars }] };
const specWithRsi: ChartSpec = { panes: [pricePane, rsiPane] };
const specPriceOnly: ChartSpec = { panes: [pricePane] };

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => W });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => H });
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H, toJSON: () => ({}) }) as DOMRect;
  if (typeof (globalThis as any).PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    (globalThis as any).PointerEvent = PointerEventPolyfill;
  }
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  // Drag updates apply at once rather than on the next frame.
  vi.stubGlobal('requestAnimationFrame', undefined);
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.unstubAllGlobals();
});

const render = (props: Partial<DWLFChartProps> & { spec: ChartSpec }) => {
  const ref = createRef<DwlfChartHandle>();
  const spies = { viewport: vi.fn(), axisZoom: vi.fn(), canvasClick: vi.fn() };
  const element = (p: Partial<DWLFChartProps> & { spec: ChartSpec }) => (
    <DWLFChart
      ref={ref}
      timeframe="daily"
      enablePanZoom
      initialVisibleCount={160}
      extraRightSlots={30}
      onViewportChange={spies.viewport}
      onAxisZoomChange={spies.axisZoom}
      onChartCanvasClick={spies.canvasClick}
      {...p}
    />
  );
  act(() => {
    root = createRoot(host!);
    root.render(element(props));
  });
  const rerender = (next: Partial<DWLFChartProps> & { spec: ChartSpec }) => act(() => root!.render(element(next)));
  return { ref, spies, rerender };
};

const q = (selector: string) => host!.querySelector(selector) as Element;
const svg = () => q('svg.dwlf-chart-svg');
const pointer = (el: Element, type: string, x: number, y: number, extra: PointerEventInit = {}) => act(() => {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', ...extra }));
});
const mouse = (el: Element, type: string, x: number, y: number, buttons = 0) => act(() => {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons }));
});
const drag = (el: Element, from: [number, number], to: [number, number]) => {
  pointer(el, 'pointerdown', ...from);
  pointer(el, 'pointermove', from[0] + (to[0] - from[0]) / 2, from[1] + (to[1] - from[1]) / 2);
  pointer(el, 'pointermove', ...to);
  pointer(el, 'pointerup', ...to);
};
const lastViewport = (spy: ReturnType<typeof vi.fn>) => {
  const v = spy.mock.calls.at(-1)?.[0];
  return v ? { start: v.startIndex, end: v.endIndex } : null;
};
const DEFAULT_WINDOW = { start: 330 - 160, end: 330 };

describe('axis drag zoom in a DOM', () => {
  it('renders price strips per pane, a time strip and the corner, only when asked', () => {
    render({ spec: specWithRsi });
    expect(host!.querySelectorAll('.dwlf-axis-zoom-strip').length).toBe(0);
    expect(q('.dwlf-y-axis').getAttribute('pointer-events')).toBeNull();
    act(() => root!.unmount());
    root = null;
    render({ spec: specWithRsi, axisZoom: true });
    expect(host!.querySelectorAll('.dwlf-axis-zoom-strip--price').length).toBe(2);
    expect(host!.querySelectorAll('.dwlf-axis-zoom-strip--time').length).toBe(1);
    expect(q('.dwlf-axis-zoom-controls')).not.toBeNull();
    expect(q('.dwlf-y-axis').getAttribute('pointer-events')).toBe('none');
  });

  it('a price-axis drag up stretches that pane only, without panning or clicking', () => {
    const { ref, spies } = render({ spec: specWithRsi, axisZoom: true });
    const viewportCalls = spies.viewport.mock.calls.length;
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    const domains = ref.current!.getPriceDomains();
    expect(Object.keys(domains)).toEqual(['price']);
    const state = spies.axisZoom.mock.calls.at(-1)?.[0];
    expect(state).toEqual({ priceDomains: domains, timeDefault: true });
    expect(spies.canvasClick).not.toHaveBeenCalled();
    expect(spies.viewport.mock.calls.length).toBe(viewportCalls);
    expect(q('.dwlf-axis-zoom-button--auto').getAttribute('data-active')).toBe('true');
    expect(q('.dwlf-axis-zoom-button--reset')).not.toBeNull();
  });

  it('a press under the drag threshold changes nothing', () => {
    const { ref } = render({ spec: specWithRsi, axisZoom: true });
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 202]);
    expect(ref.current!.getPriceDomains()).toEqual({});
  });

  it('a time-axis drag right zooms in with the right edge fixed; a double-click resets it', () => {
    const { spies } = render({ spec: specWithRsi, axisZoom: true });
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
    const time = q('.dwlf-axis-zoom-strip--time');
    drag(time, [500, H - 10], [750, H - 10]);
    const zoomed = lastViewport(spies.viewport)!;
    expect(zoomed.end).toBe(DEFAULT_WINDOW.end);
    expect(zoomed.end - zoomed.start).toBeLessThan(160);
    expect(spies.axisZoom.mock.calls.at(-1)?.[0].timeDefault).toBe(false);
    pointer(time, 'pointerdown', 500, H - 10);
    pointer(time, 'pointerup', 500, H - 10);
    pointer(time, 'pointerdown', 501, H - 10);
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
  });

  it('a plot pan released over an axis ends (it does not keep panning with no button held)', () => {
    const { spies } = render({ spec: specWithRsi, axisZoom: true });
    mouse(svg(), 'mousedown', 300, 200, 1);
    mouse(svg(), 'mousemove', 500, 200, 1);
    const panned = lastViewport(spies.viewport)!;
    expect(panned.start).toBeLessThan(DEFAULT_WINDOW.start);
    mouse(q('.dwlf-axis-zoom-strip--price'), 'mouseup', W - 20, 200);
    mouse(svg(), 'mousemove', 800, 200, 0);
    expect(lastViewport(spies.viewport)).toEqual(panned);
  });

  it('a plot pan drags the latest bar most of the way across, leaving blank future; ⟲ and double-click return', () => {
    const { ref, spies } = render({ spec: specWithRsi, axisZoom: true });
    const panFarLeft = () => {
      for (let i = 0; i < 2; i += 1) {
        mouse(svg(), 'mousedown', 900, 200, 1);
        mouse(svg(), 'mousemove', 20, 200, 1);
        mouse(svg(), 'mouseup', 20, 200);
      }
    };
    panFarLeft();
    // 300 bars, 160 wide: only the left tenth (16 bars) still shows bars; 144 blank slots after the last.
    expect(lastViewport(spies.viewport)).toEqual({ start: 284, end: 444 });
    expect(host!.querySelectorAll('.dwlf-candles *').length).toBeGreaterThan(0);
    // The future is labelled on the time axis like the past.
    expect(host!.querySelectorAll('.dwlf-x-axis text').length).toBeGreaterThan(2);
    // A time-axis zoom out keeps that far right edge, also zooming right out (it stops at the widest window).
    drag(q('.dwlf-axis-zoom-strip--time'), [500, H - 10], [400, H - 10]);
    expect(lastViewport(spies.viewport)!.end).toBe(444);
    drag(q('.dwlf-axis-zoom-strip--time'), [900, H - 10], [10, H - 10]);
    expect(lastViewport(spies.viewport)).toEqual({ start: 444 - 330, end: 444 });
    act(() => ref.current!.resetView());
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
    panFarLeft();
    const strip = q('.dwlf-axis-zoom-strip--time');
    pointer(strip, 'pointerdown', 500, H - 10);
    pointer(strip, 'pointerup', 500, H - 10);
    pointer(strip, 'pointerdown', 500, H - 10);
    pointer(strip, 'pointerup', 500, H - 10);
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
  });

  it('without axisZoom a pan stops at the default blank slots, as before; turning it off pulls a far pan back', () => {
    const { spies, rerender } = render({ spec: specWithRsi });
    for (let i = 0; i < 2; i += 1) {
      mouse(svg(), 'mousedown', 900, 200, 1);
      mouse(svg(), 'mousemove', 20, 200, 1);
      mouse(svg(), 'mouseup', 20, 200);
    }
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
    rerender({ spec: specWithRsi, axisZoom: true });
    for (let i = 0; i < 2; i += 1) {
      mouse(svg(), 'mousedown', 900, 200, 1);
      mouse(svg(), 'mousemove', 20, 200, 1);
      mouse(svg(), 'mouseup', 20, 200);
    }
    expect(lastViewport(spies.viewport)!.end).toBe(444);
    rerender({ spec: specWithRsi });
    expect(lastViewport(spies.viewport)!.end).toBe(330);
    // futurePan: false keeps axis drag with the old pan limit.
    rerender({ spec: specWithRsi, axisZoom: { futurePan: false } });
    for (let i = 0; i < 2; i += 1) {
      mouse(svg(), 'mousedown', 900, 200, 1);
      mouse(svg(), 'mousemove', 20, 200, 1);
      mouse(svg(), 'mouseup', 20, 200);
    }
    expect(lastViewport(spies.viewport)!.end).toBe(330);
    expect(host!.querySelectorAll('.dwlf-axis-zoom-strip--time').length).toBe(1);
  });

  it('without axisZoom a pointercancel leaves the crosshair as before (mouseleave still clears it)', () => {
    render({ spec: specWithRsi });
    mouse(svg(), 'mousemove', 400, 200);
    pointer(svg(), 'pointercancel', 400, 200);
    expect(q('.dwlf-crosshair-time-label')).not.toBeNull();
  });

  it('without futurePan a hover in the default blank slots reads as before (the last bar)', () => {
    render({ spec: specWithRsi });
    const rows = () => [...host!.querySelectorAll('.dwlf-pane-tooltip__row')].map(r => r.textContent ?? '');
    // The default view ends 30 blank slots past the last bar; the right edge is in them.
    mouse(svg(), 'mousemove', W - 30, 200);
    expect(rows().some(r => r.includes('O '))).toBe(true);
  });

  it('hovering the blank future shows its date but no last-bar values, and draws no price line', () => {
    const projection = { key: 'proj', type: 'line' as const, data: [{ t: bars[299].t, v: 130 }, { t: bars[299].t + 200 * DAY, v: 150 }] };
    const spec: ChartSpec = { panes: [{ ...pricePane, series: [...pricePane.series, projection] }, rsiPane] };
    render({ spec, axisZoom: true });
    for (let i = 0; i < 2; i += 1) {
      mouse(svg(), 'mousedown', 900, 200, 1);
      mouse(svg(), 'mousemove', 20, 200, 1);
      mouse(svg(), 'mouseup', 20, 200);
    }
    const rows = () => [...host!.querySelectorAll('.dwlf-pane-tooltip__row')].map(r => r.textContent ?? '');
    mouse(svg(), 'mousemove', 40, 200);
    expect(rows().some(r => r.includes('O '))).toBe(true);
    mouse(svg(), 'mousemove', 700, 200);
    expect(q('.dwlf-crosshair-time-label')).not.toBeNull();
    expect(rows().some(r => r.includes('O '))).toBe(false);
    // The projection reaches out there, so it still reads.
    expect(rows().some(r => /1[34]\d/.test(r))).toBe(true);
    // Only the price pane (snapped to the projection) has a price line; RSI has ended, so none there.
    expect(host!.querySelectorAll('.dwlf-crosshair-price-label').length).toBe(1);
  });

  it('in the blank future a position that has closed shows no values, and a hidden clickable series does not fire', () => {
    const position = { key: 'pos', type: 'position' as const, data: [{ start: bars[290].t, end: bars[296].t, entry: 120, stop: 110, target: 140 }] };
    const onMarkerClick = vi.fn();
    const hidden = { key: 'ev', type: 'line' as const, showInTooltip: false, onClick: onMarkerClick, data: [{ t: bars[295].t, v: 125 }] };
    const spec: ChartSpec = { panes: [{ ...pricePane, series: [...pricePane.series, position, hidden] }] };
    const { spies } = render({ spec, axisZoom: true });
    for (let i = 0; i < 2; i += 1) {
      mouse(svg(), 'mousedown', 900, 200, 1);
      mouse(svg(), 'mousemove', 20, 200, 1);
      mouse(svg(), 'mouseup', 20, 200);
    }
    const rows = () => [...host!.querySelectorAll('.dwlf-pane-tooltip__row')].map(r => r.textContent ?? '');
    mouse(svg(), 'mousemove', 700, 200);
    expect(rows().some(r => /Entry|Stop|Target|120/.test(r))).toBe(false);
    expect(host!.querySelectorAll('.dwlf-crosshair-price-label').length).toBe(0);
    mouse(svg(), 'click', 700, 200);
    expect(onMarkerClick).not.toHaveBeenCalled();
    expect(spies.canvasClick).toHaveBeenCalled();
  });

  it('a plot pan released over the time axis leaves no date label behind, and the pan carries on over it', () => {
    const { spies } = render({ spec: specWithRsi, axisZoom: true });
    mouse(svg(), 'mousemove', 400, 200);
    expect(q('.dwlf-crosshair-time-label')).not.toBeNull();
    mouse(svg(), 'mousedown', 400, 200, 1);
    const strip = q('.dwlf-axis-zoom-strip--time');
    mouse(strip, 'mousemove', 600, H - 10, 1);
    expect(lastViewport(spies.viewport)!.start).toBeLessThan(DEFAULT_WINDOW.start);
    mouse(strip, 'mouseup', 600, H - 10);
    expect(q('.dwlf-crosshair-time-label')).toBeNull();
    expect(q('.dwlf-crosshair')).toBeNull();
  });

  it('leaving the chart, or a cancelled pointer, clears the crosshair', () => {
    render({ spec: specWithRsi, axisZoom: true });
    mouse(svg(), 'mousemove', 400, 200);
    expect(q('.dwlf-crosshair-time-label')).not.toBeNull();
    act(() => { svg().dispatchEvent(new PointerEvent('pointerout', { bubbles: true, clientX: 400, clientY: H + 20, relatedTarget: document.body } as PointerEventInit)); });
    expect(q('.dwlf-crosshair-time-label')).toBeNull();
    mouse(svg(), 'mousemove', 400, 200);
    expect(q('.dwlf-crosshair-time-label')).not.toBeNull();
    pointer(svg(), 'pointercancel', 400, 200);
    expect(q('.dwlf-crosshair-time-label')).toBeNull();
  });

  it('once prices are manual, a plot drag also moves them vertically', () => {
    const { ref } = render({ spec: specWithRsi, axisZoom: true });
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    const before = ref.current!.getPriceDomains().price;
    mouse(svg(), 'mousedown', 400, 150, 1);
    mouse(svg(), 'mousemove', 400, 190, 1);
    mouse(svg(), 'mouseup', 400, 190);
    const after = ref.current!.getPriceDomains().price;
    expect(after[0]).toBeGreaterThan(before[0]);
    expect(after[1] - after[0]).toBeCloseTo(before[1] - before[0], 6);
  });

  it('⟲ (by keyboard) and the handle resetView() return time and prices to default', () => {
    const { ref, spies } = render({ spec: specWithRsi, axisZoom: true });
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    drag(q('.dwlf-axis-zoom-strip--time'), [500, H - 10], [750, H - 10]);
    const reset = q('.dwlf-axis-zoom-button--reset');
    expect(reset.getAttribute('tabindex')).toBe('0');
    act(() => { reset.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(ref.current!.getPriceDomains()).toEqual({});
    expect(lastViewport(spies.viewport)).toEqual(DEFAULT_WINDOW);
    expect(spies.axisZoom.mock.calls.at(-1)?.[0]).toEqual({ priceDomains: {}, timeDefault: true });
    expect(q('.dwlf-axis-zoom-button--reset')).toBeNull();

    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    act(() => ref.current!.resetView());
    expect(ref.current!.getPriceDomains()).toEqual({});
  });

  it('setPriceDomain restores a saved view; null returns the pane to auto; it refuses what it would not draw', () => {
    const logSpec: ChartSpec = { panes: [{ ...pricePane, yScale: { mode: 'auto', type: 'log' } }] };
    const { ref, rerender } = render({ spec: specWithRsi, axisZoom: true });
    act(() => ref.current!.setPriceDomain('price', [110, 120]));
    expect(ref.current!.getPriceDomains()).toEqual({ price: [110, 120] });
    act(() => ref.current!.setPriceDomain('price', null));
    expect(ref.current!.getPriceDomains()).toEqual({});
    act(() => ref.current!.setPriceDomain('nope', [110, 120]));
    expect(ref.current!.getPriceDomains()).toEqual({});
    rerender({ spec: logSpec, axisZoom: true });
    // A log pane with a bound <= 0 would draw linear: refused, so nothing is reported and A / ⟲ stay off.
    act(() => ref.current!.setPriceDomain('price', [0, 120]));
    expect(ref.current!.getPriceDomains()).toEqual({});
    expect(q('.dwlf-axis-zoom-button--reset')).toBeNull();
    const labels = [...host!.querySelectorAll('.dwlf-y-axis text')].map(t => Number(t.textContent));
    expect(Math.min(...labels)).toBeGreaterThan(0);
    act(() => ref.current!.setPriceDomain('price', [50, 500]));
    expect(ref.current!.getPriceDomains()).toEqual({ price: [50, 500] });
  });

  it('setPriceDomain before the bars arrive is kept and applied when they do', () => {
    const empty: ChartSpec = { panes: [{ ...pricePane, series: [{ key: 'p', type: 'ohlc', data: [] }] }, rsiPane] };
    const { ref, rerender } = render({ spec: empty, axisZoom: true });
    act(() => ref.current!.setPriceDomain('price', [110, 120]));
    expect(ref.current!.getPriceDomains()).toEqual({});
    rerender({ spec: specWithRsi, axisZoom: true });
    expect(ref.current!.getPriceDomains()).toEqual({ price: [110, 120] });
    const labels = [...host!.querySelectorAll('.dwlf-y-axis')[0].querySelectorAll('text')].map(t => Number(t.textContent));
    expect(Math.min(...labels)).toBeGreaterThanOrEqual(110);
    expect(Math.max(...labels)).toBeLessThanOrEqual(120);
  });

  it('setPriceDomain while a host range is set and bars are loading waits for pan/zoom to take over', () => {
    const empty: ChartSpec = { panes: [{ ...pricePane, series: [{ key: 'p', type: 'ohlc', data: [] }] }, rsiPane] };
    const range = { startTime: bars[200].t, endTime: bars[260].t };
    const { ref, rerender } = render({ spec: empty, axisZoom: true, visibleRange: range, visibleRangeTransitionMs: 0 });
    act(() => ref.current!.setPriceDomain('price', [110, 120]));
    rerender({ spec: specWithRsi, axisZoom: true, visibleRange: range, visibleRangeTransitionMs: 0 });
    expect(ref.current!.getPriceDomains()).toEqual({});
    rerender({ spec: specWithRsi, axisZoom: true, visibleRangeTransitionMs: 0 });
    expect(ref.current!.getPriceDomains()).toEqual({ price: [110, 120] });
  });

  it('turning axisZoom off drops manual prices; setPriceDomain while off waits until it is on', () => {
    const { ref, rerender } = render({ spec: specWithRsi, axisZoom: true });
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    expect(Object.keys(ref.current!.getPriceDomains())).toEqual(['price']);
    rerender({ spec: specWithRsi, axisZoom: false });
    expect(ref.current!.getPriceDomains()).toEqual({});
    act(() => ref.current!.setPriceDomain('price', [110, 120]));
    expect(ref.current!.getPriceDomains()).toEqual({});
    rerender({ spec: specWithRsi, axisZoom: true });
    expect(ref.current!.getPriceDomains()).toEqual({ price: [110, 120] });
  });

  it('a removed pane takes its manual domain with it', () => {
    const { ref, rerender } = render({ spec: specWithRsi, axisZoom: true });
    const rsiStrip = host!.querySelectorAll('.dwlf-axis-zoom-strip--price')[1];
    drag(rsiStrip, [W - 20, 420], [W - 20, 400]);
    expect(Object.keys(ref.current!.getPriceDomains())).toEqual(['rsi']);
    rerender({ spec: specPriceOnly, axisZoom: true });
    expect(ref.current!.getPriceDomains()).toEqual({});
    expect(q('.dwlf-axis-zoom-button--reset')).toBeNull();
  });

  it('a new timeframe returns prices to auto', () => {
    const { ref, rerender } = render({ spec: specWithRsi, axisZoom: true });
    drag(q('.dwlf-axis-zoom-strip--price'), [W - 20, 200], [W - 20, 80]);
    rerender({ spec: specWithRsi, axisZoom: true, timeframe: 'weekly' });
    expect(ref.current!.getPriceDomains()).toEqual({});
  });

  it('axisZoom.price can name the panes that get a strip', () => {
    render({ spec: specWithRsi, axisZoom: { price: ['price'] } });
    expect(host!.querySelectorAll('.dwlf-axis-zoom-strip--price').length).toBe(1);
  });
});
