import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ALL_DRAWING_TOOLS, type DrawingTool } from '../registry';
import type { ChartPaletteConfig } from '../../charting/surface';
import {
  clampToolbarPosition,
  DEFAULT_TOOLBAR_POSITION,
  moveToolbarPosition,
  nextFocusIndex,
  nudgeStep,
  type Size,
  type ToolbarPosition,
} from './toolbarState';
import { resolveToolsTheme, ToolIcon, GLYPHS } from './theme';

export interface FloatingDrawingToolbarProps {
  /** Starred tool ids, in toolbar order. The toolbar renders nothing while none resolves to a tool. */
  favourites: readonly string[];
  /**
   * Where the ids are looked up (default `ALL_DRAWING_TOOLS`, as the chart's `drawingTools`; pass a host's own set
   * when it has tools of its own). An id it does not hold is skipped, not removed: the host's saved list keeps it.
   */
  tools?: readonly DrawingTool[];
  /** The armed tool: pass the chart's `activeTool`. */
  activeTool?: string | null;
  /** A tool was chosen (its id), or the armed one was chosen again to put it down (`null`). */
  onToolChange?: (toolId: string | null) => void;
  /** Where it sits, as fractions of the chart area (see `ToolbarPosition`; default top centre). Controlled. */
  position?: ToolbarPosition;
  /** A drag (on release) or a keyboard nudge of the grip moved it: the new position, clamped. */
  onPositionChange?: (position: ToolbarPosition) => void;
  /** Folded to the grip and chevron. Controlled when given; otherwise the toolbar keeps it. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** The tools can't be armed (delete and collapse still work): pass true where the chart ignores `activeTool`. */
  disabled?: boolean;
  /** Shows a delete button that calls this (the host deletes its selected annotation). */
  onDeleteSelected?: () => void;
  /** Whether something is selected to delete (default false: the button shows, disabled). */
  canDeleteSelected?: boolean;
  /**
   * Docking to the bottom edge: `auto` (default) docks while the chart area is narrower than `dockBelowWidth`
   * (a phone); `always` and `never` force it. Docked, it spans the bottom edge and does not drag.
   */
  dock?: 'auto' | 'always' | 'never';
  dockBelowWidth?: number;
  /** Extra controls after the tools (a colour or width picker), in the host's own markup. */
  children?: React.ReactNode;
  /** Default true, as the chart's. */
  darkMode?: boolean;
  /** The chart's `palette` prop, so the toolbar matches the chart. */
  palette?: ChartPaletteConfig;
  accentColor?: string;
  className?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
}

// useLayoutEffect warns during a server render; there the docking check waits for the client anyway.
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const sizeOf = (el: Element | null | undefined): Size | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { width: r.width, height: r.height };
};

/**
 * The starred tools in a small toolbar that floats over the chart (DWLF-1001): a drag grip, the tools, delete-selected
 * and a collapse chevron. Presentational and controlled: the host owns the favourites, the position and the armed tool.
 *
 * Place it inside the element that holds the chart, with `position: relative` on that element; the toolbar is
 * absolutely positioned in it. Its position is a pair of fractions (`x: 0` flush left … `x: 1` flush right), drawn
 * with CSS, so it stays inside the chart at any size and renders on the server.
 *
 * Keyboard: Tab reaches the first tool; Left / Right (and Home / End) move between the buttons. On the grip (Home,
 * or Left from the first tool) the arrows move the toolbar instead (Shift for bigger steps), reporting each move;
 * Home / End or Tab move on from it.
 */
