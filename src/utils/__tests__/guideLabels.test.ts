import { describe, expect, it } from 'vitest';
import { joinLabels, placeGuideLabels, type LabelledLine } from '../guideLabels';

const RIGHT = 350;
const WEEKLY = 1;
const DAILY = 2;
const line = (label: string, x: number, y: number, startTime?: number, end = 390) => ({ label, x, y, startTime, end });
const DSS = { text: 'DSS Oscillator', x: 12, baseline: 14, fontPx: 12 };
const titleEnd = DSS.x + DSS.text.length * DSS.fontPx * 0.66;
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

  it('does not push a label back onto the title to make room at the right edge', () => {
    const placed = place([line('Previous month high', 0, 18, WEEKLY), line('Previous week high', 5, 22, DAILY)], { title: DSS });
    placed.filter(Boolean).forEach((label) => expect(label!.x).toBeGreaterThan(titleEnd));
    expect(placed.filter(Boolean).map((label) => label!.text)).toEqual(['Previous month high / week high']);
  });

  it('places the label of a line just below the pane, which still shows inside it', () => {
    expect(place([line('W 61.8%', 0, 299, WEEKLY), line('W 65%', 0, 302, WEEKLY)])).toEqual([{ x: 12, text: 'W 61.8% / 65%' }, null]);
    expect(place([line('W 127.2%', 340, 302, WEEKLY)])[0]!.x).toBeLessThan(RIGHT - widthOf('W 127.2%') + 1);
  });

  it('joins rather than slide a label past the end of its own line', () => {
    expect(place([line('W 50.0%', 0, 100, WEEKLY), line('Gap', 20, 104, DAILY, 60)])).toEqual([{ x: 12, text: 'W 50.0% / Gap' }, null]);
    expect(place([line('W 50.0%', 0, 100, WEEKLY), line('Gap', 20, 104, DAILY, 200)])[1]!.text).toBe('Gap');
  });

  it('slides labels left at the right edge, rather than join them, when their lines run on to it', () => {
    const placed = place([line('W 50.0%', 300, 100, 1), line('D 50.0%', 305, 104, 2), line('H 50.0%', 310, 108, 3)]);
    expect(placed.map((label) => label?.text)).toEqual(['W 50.0%', 'D 50.0%', 'H 50.0%']);
  });

  it('leaves a line above the pane out of it, so it takes no visible label with it', () => {
    expect(place([line('W origin', 0, -3, WEEKLY), line('W 78.6%', 0, 4, WEEKLY)])).toEqual([{ x: 12, text: 'W origin' }, { x: 12, text: 'W 78.6%' }]);
  });
});

describe('while the chart moves', () => {
  const LEVELS: [string, number][] = [['origin', 0], ['38.2%', 38.2], ['50.0%', 50], ['61.8%', 61.8], ['65%', 65], ['78.6%', 78.6], ['127.2%', 127.2]];
  const legs = ({ weeklyX, dailyX, zoom }: { weeklyX: number; dailyX: number; zoom: number }) => [
    ...LEVELS.map(([name, at]) => line(`W ${name}`, Math.max(0, weeklyX), 150 + (at - 60) * zoom, WEEKLY)),
    ...LEVELS.map(([name, at]) => line(`D ${name}`, Math.max(0, dailyX), 150 + (70 - at) * zoom * 0.7, DAILY)),
  ];
  /** Its label, 13 px high, reaches into the pane. */
  const isShown = ({ y }: { y: number }) => y >= 0 && y - 13 <= 300;
  const boxesOf = (lines: Omit<LabelledLine, 'index'>[]) => place(lines)
    .flatMap((label, i) => (label && isShown(lines[i]) ? [{ ...label, y: lines[i].y }] : []));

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
        expect(named).toBe(lines.filter(isShown).length);
      }
    }
  });

  it.each([
    ['two legs: none', 0, [['W 50.0%', 100, WEEKLY, 90], ['D 65%', 104, DAILY, 0], ['D 61.8%', 110, DAILY, 0]], undefined],
    ['three legs, the last near only the middle one: one', 1, [['W 61.8%', 100, 1, 90], ['D 65%', 108, 2, 60], ['H 50%', 116, 3, 0]], undefined],
    ['two legs under a pane title: one', 1, [['W 50%', 22, WEEKLY, 60], ['D 65%', 32, DAILY, 0]], DSS],
  ] as const)('dragged from one edge to the other, no label changes its text, and it hops further than the chart moved at most this often. %s', (_name, most, legsAt, title) => {
    const hops = legsAt.map(() => 0);
    let before: ReturnType<typeof place> | null = null;
    for (let x = 349; x > -100; x -= 1) {
      const now = place(legsAt.map(([label, y, start, ahead]) => line(label, Math.max(0, x - ahead), y, start)), { title });
      now.forEach((label, i) => {
        expect(label?.text).toBe((before ?? now)[i]?.text);
        if (label && before && Math.abs(label.x - before[i]!.x) > 1.001) hops[i] += 1;
      });
      before = now;
    }
    expect(Math.max(...hops)).toBeLessThanOrEqual(most);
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
