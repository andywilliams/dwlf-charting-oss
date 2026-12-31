import { describe, expect, it } from 'vitest';
import { joinLabels, placeGuideLabels, type LabelledLine } from '../guideLabels';

const RIGHT = 350;
const WEEKLY = 1;
const DAILY = 2;
const line = (label: string, x: number, y: number, startTime?: number) => ({ label, x, y, startTime });
const place = (lines: Omit<LabelledLine, 'index'>[], more: object = {}) => {
  const placed = placeGuideLabels({ lines: lines.map((one, index) => ({ ...one, index })), right: RIGHT, paneHeight: 300, ...more });
  return lines.map((_, index) => placed.get(index) ?? null);
};
const widthOf = (text: string) => text.length * 7.2;

describe('joinLabels', () => {
  it.each([
    [['W 61.8%', 'W 65%'], 'W 61.8% / 65%'],
    [['D 65%', 'W 50.0%'], 'D 65% / W 50.0%'],
    [['Buy zone top', 'Buy zone bottom'], 'Buy zone top / bottom'],
    [['Buy zone', 'Buy zone top'], 'Buy zone / zone top'],
    [['80', '70'], '80 / 70'],
    [['Alert', 'Alert'], 'Alert'],
    [['W 38.2%', 'W 50.0%', 'W 61.8%', 'W 65%', 'W 78.6%'], 'W 38.2% / 50.0% / 61.8% +2'],
  ])('%j reads %s', (labels, text) => {
    expect(joinLabels(labels)).toBe(text);
  });
});

describe('placeGuideLabels', () => {
  it('leaves labels that do not touch where they are: far enough apart in height, or side by side', () => {
    expect(place([line('W 61.8%', 0, 100, WEEKLY), line('W 65%', 0, 111, WEEKLY), line('D 50.0%', 80, 100, DAILY)])).toEqual([
      { x: 12, text: 'W 61.8%' }, { x: 12, text: 'W 65%' }, { x: 92, text: 'D 50.0%' },
    ]);
  });

  it('joins labels that would touch and start together, on the top line, whatever order they come in', () => {
    expect(place([line('W 65%', 40, 108, WEEKLY), line('W 61.8%', 40, 100, WEEKLY)])).toEqual([null, { x: 52, text: 'W 61.8% / 65%' }]);
  });

  it('never joins a line a text height or more below the label', () => {
    expect(place([0, 8, 16, 24].map((down, i) => line(`L ${i}`, 0, 100 + down)))).toEqual([
      { x: 12, text: 'L 0 / 1' }, null, { x: 12, text: 'L 2 / 3' }, null,
    ]);
  });

  it('slides the later start past the earlier one, on its own line', () => {
    const [weekly, daily] = place([line('W 50.0%', 0, 100, WEEKLY), line('D 65%', 20, 104, DAILY)]);
    expect(weekly).toEqual({ x: 12, text: 'W 50.0%' });
    expect(daily!.text).toBe('D 65%');
    expect(daily!.x).toBeGreaterThan(12 + widthOf('W 50.0%'));
  });

  it('slides the earlier one left to make room, when both start near the right edge', () => {
    const [weekly, daily] = place([line('W 50.0%', 280, 100, WEEKLY), line('D 65%', 290, 104, DAILY)]);
    expect([weekly!.text, daily!.text]).toEqual(['W 50.0%', 'D 65%']);
    expect(weekly!.x + widthOf('W 50.0%')).toBeLessThan(daily!.x);
    expect(daily!.x + widthOf('D 65%')).toBeLessThanOrEqual(RIGHT);
  });

  it('joins them only when they do not fit side by side across the pane', () => {
    const placed = place(['Support', 'Resistance', 'W 61.8%', 'D 50.0%', 'Alert at 100', 'Last week'].map((label, i) => line(label, 0, 100 + i, i)));
    expect(placed.filter(Boolean).length).toBeLessThan(6);
    expect(placed.filter(Boolean).length).toBeGreaterThan(1);
  });

  it('slides a label left until it fits, when its line starts at the last candles', () => {
    const [label] = place([line('W 127.2%', 340, 100, WEEKLY)]);
    expect(label!.x + widthOf('W 127.2%')).toBeLessThanOrEqual(RIGHT);
    expect(label!.x).toBeGreaterThan(RIGHT - widthOf('W 127.2%') - 4);
  });

  it('keeps a joined label inside the top of the pane', () => {
    expect(place([line('W 61.8%', 0, 3, WEEKLY), line('W 65%', 0, 13, WEEKLY)])).toEqual([null, { x: 12, text: 'W 61.8% / 65%' }]);
  });

  it('slides a label past the pane title', () => {
    const [label] = place([line('80', 0, 15)], { title: { text: 'DSS', x: 12, baseline: 14, fontPx: 12 } });
    expect(label!.text).toBe('80');
    expect(label!.x).toBeGreaterThan(12 + widthOf('DSS'));
  });

  it('leaves a line outside the pane out of it, so it takes no visible label with it', () => {
    expect(place([line('W origin', 0, -3, WEEKLY), line('W 78.6%', 0, 4, WEEKLY)])).toEqual([{ x: 12, text: 'W origin' }, { x: 12, text: 'W 78.6%' }]);
  });
});

