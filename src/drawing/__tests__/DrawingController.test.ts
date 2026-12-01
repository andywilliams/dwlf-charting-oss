import { describe, expect, it } from 'vitest';
import { DrawingController, type DrawingConverter, type DrawingDraft, type DrawingPointerEvent } from '../DrawingController';
import { ALL_DRAWING_TOOLS, type DrawingTool } from '../registry';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const PX_PER_BAR = 10;
// A daily chart, 10px a bar, price = 1000 - y: what DWLFChart's converter does, minus the d3 scales.
const converter: DrawingConverter = {
  toData: (x, y) => ({ time: T0 + (x / PX_PER_BAR) * DAY, price: 1000 - y }),
  toPixel: ({ time, price }) => ({ x: ((time - T0) / DAY) * PX_PER_BAR, y: 1000 - price }),
};
const tool = (id: string): DrawingTool => ALL_DRAWING_TOOLS.find((t) => t.id === id) as DrawingTool;

const setup = (id: string) => {
  const commits: DrawingDraft[] = [];
  const controller = new DrawingController({ converter: () => converter, onCommit: (d) => commits.push(d) });
  controller.setTool(tool(id));
  return { controller, commits };
};
const ev = (x: number, y: number, pointerId = 1, button = 0): DrawingPointerEvent => ({ pointerId, x, y, button });

describe('DrawingController: freehand', () => {
  it('press-drag-release draws one stroke, kept between candles, simplified to 300 points or fewer', () => {
    const { controller, commits } = setup('brush');
    expect(controller.pointerDown(ev(0, 500))).toBe(true);
    expect(controller.capturing).toBe(true);
    for (let i = 1; i <= 2000; i += 1) {
      // 0.37px per sample in x, a sine in y: 2,000 samples across ~74 bars.
      const x = i * 0.37;
      controller.pointerMove(ev(x, 500 + 40 * Math.sin(i / 60)));
    }
    expect(commits).toHaveLength(0);
    expect(controller.preview()).toMatchObject({ kind: 'stroke' });
    controller.pointerUp(ev(2000 * 0.37, 500 + 40 * Math.sin(2000 / 60)));
    expect(commits).toHaveLength(1);
    const [{ tool: id, points }] = commits;
    expect(id).toBe('brush');
    expect(points.length).toBeGreaterThan(10);
    expect(points.length).toBeLessThanOrEqual(300);
    // Not snapped: most stored times fall between two bars.
    expect(points.filter((p) => (p.time - T0) % DAY !== 0).length).toBeGreaterThan(points.length / 2);
    expect(controller.capturing).toBe(false);
  });

  it('stays armed: a second stroke commits again with no re-pick', () => {
    const { controller, commits } = setup('brush');
    for (const y of [100, 200]) {
      controller.pointerDown(ev(0, y));
      controller.pointerMove(ev(30, y + 5));
      controller.pointerUp(ev(60, y));
    }
    expect(commits).toHaveLength(2);
  });

  it('drops samples within 2px of the last kept one, coalesced samples included', () => {
    const { controller, commits } = setup('brush');
    controller.pointerDown(ev(0, 0));
    const samples = Array.from({ length: 10 }, (_, i) => ev(i * 0.5, 0));
    controller.pointerMove(samples[9], samples);
    controller.pointerUp(ev(4.5, 0));
    // Kept: 0, 2, 4 (each 2px on); the release at 4.5 is too close; the line simplifies to its ends.
    expect(commits[0].points.map((p) => ((p.time - T0) / DAY) * PX_PER_BAR)).toEqual([0, 4]);
  });

  it('a tap draws nothing; a second finger or a cancelled pointer drops the stroke', () => {
    const { controller, commits } = setup('brush');
    controller.pointerDown(ev(5, 5));
    controller.pointerUp(ev(5, 5));
    controller.pointerDown(ev(0, 0, 1));
    controller.pointerMove(ev(20, 0, 1));
    controller.pointerDown(ev(100, 100, 2));
    controller.pointerUp(ev(40, 0, 1));
    controller.pointerUp(ev(100, 100, 2));
    controller.pointerDown(ev(0, 0, 3));
    controller.pointerMove(ev(20, 0, 3));
    expect(controller.pointerCancel(ev(20, 0, 3))).toBe(true);
    controller.pointerUp(ev(30, 0, 3));
    expect(commits).toHaveLength(0);
  });

  it('ignores a right or middle button and does nothing with no tool', () => {
    const { controller } = setup('brush');
    expect(controller.pointerDown(ev(0, 0, 1, 2))).toBe(false);
    controller.setTool(null);
    expect(controller.pointerDown(ev(0, 0))).toBe(false);
    expect(controller.preview()).toBeNull();
  });
});

