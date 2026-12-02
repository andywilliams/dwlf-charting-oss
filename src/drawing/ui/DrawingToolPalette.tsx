import React, { useCallback, useMemo, useRef, useState } from 'react';
import { DRAWING_TOOLS, DRAWING_TOOL_GROUPS, groupDrawingTools, type DrawingTool, type DrawingToolGroup } from '../registry';
import type { ChartPaletteConfig } from '../../charting/surface';
import { nextFocusIndex, toggleFavourite } from './toolbarState';
import { resolveToolsTheme, StarIcon, ToolIcon, GLYPHS } from './theme';

export interface DrawingToolPaletteProps {
  /**
   * The tools to list (default `DRAWING_TOOLS`, the menu). The opt-in `EXTRA_DRAWING_TOOLS` (positions, alert line,
   * fib extension) join with `resolveDrawingTools({ add })`, as a host's own tools do.
   */
  tools?: readonly DrawingTool[];
  /** Group order and labels (default `DRAWING_TOOL_GROUPS`). */
  groups?: readonly DrawingToolGroup[];
  /** The armed tool: pass the chart's `activeTool`. */
  activeTool?: string | null;
  /** A tool was chosen (its id), or the armed one was chosen again to put it down (`null`). */
  onToolChange?: (toolId: string | null) => void;
  /** Starred tool ids, in toolbar order. Controlled: the palette stores nothing. */
  favourites?: readonly string[];
  /** A star was toggled: the new list. Without it the rows have no star. */
  onFavouritesChange?: (favourites: string[]) => void;
  /** Open group ids (controlled). Omit to let the palette keep it, every group open at first. */
  openGroups?: readonly string[];
  onOpenGroupsChange?: (openGroups: string[]) => void;
  /** Show each tool's default shortcut on its row (default true). The palette binds no keys. */
  showShortcuts?: boolean;
  /**
   * The tools can't be armed (stars still work): pass true where the chart ignores `activeTool`, i.e. its price pane
   * is on a log scale or it has no pane 'price'.
   */
  disabled?: boolean;
  /** Default true, as the chart's. */
  darkMode?: boolean;
  /** The chart's `palette` prop, so the palette matches the chart. */
  palette?: ChartPaletteConfig;
  /** The armed tool's highlight (default a blue that suits the mode). */
  accentColor?: string;
  className?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
}

type Item = { key: string; kind: 'group'; group: string } | { key: string; kind: 'tool'; tool: DrawingTool };

const keyOf = (el: Element | null): string | null => (el instanceof HTMLElement ? el.dataset.paletteKey ?? null : null);

/**
 * The tools by group, each row an icon, a name, its shortcut and a star (DWLF-1001). Presentational and controlled:
 * the host owns the armed tool and the favourites, and renders this wherever it likes (a sidebar, a popover).
 *
 * Keyboard: Up / Down (and Home / End) move between group headers and tools; Enter or Space arms a tool or opens a
 * group; Right on a tool moves to its star and Left comes back; Right / Left on a group header open and close it.
 */