export const FloatingDrawingToolbar = ({
  favourites,
  tools = ALL_DRAWING_TOOLS,
  activeTool = null,
  onToolChange,
  position,
  onPositionChange,
  collapsed,
  onCollapsedChange,
  onDeleteSelected,
  canDeleteSelected = false,
  dock = 'auto',
  dockBelowWidth = 600,
  disabled = false,
  children,
  darkMode = true,
  palette,
  accentColor,
  className,
  style,
  'aria-label': ariaLabel = 'Favourite drawing tools',
}: FloatingDrawingToolbarProps) => {
  const theme = resolveToolsTheme(darkMode, palette, accentColor);
  const starred = favourites
    .map((id) => tools.find((tool) => tool.id === id))
    .filter((tool): tool is DrawingTool => Boolean(tool));

  const [ownCollapsed, setOwnCollapsed] = useState(false);
  const isCollapsed = collapsed ?? ownCollapsed;
  const setCollapsed = (next: boolean) => {
    if (collapsed === undefined) setOwnCollapsed(next);
    onCollapsedChange?.(next);
  };

  const root = useRef<HTMLDivElement | null>(null);

  // Docking needs the chart area's width; measured after mount, so the server render is the floating one.
  const [areaWidth, setAreaWidth] = useState<number | null>(null);
  const visible = starred.length > 0;
  useIsomorphicLayoutEffect(() => {
    const area = root.current?.parentElement;
    if (!area || dock !== 'auto') return undefined;
    const measure = () => setAreaWidth(area.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [dock, visible]);
  const docked = dock === 'always' || (dock === 'auto' && areaWidth !== null && areaWidth < dockBelowWidth);

  // A drag moves a local copy (no host render per frame) and reports once, on release.
  const settled = clampToolbarPosition(position ?? DEFAULT_TOOLBAR_POSITION);
  const [dragged, setDragged] = useState<ToolbarPosition | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; from: ToolbarPosition; area: Size; bar: Size } | null>(null);
  const shown = dragged ?? settled;
  useEffect(() => { if (!drag.current) setDragged(null); }, [position?.x, position?.y]);

  const sizes = () => {
    const area = sizeOf(root.current?.parentElement);
    const bar = sizeOf(root.current);
    return area && bar ? { area, bar } : null;
  };

  const onGripPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (docked || event.button !== 0) return;
    const measured = sizes();
    if (!measured) return;
    event.preventDefault();
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, from: shown, ...measured };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer no longer active: drag without capture */ }
  };
  const onGripPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    setDragged(moveToolbarPosition(d.from, event.clientX - d.x, event.clientY - d.y, d.area, d.bar));
  };
  const endDrag = (event: React.PointerEvent<HTMLButtonElement>, report: boolean) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    drag.current = null;
    const final = moveToolbarPosition(d.from, event.clientX - d.x, event.clientY - d.y, d.area, d.bar);
    if (report && (final.x !== d.from.x || final.y !== d.from.y)) {
      setDragged(final);
      onPositionChange?.(final);
    } else {
      setDragged(null);
    }
  };
  const onGripKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = nudgeStep(event.shiftKey);
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta || docked) return;
    event.preventDefault();
    event.stopPropagation();
    const measured = sizes();
    if (!measured) return;
    const next = moveToolbarPosition(shown, delta[0], delta[1], measured.area, measured.bar);
    if (next.x === shown.x && next.y === shown.y) return;
    setDragged(next);
    onPositionChange?.(next);
  };

  // Roving focus over the buttons (the grip's arrows move the toolbar instead): one button is in the tab order.
  const [focusId, setFocusId] = useState<string | null>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button[data-toolbar-item]:not([disabled])') ?? []);
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = nextFocusIndex(index, event.key, buttons.length, 'horizontal');
    if (next === null) return;
    event.preventDefault();
    buttons[next].focus();
  };

  if (!visible) return null;

  const button: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, padding: 0, border: 0,
    borderRadius: 6, background: 'transparent', color: 'inherit', cursor: 'pointer', flex: '0 0 auto',
  };
  const divider = <span aria-hidden="true" style={{ width: 1, alignSelf: 'stretch', margin: '4px 2px', background: theme.border }} />;
  const placement: React.CSSProperties = docked
    ? { left: 0, right: 0, bottom: 0, borderRadius: 0, borderWidth: '1px 0 0 0', overflowX: 'auto', justifyContent: 'center' }
    : {
      left: `${shown.x * 100}%`,
      top: `${shown.y * 100}%`,
      transform: `translate(${-shown.x * 100}%, ${-shown.y * 100}%)`,
      borderRadius: 8,
    };

  const ids = [
    ...(docked ? [] : ['grip']),
    ...(isCollapsed || disabled ? [] : starred.map((tool) => `tool:${tool.id}`)),
    ...(!isCollapsed && onDeleteSelected && canDeleteSelected ? ['delete'] : []),
    'collapse',
  ];
  // The first tool is the tab stop (the grip's arrows move the toolbar, so starting there would trap Right).
  const tabStop = focusId && ids.includes(focusId) ? focusId : ids.find((id) => id.startsWith('tool:')) ?? ids[0];
  const roving = (id: string) => ({
    'data-toolbar-item': id,
    tabIndex: id === tabStop ? 0 : -1,
    onFocus: () => setFocusId(id),
  });

  return (
    <div
      ref={root}
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      className={['dwlf-tool-toolbar', docked ? 'dwlf-tool-toolbar--docked' : '', className].filter(Boolean).join(' ')}
      onKeyDown={onKeyDown}
      style={{
        position: 'absolute',
        zIndex: 5,
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: 3,
        background: docked ? theme.solidBackground : theme.background,
        color: theme.text,
        // Longhands only: docking changes the width, and React warns when a shorthand and a longhand mix.
        borderStyle: 'solid',
        borderColor: theme.border,
        borderWidth: 1,
        boxShadow: docked ? 'none' : '0 4px 14px rgba(0, 0, 0, 0.16)',
        touchAction: 'none',
        userSelect: 'none',
        ...placement,
        ...style,
      }}
    >
      {!docked && (
        <button
          type="button"
          {...roving('grip')}
          aria-label="Move toolbar (arrow keys)"
          title="Drag to move"
          className="dwlf-tool-toolbar__grip"
          onPointerDown={onGripPointerDown}
          onPointerMove={onGripPointerMove}
          onPointerUp={(e) => endDrag(e, true)}
          onPointerCancel={(e) => endDrag(e, false)}
          onKeyDown={onGripKeyDown}
          style={{ ...button, width: 18, cursor: drag.current ? 'grabbing' : 'grab', opacity: 0.6 }}
        >
          <ToolIcon d={GLYPHS.grip} strokeWidth={2.4} />
        </button>
      )}
      {!isCollapsed && starred.map((tool) => {
        const armed = tool.id === activeTool;
        return (
          <button
            key={tool.id}
            type="button"
            {...roving(`tool:${tool.id}`)}
            aria-pressed={armed}
            disabled={disabled}
            aria-label={tool.label}
            title={tool.shortcut ? `${tool.label} (${tool.shortcut.toUpperCase()})` : tool.label}
            className={['dwlf-tool-toolbar__tool', armed ? 'dwlf-tool-toolbar__tool--armed' : ''].filter(Boolean).join(' ')}
            onClick={() => onToolChange?.(armed ? null : tool.id)}
            style={{
              ...button,
              background: armed ? theme.accentSoft : 'transparent',
              color: armed ? theme.accent : 'inherit',
              opacity: disabled ? 0.4 : 1,
              cursor: disabled ? 'default' : 'pointer',
            }}
          >
            <ToolIcon d={tool.icon} />
          </button>
        );
      })}
      {!isCollapsed && children}
      {!isCollapsed && onDeleteSelected && (
        <>
          {divider}
          <button
            type="button"
            {...roving('delete')}
            disabled={!canDeleteSelected}
            aria-label="Delete selected drawing"
            title="Delete selected"
            className="dwlf-tool-toolbar__delete"
            onClick={() => onDeleteSelected()}
            style={{ ...button, opacity: canDeleteSelected ? 1 : 0.35, cursor: canDeleteSelected ? 'pointer' : 'default' }}
          >
            <ToolIcon d={GLYPHS.bin} />
          </button>
        </>
      )}
      <button
        type="button"
        {...roving('collapse')}
        aria-expanded={!isCollapsed}
        aria-label={isCollapsed ? 'Show favourite tools' : 'Hide favourite tools'}
        className="dwlf-tool-toolbar__collapse"
        onClick={() => setCollapsed(!isCollapsed)}
        style={{ ...button, width: 22, opacity: 0.7 }}
      >
        <span style={{ display: 'inline-flex', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(90deg)' }}>
          <ToolIcon d={GLYPHS.chevron} size={14} />
        </span>
      </button>
    </div>
  );
};

export default FloatingDrawingToolbar;
