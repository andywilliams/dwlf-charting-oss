// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { DWLFChart } from '../../components';
import type { ChartSpec, PaneGuide } from '../types';

const WIDTH = 390;
vi.mock('../../hooks/useContainerSize', () => ({ default: () => [{ current: null }, { width: 390, height: 400 }] }));

const DAY = 86_400_000;
const START = Date.UTC(2024, 0, 1);
const candles = Array.from({ length: 60 }, (_, i) => ({ t: START + i * DAY, o: 100, h: 120, l: 80, c: 101 }));
const guide = (label: string, y: number, day: number): PaneGuide => ({ label, y, dashed: true, startTime: START + day * DAY });
const specWith = (guides: PaneGuide[]): ChartSpec => ({
  panes: [{ id: 'price', heightRatio: 1, yScale: { mode: 'auto' }, series: [{ key: 'price', type: 'ohlc', data: candles }], guides }],
});
const draw = (guides: PaneGuide[], more: object = {}) => {
  const markup = renderToStaticMarkup(<DWLFChart spec={specWith(guides)} {...more} />);
  return {
    lines: markup.match(/stroke-dasharray="4 4"/g)?.length ?? 0,
    labels: [...markup.matchAll(/<text x="([\d.]+)" y="[\d.]+" fill="[^"]+" font-size="11">([^<]+)</g)].map(([, x, text]) => ({ x: Number(x), text })),
  };
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('level labels on the chart', () => {
  it.each([['light', false], ['dark', true]])('draws every line, and one label for two that would touch (%s)', (_name, darkMode) => {
    const { lines, labels } = draw([guide('W 61.8%', 100, 0), guide('W 65%', 99, 0), guide('W 78.6%', 90, 0)], { darkMode });
    expect(lines).toBe(3);
    expect(labels).toEqual([{ x: 12, text: 'W 61.8% / 65%' }, { x: 12, text: 'W 78.6%' }]);
  });

  it.each([['real time', false], ['compressed gaps', true]])('keeps two legs apart when both start before the visible candles (%s)', (_name, compressGaps) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    const guides = [guide('W 61.8%', 100, 2), guide('D 65%', 99, 5), guide('D 61.8%', 98.8, 5)];
    act(() => root.render(<DWLFChart spec={specWith(guides)} timeframe="daily" enablePanZoom initialVisibleCount={20} extraRightSlots={5} compressGaps={compressGaps} />));
    const labels = [...host.querySelectorAll('g > line + text')].map(({ textContent }) => textContent);
    act(() => root.unmount());
    expect(labels).toEqual(['W 61.8%', 'D 65% / 61.8%']);
  });

  it.each([['real time', false], ['compressed gaps', true]])('fits the label of a line that starts at the last candle (%s)', (_name, compressGaps) => {
    const { lines, labels } = draw([guide('W 127.2%', 100, 58)], { compressGaps });
    expect(lines).toBe(1);
    expect(labels[0].x + labels[0].text.length * 7.2).toBeLessThanOrEqual(WIDTH - 40 + 1);
  });
});
