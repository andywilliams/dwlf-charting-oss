import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureContentBox } from '../useContainerSize.js';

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
