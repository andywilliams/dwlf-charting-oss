import { describe, expect, it } from 'vitest';
import {
  axisStrips,
  clampDomainSpan,
  isDefaultTimeWindow,
  isDoubleTap,
  panDomain,
  priceDragDomain,
  priceDragFactor,
  scaleDomainAboutCentre,
  timeDragFactor,
  timeDragWindow,
} from '../axisZoom';

const close = (actual: number[], expected: number[], digits = 9) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));
};

describe('priceDragFactor', () => {
  it('is 1 at the press point', () => expect(priceDragFactor(0, 400)).toBe(1));
  it('doubles the span for half a pane down (zoom out)', () => expect(priceDragFactor(200, 400)).toBe(2));
  it('halves the span for half a pane up (zoom in)', () => expect(priceDragFactor(-200, 400)).toBe(0.5));
  it('is clamped to 1/16..16', () => {
    expect(priceDragFactor(10_000, 400)).toBe(16);
    expect(priceDragFactor(-10_000, 400)).toBe(1 / 16);
  });
  it('is 1 with no pane height or a non-finite travel', () => {
    expect(priceDragFactor(100, 0)).toBe(1);
    expect(priceDragFactor(Number.NaN, 400)).toBe(1);
  });
});

describe('timeDragFactor', () => {
  it('drag right shows fewer bars (zoom in), drag left more (zoom out), as TradingView', () => {
    expect(timeDragFactor(500, 1000)).toBe(0.5);
    expect(timeDragFactor(-500, 1000)).toBe(2);
    expect(timeDragFactor(0, 1000)).toBe(1);
  });
});

describe('scaleDomainAboutCentre', () => {
  it('keeps the centre of a linear domain', () => {
    close(scaleDomainAboutCentre([100, 200], 2), [50, 250]);
    close(scaleDomainAboutCentre([100, 200], 0.5), [125, 175]);
  });
  it('stretches a log domain in decades, so it never reaches zero', () => {
    close(scaleDomainAboutCentre([10, 1000], 2, 'log'), [1, 10000]);
    const wide = scaleDomainAboutCentre([0.001, 1], 16, 'log');
    expect(wide[0]).toBeGreaterThan(0);
  });
  it('treats a log domain that touches zero as linear', () => {
    close(scaleDomainAboutCentre([0, 10], 2, 'log'), [-5, 15]);
  });
});

describe('clampDomainSpan', () => {
  const auto: [number, number] = [100, 200];
  it('leaves a span inside the limits alone', () => {
    expect(clampDomainSpan([120, 180], auto, 'linear', auto)).toEqual([120, 180]);
  });
  it('keeps the span at least 1/1000 of the auto span', () => {
    const d = clampDomainSpan([150, 150.00001], auto, 'linear', auto);
    expect(d[1] - d[0]).toBeCloseTo(0.1, 9);
  });
  it('keeps the span at most 50x the auto span, about its centre', () => {
    close(clampDomainSpan([-4850, 5150], auto, 'linear', auto), [-2350, 2650]);
  });
  it('returns the fallback for a broken domain', () => {
    expect(clampDomainSpan([Number.NaN, 1], auto, 'linear', [1, 2])).toEqual([1, 2]);
    expect(clampDomainSpan([5, 5], auto, 'linear', [1, 2])).toEqual([1, 2]);
    expect(clampDomainSpan([-1, 5], [1, 10], 'log', [1, 2])).toEqual([1, 2]);
  });
});

describe('priceDragDomain', () => {
  const base = { domain0: [100, 200] as [number, number], autoDomain: [100, 200] as [number, number], type: 'linear' as const, paneHeight: 400 };
  it('returns the press domain when the pointer comes back to the press point', () => {
    expect(priceDragDomain({ ...base, dy: 0 })).toEqual([100, 200]);
  });
  it('zooms out dragging down and in dragging up', () => {
    close(priceDragDomain({ ...base, dy: 200 }), [50, 250]);
    close(priceDragDomain({ ...base, dy: -200 }), [125, 175]);
  });
});

describe('panDomain', () => {
  it('moves the domain with the pointer: down shows higher prices', () => {
    close(panDomain([100, 200], 40, 400), [110, 210]);
    close(panDomain([100, 200], -40, 400), [90, 190]);
  });
  it('moves a log domain in decades', () => {
    close(panDomain([10, 1000], 200, 400, 'log'), [100, 10000]);
  });
});

