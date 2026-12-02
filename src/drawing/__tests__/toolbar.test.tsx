import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ToolbarDrag,
  nudgedPosition,
  deleteFocusHandoff,
  gripNudge,
  isDocked,
  paletteKeyAction,
  uniqueIds,
  type PaletteItem,
  clampToolbarPosition,
  moveToolbarPosition,
  nextFocusIndex,
  toggleFavourite,
  DEFAULT_TOOLBAR_POSITION,
} from '../ui/toolbarState';
import { DrawingToolPalette } from '../ui/DrawingToolPalette';
import { FloatingDrawingToolbar } from '../ui/FloatingDrawingToolbar';
import { resolveToolsTheme } from '../ui/theme';
import * as pkg from '../../index';

describe('toolbar state (DWLF-1001)', () => {
  it('clamps a position into [0, 1] and defaults a missing one', () => {
    expect(clampToolbarPosition({ x: -0.2, y: 1.7 })).toEqual({ x: 0, y: 1 });
    expect(clampToolbarPosition({ x: Number.NaN, y: 0.3 })).toEqual({ x: 0, y: 0.3 });
    expect(clampToolbarPosition(undefined)).toEqual(DEFAULT_TOOLBAR_POSITION);
  });

  it('moves by pixels as a share of the room left after the toolbar, and stops at the edges', () => {
    const area = { width: 1000, height: 500 };
    const bar = { width: 200, height: 40 };
    // Room is 800 x 460: 200px right from the centre is a quarter of it.
    expect(moveToolbarPosition({ x: 0.5, y: 0 }, 200, 46, area, bar)).toEqual({ x: 0.75, y: 0.1 });
    expect(moveToolbarPosition({ x: 0.5, y: 0.5 }, 5000, -5000, area, bar)).toEqual({ x: 1, y: 0 });
    // No room on an axis (a toolbar as wide as the chart): that axis stays put.
    expect(moveToolbarPosition({ x: 0.3, y: 0.5 }, 50, 0, { width: 200, height: 500 }, bar)).toEqual({ x: 0.3, y: 0.5 });
  });

  it('toggles a favourite without changing the input', () => {
    const before = ['trendline'];
    expect(toggleFavourite(before, 'hline')).toEqual(['trendline', 'hline']);
    expect(toggleFavourite(before, 'trendline')).toEqual([]);
    expect(before).toEqual(['trendline']);
  });

  it('moves roving focus with the arrows of its orientation, wrapping, and Home / End', () => {
    expect(nextFocusIndex(0, 'ArrowDown', 3, 'vertical')).toBe(1);
    expect(nextFocusIndex(0, 'ArrowUp', 3, 'vertical')).toBe(2);
    expect(nextFocusIndex(2, 'ArrowRight', 3, 'horizontal')).toBe(0);
    expect(nextFocusIndex(1, 'ArrowRight', 3, 'vertical')).toBeNull();
    expect(nextFocusIndex(1, 'End', 3, 'horizontal')).toBe(2);
    expect(nextFocusIndex(1, 'Home', 3, 'horizontal')).toBe(0);
    expect(nextFocusIndex(0, 'ArrowDown', 0, 'vertical')).toBeNull();
  });

  it('takes its colours from the chart palette for the mode', () => {
    const theme = resolveToolsTheme(true, { dark: { text: '#abcdef', grid: '#123456', tooltipBackground: '#000000' } }, '#ff0000');
    expect(theme).toMatchObject({ text: '#abcdef', border: '#123456', background: '#000000', accent: '#ff0000' });
    expect(resolveToolsTheme(false).text).toBe('#1f2937');
  });
});

describe('toolbar keyboard, dock and favourites rules', () => {
  it('grip arrows nudge 8px, Shift 40px; other keys do nothing', () => {
    expect(gripNudge('ArrowLeft', false)).toEqual([-8, 0]);
    expect(gripNudge('ArrowDown', true)).toEqual([0, 40]);
    expect(gripNudge('Enter', false)).toBeNull();
  });

  it('docks below the breakpoint in auto (never before it is measured), and when forced', () => {
    expect(isDocked('auto', 390, 600)).toBe(true);
    expect(isDocked('auto', 900, 600)).toBe(false);
    expect(isDocked('auto', null, 600)).toBe(false);
    expect(isDocked('always', 900, 600)).toBe(true);
    expect(isDocked('never', 300, 600)).toBe(false);
  });

  it('keeps each favourite once, first place kept', () => {
    expect(uniqueIds(['brush', 'hline', 'brush'])).toEqual(['brush', 'hline']);
  });

  const items: PaletteItem[] = [
    { key: 'g:lines', kind: 'group', group: 'lines' },
    { key: 't:hline', kind: 'tool', tool: 'hline' },
    { key: 't:ray', kind: 'tool', tool: 'ray' },
  ];
  it('palette: Up / Down / End move (a star counts as its row), wrapping', () => {
    expect(paletteKeyAction(items, 'g:lines', 'ArrowDown', true)).toEqual({ focus: 't:hline', handled: true });
    expect(paletteKeyAction(items, 's:hline', 'ArrowDown', true)).toEqual({ focus: 't:ray', handled: true });
    expect(paletteKeyAction(items, 'g:lines', 'ArrowUp', true)).toEqual({ focus: 't:ray', handled: true });
    expect(paletteKeyAction(items, 't:hline', 'End', true)).toEqual({ focus: 't:ray', handled: true });
    expect(paletteKeyAction(items, 't:hline', 'a', true)).toEqual({ handled: false });
  });

  it('palette: Right / Left open and close a group, and move between a tool and its star (only with stars)', () => {
    expect(paletteKeyAction(items, 'g:lines', 'ArrowLeft', true)).toEqual({ group: { id: 'lines', open: false }, handled: true });
    expect(paletteKeyAction(items, 'g:lines', 'ArrowRight', true)).toEqual({ group: { id: 'lines', open: true }, handled: true });
    expect(paletteKeyAction(items, 't:ray', 'ArrowRight', true)).toEqual({ focus: 's:ray', handled: true });
    expect(paletteKeyAction(items, 's:ray', 'ArrowLeft', true)).toEqual({ focus: 't:ray', handled: true });
    expect(paletteKeyAction(items, 't:ray', 'ArrowRight', false)).toEqual({ handled: true });
  });
});

