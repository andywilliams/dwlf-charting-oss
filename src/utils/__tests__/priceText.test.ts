import { describe, expect, it } from 'vitest';
import { formatPriceLabel, formatRangeLabel, tickDecimals } from '../priceText';

describe('formatPriceLabel', () => {
  it.each([
    [64250.129, '64250.13'], [101.5, '101.50'], [1, '1.00'], [0, '0.00'], [-3.456, '-3.46'],
    [0.5, '0.5000'], [0.12345, '0.1235'], [0.0021654, '0.002165'], [-0.0021654, '-0.002165'], [0.00000012345, '0.0000001235'], [5.551115123125783e-17, '0.00'],
  ])('writes %d as %s', (price, text) => {
    expect(formatPriceLabel(price)).toBe(text);
  });
});

describe('formatRangeLabel', () => {
  it('uses the decimals of the prices, not of their difference', () => {
    expect(formatRangeLabel(101.2, 101.55)).toBe('0.35');
    expect(formatRangeLabel(0.002165, 0.002201)).toBe('0.000036');
  });

  it('is the same from either end', () => {
    expect(formatRangeLabel(12, 10)).toBe(formatRangeLabel(10, 12));
  });
});

describe('tickDecimals', () => {
  it.each([
    [[0.1, 0.12, 0.14], 2], [[0.002, 0.0022, 0.0024], 4], [[0.0021, 0.00215, 0.0022], 5], [[0, 0.5], 2], [[], 2],
  ])('writes %j with %d decimals', (ticks, decimals) => {
    expect(tickDecimals(ticks)).toBe(decimals);
  });
});