describe('DrawingController: point tools', () => {
  it('a 2-point tool places both points in one press-drag-release', () => {
    const { controller, commits } = setup('trendline');
    controller.pointerDown(ev(10, 100));
    controller.pointerMove(ev(40, 80));
    expect(controller.draft?.points).toHaveLength(2);
    expect(controller.preview()).toMatchObject({ kind: 'points' });
    controller.pointerUp(ev(55, 70));
    expect(commits).toEqual([{ tool: 'trendline', points: [converter.toData(10, 100), converter.toData(55, 70)] }]);
    expect(controller.draft).toBeNull();
  });

  it('or click, move, click: the draft follows the pointer between clicks', () => {
    const { controller, commits } = setup('rectangle');
    controller.pointerDown(ev(10, 10));
    controller.pointerUp(ev(11, 10));
    expect(commits).toHaveLength(0);
    expect(controller.pointerMove(ev(80, 60))).toBe(true);
    expect(controller.draft?.points[1]).toEqual(converter.toData(80, 60));
    controller.pointerDown(ev(90, 70));
    controller.pointerUp(ev(90, 70));
    expect(commits[0].points).toEqual([converter.toData(11, 10), converter.toData(90, 70)]);
  });

  it('a 3-point tool: drag the first two, click the third', () => {
    const { controller, commits } = setup('pitchfork');
    controller.pointerDown(ev(0, 0));
    controller.pointerMove(ev(30, 30));
    controller.pointerUp(ev(30, 30));
    expect(commits).toHaveLength(0);
    controller.pointerDown(ev(60, 0));
    controller.pointerUp(ev(60, 0));
    expect(commits[0].points).toHaveLength(3);
  });

  it('a 1-point tool commits on release, even after a drag (no pan), and stays armed', () => {
    const { controller, commits } = setup('hline');
    controller.pointerDown(ev(10, 100));
    controller.pointerMove(ev(60, 120));
    controller.pointerUp(ev(60, 120));
    controller.pointerDown(ev(5, 5));
    controller.pointerUp(ev(5, 5));
    expect(commits.map((c) => c.points[0].price)).toEqual([880, 995]);
  });

  it('hovering with nothing placed draws nothing; reset drops the placement and keeps the tool', () => {
    const { controller, commits } = setup('trendline');
    expect(controller.pointerMove(ev(5, 5))).toBe(false);
    controller.pointerDown(ev(10, 10));
    controller.pointerUp(ev(10, 10));
    expect(controller.draft).not.toBeNull();
    controller.reset();
    expect(controller.draft).toBeNull();
    controller.pointerDown(ev(1, 1));
    controller.pointerMove(ev(50, 50));
    controller.pointerUp(ev(50, 50));
    expect(commits).toHaveLength(1);
  });

  it('changing tool drops the placement in progress', () => {
    const { controller } = setup('trendline');
    controller.pointerDown(ev(10, 10));
    controller.pointerUp(ev(10, 10));
    controller.setTool(tool('ray'));
    expect(controller.draft).toBeNull();
  });
});

describe('DrawingController: what the chart asks it', () => {
  it('owns the click that ends its gesture, once, even after the host disarms the tool on commit', () => {
    const { controller, commits } = setup('hline');
    controller.pointerDown(ev(10, 10));
    controller.pointerUp(ev(10, 10));
    expect(commits).toHaveLength(1);
    controller.setTool(null); // a one-shot host clears activeTool in onAnnotationCreate
    expect(controller.consumeClick()).toBe(true);
    expect(controller.consumeClick()).toBe(false);
  });

  it('a press it does not take (no tool, other button, outside the pane) leaves the click to the host', () => {
    const { controller } = setup('brush');
    controller.pointerDown(ev(0, 0));
    controller.pointerUp(ev(0, 0));
    controller.pointerDown(ev(0, 0, 2, 2));
    expect(controller.consumeClick()).toBe(false);
    controller.setTool(null);
    controller.pointerDown(ev(0, 0));
    expect(controller.consumeClick()).toBe(false);
  });

  it('starts a gesture only where the converter allows (the price pane), then follows the pointer out of it', () => {
    const commits: DrawingDraft[] = [];
    const paneOnly: DrawingConverter = { ...converter, canStart: (_x, y) => y <= 400 };
    const controller = new DrawingController({ converter: () => paneOnly, onCommit: (d) => commits.push(d) });
    controller.setTool(tool('hline'));
    expect(controller.pointerDown(ev(10, 500))).toBe(false);
    expect(controller.consumeClick()).toBe(false);
    controller.setTool(tool('brush'));
    expect(controller.pointerDown(ev(10, 300))).toBe(true);
    controller.pointerMove(ev(40, 450));
    controller.pointerUp(ev(80, 600));
    expect(commits).toHaveLength(1);
  });

  it('Escape drops a placement in progress first, then asks to disarm', () => {
    const { controller } = setup('trendline');
    controller.pointerDown(ev(10, 10));
    controller.pointerUp(ev(10, 10));
    expect(controller.escape()).toBe('cancelled');
    expect(controller.draft).toBeNull();
    expect(controller.escape()).toBe('exit');
    controller.setTool(tool('brush'));
    controller.pointerDown(ev(0, 0));
    expect(controller.escape()).toBe('cancelled');
    expect(controller.capturing).toBe(false);
  });
});