describe('toolbar drag, nudge and delete-focus wiring (DWLF-1001)', () => {
  const area = { width: 1000, height: 500 };
  const bar = { width: 200, height: 40 };

  it('a drag follows its own pointer, reports once on release, and nothing when it did not move', () => {
    const drag = new ToolbarDrag();
    drag.start(1, 100, 100, { x: 0.5, y: 0 }, area, bar);
    expect(drag.dragging).toBe(true);
    expect(drag.move(2, 300, 300)).toBeNull();
    expect(drag.move(1, 300, 146)).toEqual({ x: 0.75, y: 0.1 });
    expect(drag.end(2, 0, 0)).toBeNull();
    expect(drag.end(1, 300, 146)).toEqual({ x: 0.75, y: 0.1 });
    expect(drag.dragging).toBe(false);
    expect(drag.end(1, 300, 146)).toBeNull();
    drag.start(1, 100, 100, { x: 0.5, y: 0 }, area, bar);
    expect(drag.end(1, 100, 100)).toBeNull();
  });

  it('a cancelled drag reports nothing', () => {
    const drag = new ToolbarDrag();
    drag.start(7, 0, 0, { x: 0, y: 0 }, area, bar);
    drag.cancel(7);
    expect(drag.dragging).toBe(false);
    expect(drag.end(7, 400, 0)).toBeNull();
  });

  it('reset ends any drag (the grip unmounted mid-drag), reporting nothing', () => {
    const drag = new ToolbarDrag();
    drag.start(3, 0, 0, { x: 0, y: 0 }, area, bar);
    drag.reset();
    expect(drag.dragging).toBe(false);
    expect(drag.move(3, 100, 0)).toBeNull();
  });

  it('a grip nudge gives the position to report, or null at an edge or for another key', () => {
    expect(nudgedPosition({ x: 0.5, y: 0 }, 'ArrowRight', true, area, bar)).toEqual({ x: 0.55, y: 0 });
    expect(nudgedPosition({ x: 0.5, y: 0 }, 'ArrowUp', false, area, bar)).toBeNull();
    expect(nudgedPosition({ x: 0.5, y: 0 }, 'Enter', false, area, bar)).toBeNull();
  });

  it('hands focus to the chevron only for the press, once Delete is disabled, and when focus fell or is inside', () => {
    expect(deleteFocusHandoff(true, false, true, false)).toBe(true);
    expect(deleteFocusHandoff(true, false, false, true)).toBe(true);
    expect(deleteFocusHandoff(true, true, true, false)).toBe(false);
    expect(deleteFocusHandoff(false, false, true, false)).toBe(false);
    expect(deleteFocusHandoff(true, false, false, false)).toBe(false);
  });
});

describe('DrawingToolPalette (server-rendered markup)', () => {
  it('lists the groups and tools, marks the armed tool and the starred ones, and shows shortcuts', () => {
    const markup = renderToStaticMarkup(
      <DrawingToolPalette activeTool="trendline" favourites={['brush']} onFavouritesChange={() => {}} />,
    );
    expect(markup).toContain('role="toolbar"');
    expect(markup).toContain('aria-orientation="vertical"');
    expect(markup).toContain('>Lines<');
    expect(markup).toContain('>Freehand Draw<');
    expect(markup).toMatch(/aria-pressed="true"[^>]*title="Trend Line \(T\)"/);
    expect(markup).toContain('aria-label="Remove Freehand Draw from favourites"');
    expect(markup).toContain('aria-label="Add Trend Line to favourites"');
    expect(markup).toContain('<kbd');
    // The armed tool is the one in the tab order.
    expect(markup).toMatch(/data-palette-key="t:trendline" tabindex="0"/);
  });

  it('has no stars without onFavouritesChange, and a closed group hides its tools', () => {
    const markup = renderToStaticMarkup(<DrawingToolPalette openGroups={['zones']} showShortcuts={false} />);
    expect(markup).not.toContain('favourites');
    expect(markup).not.toContain('<kbd');
    expect(markup).toContain('>Price Range<');
    expect(markup).not.toContain('>Trend Line<');
    expect(markup).toMatch(/aria-expanded="false"[^>]*>.*?Lines/);
  });
});

