import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureContentBox, observeContainerSize } from '../useContainerSize.js';

// The first measure, before any ResizeObserver report, must be the same box the observer reports (`contentRect`:
// padding excluded), or the chart would jump by the padding when the observer first fires.
describe('measureContentBox', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes the padding off the client box', () => {
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '8px', paddingRight: '12px', paddingTop: '4px', paddingBottom: '6px' }));
    expect(measureContentBox({ clientWidth: 820, clientHeight: 410 })).toEqual({ width: 800, height: 400 });
  });

  it('reads an unset or odd padding as 0 and never goes below 0', () => {
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '', paddingRight: 'auto', paddingTop: '30px', paddingBottom: '0px' }));
    expect(measureContentBox({ clientWidth: 640, clientHeight: 10 })).toEqual({ width: 640, height: 0 });
  });

  it('works without getComputedStyle (a non-browser host)', () => {
    vi.stubGlobal('getComputedStyle', undefined);
    expect(measureContentBox({ clientWidth: 300, clientHeight: 200 })).toEqual({ width: 300, height: 200 });
  });
});

// Headless Chrome under virtual time never gives a ResizeObserver a frame to report on, so the chart drew at width 0.
// The first size must come from the synchronous measure, before (and without) any observer report.
describe('observeContainerSize', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reports the measured size synchronously, then follows the observer', () => {
    let fire: ((entries: unknown[]) => void) | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px' }));
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: (entries: unknown[]) => void) { fire = cb; }
      observe() {}
      disconnect() { disconnect(); }
    });
    const sizes: unknown[] = [];
    const stop = observeContainerSize({ clientWidth: 1068, clientHeight: 480 }, (s: unknown) => sizes.push(s));
    expect(sizes).toEqual([{ width: 1068, height: 480 }]); // before any observer report
    fire!([{ contentRect: { width: 900, height: 480 } }]);
    expect(sizes).toEqual([{ width: 1068, height: 480 }, { width: 900, height: 480 }]);
    stop();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('still reports the first size where there is no ResizeObserver', () => {
    vi.stubGlobal('getComputedStyle', undefined);
    vi.stubGlobal('ResizeObserver', undefined);
    const sizes: unknown[] = [];
    observeContainerSize({ clientWidth: 640, clientHeight: 300 }, (s: unknown) => sizes.push(s))();
    expect(sizes).toEqual([{ width: 640, height: 300 }]);
  });
});