describe('while the chart moves', () => {
  const LEVELS: [string, number][] = [['origin', 0], ['38.2%', 38.2], ['50.0%', 50], ['61.8%', 61.8], ['65%', 65], ['78.6%', 78.6], ['127.2%', 127.2]];
  const legs = ({ weeklyX, dailyX, zoom }: { weeklyX: number; dailyX: number; zoom: number }) => [
    ...LEVELS.map(([name, at]) => line(`W ${name}`, Math.max(0, weeklyX), 150 + (at - 60) * zoom, WEEKLY)),
    ...LEVELS.map(([name, at]) => line(`D ${name}`, Math.max(0, dailyX), 150 + (70 - at) * zoom * 0.7, DAILY)),
  ];
  const boxesOf = (lines: Omit<LabelledLine, 'index'>[]) => place(lines)
    .flatMap((label, i) => (label && lines[i].y >= 0 && lines[i].y <= 300 ? [{ ...label, y: lines[i].y }] : []));

  it('at every zoom and drag position: no two labels touch, none is cut off, every level is named', () => {
    for (let zoom = 0.2; zoom < 4; zoom += 0.05) {
      for (let dailyX = -20; dailyX < 349; dailyX += 7) {
        const lines = legs({ weeklyX: dailyX - 120, dailyX, zoom });
        const boxes = boxesOf(lines);
        boxes.forEach((a, i) => {
          expect(a.x).toBeGreaterThanOrEqual(0);
          expect(a.x + widthOf(a.text)).toBeLessThanOrEqual(RIGHT + 0.5);
          boxes.slice(i + 1).forEach((b) => {
            const apart = Math.abs(a.y - b.y) >= 11 || a.x + widthOf(a.text) <= b.x || b.x + widthOf(b.text) <= a.x;
            expect(apart, `${a.text} and ${b.text} at zoom ${zoom}, x ${dailyX}`).toBe(true);
          });
        });
        const named = boxes.reduce((sum, { text }) => sum + text.split(' / ').length + Number(text.match(/ \+(\d+)$/)?.[1] ?? 0), 0);
        expect(named).toBe(lines.filter(({ y }) => y >= 0 && y <= 300).length);
      }
    }
  });

  it('dragging moves no label further than the chart moved, from one edge to the other, and changes no text', () => {
    let before: ReturnType<typeof place> | null = null;
    for (let dailyX = 349; dailyX > -60; dailyX -= 1) {
      const now = place([
        line('W 50.0%', Math.max(0, dailyX - 90), 100, WEEKLY),
        line('D 65%', Math.max(0, dailyX), 104, DAILY), line('D 61.8%', Math.max(0, dailyX), 110, DAILY),
      ]);
      now.forEach((label, i) => {
        expect(label?.text).toBe((before ?? now)[i]?.text);
        if (label && before) expect(Math.abs(label.x - before[i]!.x)).toBeLessThanOrEqual(1);
      });
      before = now;
    }
  });

  it('zooming joins two labels once and does not flicker', () => {
    const texts: (string | undefined)[] = [];
    for (let gap = 30; gap > 0; gap -= 0.25) texts.push(place([line('W 61.8%', 0, 100, WEEKLY), line('W 65%', 0, 100 + gap, WEEKLY)])[0]?.text);
    expect(texts.filter((text, i) => i > 0 && text !== texts[i - 1])).toEqual(['W 61.8% / 65%']);
  });

  it('switching a leg off and on again gives the same labels', () => {
    const both = legs({ weeklyX: 0, dailyX: 30, zoom: 1 });
    const first = place(both);
    expect(place(both.slice(0, LEVELS.length))).toHaveLength(LEVELS.length);
    expect(place(both)).toEqual(first);
  });
});