describe('FloatingDrawingToolbar (server-rendered markup)', () => {
  it('renders nothing while no favourite resolves to a tool', () => {
    expect(renderToStaticMarkup(<FloatingDrawingToolbar favourites={[]} />)).toBe('');
    expect(renderToStaticMarkup(<FloatingDrawingToolbar favourites={['not-a-tool']} />)).toBe('');
  });

  it('shows the starred tools in favourites order, placed by fractions, with grip, delete and collapse', () => {
    const markup = renderToStaticMarkup(
      <FloatingDrawingToolbar favourites={['brush', 'hline']} activeTool="hline" position={{ x: 1, y: 0.25 }} onDeleteSelected={() => {}} />,
    );
    expect(markup.indexOf('aria-label="Freehand Draw"')).toBeLessThan(markup.indexOf('aria-label="Horizontal Line"'));
    expect(markup).toMatch(/aria-pressed="true" aria-label="Horizontal Line"/);
    expect(markup).toContain('left:100%;top:25%;transform:translate(-100%, -25%)');
    expect(markup).toContain('aria-label="Move toolbar (arrow keys)"');
    expect(markup).toMatch(/disabled=""[^>]*aria-label="Delete selected drawing"/);
    expect(markup).toContain('aria-label="Hide favourite tools"');
    // The first tool is the tab stop; the rest are reached with the arrows.
    expect(markup).toMatch(/data-toolbar-item="tool:brush" tabindex="0"/);
    expect(markup).toMatch(/data-toolbar-item="grip" tabindex="-1"/);
  });

  it('collapsed: only the grip and the chevron; docked: spans the bottom edge, no grip', () => {
    const folded = renderToStaticMarkup(<FloatingDrawingToolbar favourites={['brush']} collapsed />);
    expect(folded).not.toContain('aria-label="Freehand Draw"');
    expect(folded).toContain('aria-label="Show favourite tools"');
    const docked = renderToStaticMarkup(<FloatingDrawingToolbar favourites={['brush']} dock="always" />);
    expect(docked).toContain('dwlf-tool-toolbar--docked');
    expect(docked).toContain('left:0;right:0;bottom:0');
    expect(docked).not.toContain('Move toolbar');
  });

  it('disabled: tools cannot be armed (and leave the tab order); delete and collapse stay', () => {
    const markup = renderToStaticMarkup(<FloatingDrawingToolbar favourites={['brush']} disabled onDeleteSelected={() => {}} canDeleteSelected />);
    expect(markup).toMatch(/disabled=""[^>]*aria-label="Freehand Draw"/);
    expect(markup).toMatch(/data-toolbar-item="grip" tabindex="0"/);
    expect(markup).toMatch(/data-toolbar-item="delete" tabindex="-1"/);
    const palette = renderToStaticMarkup(<DrawingToolPalette disabled favourites={[]} onFavouritesChange={() => {}} />);
    expect(palette).toContain('aria-disabled="true"');
    expect(palette).not.toMatch(/aria-label="Add Trend Line to favourites"[^>]*disabled/);
  });

  it('looks favourites up in every tool by default (an opt-in extra resolves), and defaults to dark like the chart', () => {
    const markup = renderToStaticMarkup(<FloatingDrawingToolbar favourites={['alert_line']} />);
    expect(markup).toContain('aria-label="Alert Line"');
    expect(markup).toContain(`color:${resolveToolsTheme(true).text}`);
  });

  it('a repeated favourite renders once; docked has the centring spacers and no touch-action on the bar', () => {
    const markup = renderToStaticMarkup(<FloatingDrawingToolbar favourites={['brush', 'brush']} dock="always" />);
    expect(markup.match(/aria-label="Freehand Draw"/g)).toHaveLength(1);
    expect(markup.match(/flex:1 0 0/g)).toHaveLength(2);
    expect(markup).toContain('touch-action:pan-x');
    const rootStyle = markup.match(/^<div[^>]*style="([^"]*)"/)?.[1] ?? '';
    expect(rootStyle).not.toContain('justify-content');
  });

  it('is exported from the package root with its helpers', () => {
    expect(typeof pkg.DrawingToolPalette).toBe('function');
    expect(typeof pkg.FloatingDrawingToolbar).toBe('function');
    expect(pkg.toggleFavourite(['a'], 'b')).toEqual(['a', 'b']);
    expect(pkg.DEFAULT_TOOLBAR_POSITION).toEqual({ x: 0.5, y: 0 });
  });
});
