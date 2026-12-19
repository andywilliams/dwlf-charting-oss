import { describe, expect, it } from 'vitest';
import { resolveAxisZoom } from '../useAxisZoom';

describe('resolveAxisZoom', () => {
  it('is off when absent or false', () => {
    expect(resolveAxisZoom(undefined)).toBeNull();
    expect(resolveAxisZoom(false)).toBeNull();
  });
  it('turns every part on for true', () => {
    expect(resolveAxisZoom(true)).toEqual({ price: true, time: true, controls: true });
  });
  it('keeps the parts an object names, defaulting the rest on', () => {
    expect(resolveAxisZoom({ controls: false })).toEqual({ price: true, time: true, controls: false });
    expect(resolveAxisZoom({ price: ['price'] })).toEqual({ price: ['price'], time: true, controls: true });
  });
  it('is off when every part is off', () => {
    expect(resolveAxisZoom({ price: [], time: false, controls: false })).toBeNull();
  });
});
