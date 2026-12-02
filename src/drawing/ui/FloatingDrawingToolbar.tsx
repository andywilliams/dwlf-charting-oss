import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ALL_DRAWING_TOOLS, type DrawingTool } from '../registry';
import type { ChartPaletteConfig } from '../../charting/surface';
import {
  clampToolbarPosition,
  DEFAULT_TOOLBAR_POSITION,
  deleteFocusHandoff,
  gripNudge,
  isDocked,
  nextFocusIndex,
  nudgedPosition,
  ToolbarDrag,
  uniqueIds,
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
  const starred = uniqueIds(favourites)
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
  const docked = isDocked(dock, areaWidth, dockBelowWidth);

  // Controlled when `position` is given: the host's position is what shows, except mid-drag, when a local copy follows
  // the pointer (no host render per frame) until the release reports it. A move the host refuses or ignores is not
  // kept. Without `position` the toolbar keeps its own.
  const [ownPosition, setOwnPosition] = useState<ToolbarPosition>(DEFAULT_TOOLBAR_POSITION);
  const settled = clampToolbarPosition(position ?? ownPosition);
  const [dragged, setDragged] = useState<ToolbarPosition | null>(null);
  const drag = useRef(new ToolbarDrag()).current;
  const shown = dragged ?? settled;
  const report = (next: ToolbarPosition) => {
    if (position === undefined) setOwnPosition(next);
    onPositionChange?.(next);
  };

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
    drag.start(event.pointerId, event.clientX, event.clientY, settled, measured.area, measured.bar);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer no longer active: drag without capture */ }
  };
  const onGripPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const next = drag.move(event.pointerId, event.clientX, event.clientY);
    if (next) setDragged(next);
  };
  const onGripPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!drag.dragging) return;
    const final = drag.end(event.pointerId, event.clientX, event.clientY);
    // Batched with the host's own update: the next render shows the host's answer, never the local copy.
    setDragged(null);
    if (final) report(final);
  };
  const onGripPointerCancel = (event: React.PointerEvent<HTMLButtonElement>) => {
    drag.cancel(event.pointerId);
    setDragged(null);
  };
  // The grip unmounts when the toolbar docks or empties; a drag cut off that way ends, so the host's position shows.
  const gripMounted = visible && !docked;
  useEffect(() => {
    if (gripMounted) return;
    drag.reset();
    setDragged(null);
  }, [gripMounted, drag]);

  const onGripKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (docked || gripNudge(event.key, false) === null) return;
    event.preventDefault();
    event.stopPropagation();
    const measured = sizes();
    const next = measured && nudgedPosition(settled, event.key, event.shiftKey, measured.area, measured.bar);
    if (next) report(next);
  };

  // Roving focus over the buttons (the grip's arrows move the toolbar instead): one button is in the tab order.
  const [focusId, setFocusId] = useState<string | null>(null);

  // Delete usually disables itself (the host has nothing selected any more), and a disabled button drops focus to
  // the page: hand it to the chevron so a keyboard user stays in the toolbar. The press counts only for the render
  // that answers it (the host's update is flushed with the click); the flag is cleared straight after, so a later,
  // unrelated deselect never moves focus.
  const deletePressed = useRef(false);
  useIsomorphicLayoutEffect(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const handOff = deleteFocusHandoff(deletePressed.current, canDeleteSelected, !active || active === document.body,
      Boolean(active && root.current?.contains(active)));
    if (handOff) root.current?.querySelector<HTMLButtonElement>('[data-toolbar-item="collapse"]')?.focus();
  }, [canDeleteSelected]);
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
    // Centred by the spacers below, not justify-content: centring an overflowing row would push its first buttons off
    // the start edge, out of scroll reach. The spacers shrink to nothing when the row is wider than the screen.
    ? { left: 0, right: 0, bottom: 0, borderRadius: 0, borderWidth: '1px 0 0 0', overflowX: 'auto', touchAction: 'pan-x' }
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
          onPointerUp={onGripPointerUp}
          onPointerCancel={onGripPointerCancel}
          onLostPointerCapture={onGripPointerCancel}
          onKeyDown={onGripKeyDown}
          style={{ ...button, width: 18, cursor: dragged ? 'grabbing' : 'grab', opacity: 0.6, touchAction: 'none' }}
        >
          <ToolIcon d={GLYPHS.grip} strokeWidth={2.4} />
        </button>
      )}
      {docked && <span aria-hidden="true" style={{ flex: '1 0 0' }} />}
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
            onClick={() => {
              deletePressed.current = true;
              onDeleteSelected();
              setTimeout(() => { deletePressed.current = false; }, 0);
            }}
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
      {docked && <span aria-hidden="true" style={{ flex: '1 0 0' }} />}
    </div>
  );
};

export default FloatingDrawingToolbar;
