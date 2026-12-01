import { describe, expect, it } from 'vitest';
import {
  ALL_DRAWING_TOOLS,
  DRAWING_TOOLS,
  EXTRA_DRAWING_TOOLS,
  groupDrawingTools,
  resolveDrawingTools,
  type DrawingTool,
} from '../registry';

// DWLF-996's acceptance: retail renders today's menu from the registry with no visual change. This is that menu,
// portfolio-frontend AnnotationToolbar.js `toolGroups` at bdd40ec (9 groups, 19 tools, in order). The library's
// defaults started from it; from here retail changes its menu with `resolveDrawingTools` overrides, not library
// releases, and this test only pins that the starting point reproduced it.
const RETAIL_MENU: Array<[string, string, Array<[string, string]>]> = [
  ['lines', 'Lines', [['hline', 'Horizontal Line'], ['vline', 'Vertical Line'], ['crossline', 'Cross Line'], ['trendline', 'Trend Line'], ['ray', 'Ray']]],
  ['zones', 'Zones', [['rectangle', 'Price Range'], ['timerange', 'Time Range'], ['channel', 'Parallel Channel']]],
  ['fibonacci', 'Fibonacci', [['fibRetracement', 'Fib Retracement'], ['pitchfork', 'Pitchfork']]],
  ['measure', 'Measure', [['measure', 'Measure']]],
  ['position', 'Position', [['long_position', 'Long Position'], ['short_position', 'Short Position']]],
  ['markers', 'Markers', [['text', 'Text'], ['emoji', 'Emoji'], ['arrow', 'Arrow/Callout']]],
  ['alerts', 'Alerts', [['alert_line', 'Alert Line']]],
  ['drawing', 'Drawing', [['brush', 'Freehand Draw']]],
  ['vwap', 'VWAP', [['anchored_vwap', 'Anchored VWAP']]],
];

describe('drawing tool registry', () => {
  it('rebuilds retail\'s menu exactly: the defaults, the extras retail offers, and its own anchored VWAP', () => {
    const extras = EXTRA_DRAWING_TOOLS.filter((tool) => ['long_position', 'short_position', 'alert_line'].includes(tool.id));
    const vwap: DrawingTool = { id: 'anchored_vwap', label: 'Anchored VWAP', group: 'vwap', icon: 'M1 13L15 5', points: 1 };
    const tools = resolveDrawingTools({ add: [...extras, vwap] });
    const menu = groupDrawingTools(tools, [...[
      { id: 'lines', label: 'Lines' }, { id: 'zones', label: 'Zones' }, { id: 'fibonacci', label: 'Fibonacci' },
      { id: 'measure', label: 'Measure' }, { id: 'position', label: 'Position' }, { id: 'markers', label: 'Markers' },
      { id: 'alerts', label: 'Alerts' }, { id: 'drawing', label: 'Drawing' },
    ], { id: 'vwap', label: 'VWAP' }]);
    expect(menu.map((g) => [g.id, g.label, g.tools.map((t) => [t.id, t.label])])).toEqual(RETAIL_MENU);
    expect(tools).toHaveLength(19);
  });

  it('groups a host\'s unknown group after the known ones, labelled by its id, and leaves out empty groups', () => {
    const tools = resolveDrawingTools({ add: [{ id: 'note', label: 'Note', group: 'notes', icon: '', points: 1 }], hide: ['measure'] });
    const groups = groupDrawingTools(tools);
    expect(groups.map((g) => g.id)).toEqual(['lines', 'zones', 'fibonacci', 'markers', 'drawing', 'notes']);
    expect(groups.at(-1)?.label).toBe('notes');
  });

  it('replaces a default in place, hides ids and overrides fields without changing the id', () => {
    const tools = resolveDrawingTools({
      add: [{ ...DRAWING_TOOLS[0], label: 'H-Line' }],
      hide: ['emoji'],
      override: { brush: { label: 'Pen', id: 'nope' } as Partial<DrawingTool> },
    });
    expect(tools[0]).toMatchObject({ id: 'hline', label: 'H-Line' });
    expect(tools.find((t) => t.id === 'emoji')).toBeUndefined();
    expect(tools.find((t) => t.label === 'Pen')?.id).toBe('brush');
    expect(DRAWING_TOOLS[0].label).toBe('Horizontal Line');
  });

  it('has unique ids and shortcuts, a point count for every tool and an icon path', () => {
    const ids = ALL_DRAWING_TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = ALL_DRAWING_TOOLS.map((t) => t.shortcut).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    for (const tool of ALL_DRAWING_TOOLS) {
      expect([1, 2, 3, 'freehand']).toContain(tool.points);
      expect(tool.icon).toMatch(/^M/);
      if (tool.shortcut) expect(tool.shortcut).toMatch(/^[a-z]$/);
    }
    expect(ALL_DRAWING_TOOLS.find((t) => t.id === 'brush')?.points).toBe('freehand');
  });
});
