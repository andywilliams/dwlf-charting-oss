import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AlertLineAnnotationView from '../AlertLineAnnotationView';
import BosLineAnnotationView from '../BosLineAnnotationView';
import CrossLineAnnotationView from '../CrossLineAnnotationView';
import FairValueGapAnnotationView from '../FairValueGapAnnotationView';
import HLineAnnotationView from '../HLineAnnotationView';
import OrderBlockAnnotationView from '../OrderBlockAnnotationView';
import RectangleAnnotationView from '../RectangleAnnotationView';

const LINE = { price: 0.0021654, showPrice: true, color: '#fff', lineStyle: 'solid', lineWidth: 1, time: 1000 };
const ZONE = { time: 1000, startTime: 1000, endTime: 2000, time1: 1000, time2: 2000, color: '#fff', fillOpacity: 0.2, lineStyle: 'solid', lineWidth: 1 };
const RANGE = { bottom: 0.002165, top: 0.002201, low: 0.002165, high: 0.002201, price1: 0.002165, price2: 0.002201 };

const textOf = (View: React.ComponentType<never>, annotation: object) => {
  const props = {
    annotation: { id: 'a', ...annotation },
    selected: true,
    xScale: Object.assign((t: number) => t / 10, { invert: (x: number) => x * 10, bandwidth: () => 10 }),
    yScale: { domain: [0, 1], scale: (v: number) => 150 - v * 10_000, invert: (v: number) => v },
    chartWidth: 400, chartHeight: 300, paneHeight: 300, darkMode: true,
    timeFormatter: String,
  };
  return renderToStaticMarkup(<svg>{React.createElement(View as React.ComponentType<object>, props)}</svg>);
};

describe('a price far below 1', () => {
  it.each([
    ['alert line', AlertLineAnnotationView], ['structure break', BosLineAnnotationView],
    ['cross line', CrossLineAnnotationView], ['horizontal line', HLineAnnotationView],
  ])('is readable on a %s', (...row) => {
    expect(textOf(row[1] as never, { ...LINE, bosType: 'BOS', direction: 'bullish', confirmed: true })).toContain('0.002165<');
  });

  it.each([
    ['fair value gap', FairValueGapAnnotationView], ['order block', OrderBlockAnnotationView], ['rectangle', RectangleAnnotationView],
  ])('gives a readable height on a %s', (...row) => {
    expect(textOf(row[1] as never, { ...ZONE, ...RANGE, direction: 'bullish', fvgType: 'bullish', blockType: 'bullish' })).toContain('0.000036<');
  });
});