export const DrawingToolPalette = ({
  tools = DRAWING_TOOLS,
  groups = DRAWING_TOOL_GROUPS,
  activeTool = null,
  onToolChange,
  favourites = [],
  onFavouritesChange,
  openGroups,
  onOpenGroupsChange,
  showShortcuts = true,
  disabled = false,
  darkMode = true,
  palette,
  accentColor,
  className,
  style,
  'aria-label': ariaLabel = 'Drawing tools',
}: DrawingToolPaletteProps) => {
  const theme = resolveToolsTheme(darkMode, palette, accentColor);
  const grouped = useMemo(() => groupDrawingTools(tools, groups), [tools, groups]);
  const [ownOpen, setOwnOpen] = useState<string[] | null>(null);
  const open = new Set(openGroups ?? ownOpen ?? grouped.map((g) => g.id));
  const setOpen = (next: string[]) => {
    if (!openGroups) setOwnOpen(next);
    onOpenGroupsChange?.(next);
  };
  const toggleGroup = (id: string, want?: boolean) => {
    const isOpen = open.has(id);
    if (want === isOpen) return;
    setOpen(isOpen ? [...open].filter((g) => g !== id) : [...open, id]);
  };

  const items: Item[] = [];
  for (const group of grouped) {
    items.push({ key: `g:${group.id}`, kind: 'group', group: group.id });
    if (open.has(group.id)) for (const tool of group.tools) items.push({ key: `t:${tool.id}`, kind: 'tool', tool });
  }

  // Roving focus: one item is in the tab order; the arrows move it.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const current = items.find((i) => i.key === focusKey)?.key
    ?? (activeTool && items.some((i) => i.key === `t:${activeTool}`) ? `t:${activeTool}` : items[0]?.key);
  const root = useRef<HTMLDivElement | null>(null);
  const focus = useCallback((key: string) => {
    setFocusKey(key.startsWith('s:') ? `t:${key.slice(2)}` : key);
    root.current?.querySelector<HTMLElement>(`[data-palette-key="${CSS.escape(key)}"]`)?.focus();
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const key = keyOf(event.target as Element);
    if (!key) return;
    const rowKey = key.startsWith('s:') ? `t:${key.slice(2)}` : key;
    const index = items.findIndex((i) => i.key === rowKey);
    const item = items[index];
    let target: string | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const right = event.key === 'ArrowRight';
      if (item?.kind === 'group') toggleGroup(item.group, right);
      else if (item?.kind === 'tool' && onFavouritesChange) target = right ? `s:${item.tool.id}` : `t:${item.tool.id}`;
    } else {
      const next = nextFocusIndex(index, event.key, items.length, 'vertical');
      if (next !== null) target = items[next].key;
    }
    if (target !== null || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') event.preventDefault();
    if (target) focus(target);
  };

  const rowBase: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 0, background: 'transparent', color: 'inherit',
    font: 'inherit', textAlign: 'left', cursor: 'pointer', borderRadius: 6,
  };

  return (
    <div
      ref={root}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      className={['dwlf-tool-palette', className].filter(Boolean).join(' ')}
      onKeyDown={onKeyDown}
      style={{ color: theme.text, fontSize: 13, lineHeight: 1.3, display: 'flex', flexDirection: 'column', gap: 1, ...style }}
    >
      {grouped.map((group) => {
        const isOpen = open.has(group.id);
        const gKey = `g:${group.id}`;
        return (
          <div key={group.id} className="dwlf-tool-palette__group" role="group" aria-label={group.label}>
            <button
              type="button"
              data-palette-key={gKey}
              tabIndex={current === gKey ? 0 : -1}
              aria-expanded={isOpen}
              className="dwlf-tool-palette__group-header"
              onClick={() => toggleGroup(group.id)}
              onFocus={() => setFocusKey(gKey)}
              style={{ ...rowBase, padding: '6px 6px', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', opacity: 0.75 }}
            >
              <span style={{ flex: 1 }}>{group.label}</span>
              <span style={{ display: 'inline-flex', transform: isOpen ? 'none' : 'rotate(-90deg)' }}><ToolIcon d={GLYPHS.chevron} size={12} /></span>
            </button>
            {isOpen && group.tools.map((tool) => {
              const armed = tool.id === activeTool;
              const starred = favourites.includes(tool.id);
              const tKey = `t:${tool.id}`;
              return (
                <div key={tool.id} className="dwlf-tool-palette__row" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button
                    type="button"
                    data-palette-key={tKey}
                    tabIndex={current === tKey ? 0 : -1}
                    aria-pressed={armed}
                    aria-disabled={disabled || undefined}
                    title={tool.shortcut ? `${tool.label} (${tool.shortcut.toUpperCase()})` : tool.label}
                    className={['dwlf-tool-palette__tool', armed ? 'dwlf-tool-palette__tool--armed' : ''].filter(Boolean).join(' ')}
                    onClick={() => { if (!disabled) onToolChange?.(armed ? null : tool.id); }}
                    onFocus={() => setFocusKey(tKey)}
                    style={{
                      ...rowBase,
                      flex: 1,
                      padding: '5px 6px',
                      opacity: disabled ? 0.45 : 1,
                      cursor: disabled ? 'default' : 'pointer',
                      background: armed ? theme.accentSoft : 'transparent',
                      boxShadow: armed ? `inset 2px 0 0 ${theme.accent}` : 'none',
                    }}
                  >
                    <span style={{ display: 'inline-flex', color: armed ? theme.accent : 'inherit' }}><ToolIcon d={tool.icon} /></span>
                    <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tool.label}</span>
                    {showShortcuts && tool.shortcut && (
                      <kbd style={{ fontFamily: 'inherit', fontSize: 11, opacity: 0.6, border: `1px solid ${theme.border}`, borderRadius: 4, padding: '0 4px' }}>
                        {tool.shortcut.toUpperCase()}
                      </kbd>
                    )}
                  </button>
                  {onFavouritesChange && (
                    <button
                      type="button"
                      data-palette-key={`s:${tool.id}`}
                      tabIndex={-1}
                      aria-pressed={starred}
                      aria-label={starred ? `Remove ${tool.label} from favourites` : `Add ${tool.label} to favourites`}
                      title={starred ? 'Remove from favourites' : 'Add to favourites'}
                      className="dwlf-tool-palette__star"
                      onClick={() => onFavouritesChange(toggleFavourite(favourites, tool.id))}
                      style={{ ...rowBase, width: 26, height: 26, justifyContent: 'center', padding: 0, color: starred ? theme.accent : 'inherit', opacity: starred ? 1 : 0.55 }}
                    >
                      <StarIcon filled={starred} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

export default DrawingToolPalette;