describe('timeDragWindow', () => {
  const window0 = { start: 200, end: 400 };
  it('keeps the right edge and scales the count', () => {
    expect(timeDragWindow({ window0, dx: 500, plotWidth: 1000, maxCount: 460 })).toEqual({ start: 300, end: 400 });
    expect(timeDragWindow({ window0, dx: -500, plotWidth: 1000, maxCount: 460 })).toEqual({ start: 0, end: 400 });
  });
  it('stops zooming out at the first bar without moving the right edge', () => {
    expect(timeDragWindow({ window0, dx: -2000, plotWidth: 1000, maxCount: 460 })).toEqual({ start: 0, end: 400 });
  });
  it('never shows fewer than 5 bars', () => {
    expect(timeDragWindow({ window0: { start: 380, end: 400 }, dx: 10_000, plotWidth: 1000, maxCount: 460 })).toEqual({ start: 395, end: 400 });
    // One drag stretches at most 16x: 200 bars go to 13, not to 5.
    expect(timeDragWindow({ window0, dx: 10_000, plotWidth: 1000, maxCount: 460 })).toEqual({ start: 387, end: 400 });
  });
  it('returns the press window at the press point', () => {
    expect(timeDragWindow({ window0, dx: 0, plotWidth: 1000, maxCount: 460 })).toEqual(window0);
    // A window panned past the default blank slots keeps its right edge (DWLF-1090).
    expect(timeDragWindow({ window0: { start: 284, end: 444 }, dx: -100, plotWidth: 1000, maxCount: 330 }).end).toBe(444);
    // Zooming far out from there stops at the widest window, still ending where it did (a zoom, not a pan).
    expect(timeDragWindow({ window0: { start: 284, end: 444 }, dx: -2000, plotWidth: 1000, maxCount: 330 })).toEqual({ start: 114, end: 444 });
  });
});

describe('isDefaultTimeWindow', () => {
  it('is the latest initialVisibleCount slots', () => {
    expect(isDefaultTimeWindow({ start: 140, end: 300 }, 300, 160)).toBe(true);
    expect(isDefaultTimeWindow({ start: 139, end: 300 }, 300, 160)).toBe(false);
    expect(isDefaultTimeWindow({ start: 130, end: 290 }, 300, 160)).toBe(false);
    expect(isDefaultTimeWindow({ start: 0, end: 100 }, 100, 160)).toBe(true);
  });
});

describe('isDoubleTap', () => {
  it('is two presses within 300ms and 10px', () => {
    const a = { time: 1000, x: 10, y: 10 };
    expect(isDoubleTap(null, a)).toBe(false);
    expect(isDoubleTap(a, { time: 1250, x: 14, y: 13 })).toBe(true);
    expect(isDoubleTap(a, { time: 1400, x: 10, y: 10 })).toBe(false);
    expect(isDoubleTap(a, { time: 1100, x: 30, y: 10 })).toBe(false);
  });
});

describe('axisStrips', () => {
  const panes = [
    { id: 'price', y: 0, height: 300 },
    { id: 'rsi', y: 316, height: 184 },
  ];
  it('gives each pane a price strip, the foot a time strip and the corner the controls', () => {
    const strips = axisStrips({ width: 1000, height: 500, panes, price: true, time: true, controls: true });
    expect(strips).toEqual([
      { kind: 'price', paneId: 'price', x: 936, y: 0, width: 64, height: 300 },
      { kind: 'price', paneId: 'rsi', x: 936, y: 316, width: 64, height: 154 },
      { kind: 'time', x: 0, y: 470, width: 936, height: 30 },
      { kind: 'corner', x: 936, y: 470, width: 64, height: 30 },
    ]);
  });
  it('skips a pane that hides its price axis', () => {
    const strips = axisStrips({ width: 1000, height: 500, panes: [panes[0], { ...panes[1], hideYAxis: true }], price: true, time: false, controls: false });
    expect(strips.map(s => (s.kind === 'price' ? s.paneId : s.kind))).toEqual(['price']);
  });
  it('runs the time strip the full width without controls, and is larger for a coarse pointer', () => {
    const strips = axisStrips({ width: 1000, height: 500, panes, price: false, time: true, controls: false, coarse: true });
    expect(strips).toEqual([{ kind: 'time', x: 0, y: 460, width: 1000, height: 40 }]);
  });
  it('gives price strips only to the panes named', () => {
    const strips = axisStrips({ width: 1000, height: 500, panes, price: ['price'], time: false, controls: false });
    expect(strips.map(s => (s.kind === 'price' ? s.paneId : s.kind))).toEqual(['price']);
  });
  it('has nothing to hit before the chart is measured', () => {
    expect(axisStrips({ width: 0, height: 500, panes, price: true, time: true, controls: true })).toEqual([]);
  });
});
