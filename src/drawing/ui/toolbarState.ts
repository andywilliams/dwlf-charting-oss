/**
 * Pure state helpers for the tool palette and the floating toolbar (DWLF-1001). No React, no DOM, so the
 * position, keyboard and favourites rules are tested on plain values.
 */

/**
 * Where the floating toolbar sits, as fractions of the room it can move in: `x: 0` is flush left and `x: 1` flush
 * right, `y: 0` flush top and `y: 1` flush bottom. A fraction stays inside the chart whatever its size, so a host
 * can store it and restore it on another screen.
 */
export interface ToolbarPosition {
  x: number;
  y: number;
}

export const DEFAULT_TOOLBAR_POSITION: ToolbarPosition = { x: 0.5, y: 0 };

const unit = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** A position with both fractions inside [0, 1] (a non-number is 0). */
export const clampToolbarPosition = (position: ToolbarPosition | null | undefined): ToolbarPosition => (
  position ? { x: unit(position.x), y: unit(position.y) } : DEFAULT_TOOLBAR_POSITION
);

export interface Size {
  width: number;
  height: number;
}

/**
 * The position after moving the toolbar by (dx, dy) px from `from`, in a container of `container` px holding a
 * toolbar of `toolbar` px. The room it moves in is the container less the toolbar; with no room on an axis that
 * axis stays where it was. The result is clamped, so a drag past an edge stops at the edge.
 */
export const moveToolbarPosition = (
  from: ToolbarPosition,
  dx: number,
  dy: number,
  container: Size,
  toolbar: Size,
): ToolbarPosition => {
  const start = clampToolbarPosition(from);
  const roomX = container.width - toolbar.width;
  const roomY = container.height - toolbar.height;
  return {
    x: roomX > 0 ? unit(start.x + dx / roomX) : start.x,
    y: roomY > 0 ? unit(start.y + dy / roomY) : start.y,
  };
};

/** The favourites with `id` added (at the end) or, when it is there, removed. A new array; the input is not changed. */
export const toggleFavourite = (favourites: readonly string[], id: string): string[] => (
  favourites.includes(id) ? favourites.filter((f) => f !== id) : [...favourites, id]
);

/**
 * Roving focus: the index a key moves to in a list of `count` items, or null for a key that does not move.
 * `orientation` picks the arrow pair (vertical: up / down; horizontal: left / right). Home and End jump to the ends;
 * the arrows wrap.
 */
export const nextFocusIndex = (
  current: number,
  key: string,
  count: number,
  orientation: 'vertical' | 'horizontal',
): number | null => {
  if (count <= 0) return null;
  const back = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
  const forward = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  const at = Math.min(Math.max(current, 0), count - 1);
  switch (key) {
    case back: return (at - 1 + count) % count;
    case forward: return (at + 1) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
};

/** The px a keyboard nudge of the toolbar grip moves: Shift moves further. */
export const nudgeStep = (shift: boolean): number => (shift ? 40 : 8);

/** The (dx, dy) px an arrow key on the focused grip moves the toolbar, or null for any other key. */
export const gripNudge = (key: string, shift: boolean): [number, number] | null => {
  const step = nudgeStep(shift);
  switch (key) {
    case 'ArrowLeft': return [-step, 0];
    case 'ArrowRight': return [step, 0];
    case 'ArrowUp': return [0, -step];
    case 'ArrowDown': return [0, step];
    default: return null;
  }
};

/** Whether the toolbar docks: forced by `dock`, or (auto) while the measured area is narrower than the breakpoint. */
export const isDocked = (dock: 'auto' | 'always' | 'never', areaWidth: number | null, dockBelowWidth: number): boolean => (
  dock === 'always' || (dock === 'auto' && areaWidth !== null && areaWidth < dockBelowWidth)
);

/** The ids once each, first occurrence kept (restored favourites can repeat one). */
export const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)];

/** A focusable item of the palette, in display order. */
export type PaletteItem = { key: string; kind: 'group'; group: string } | { key: string; kind: 'tool'; tool: string };

/** What a key does in the palette: move focus to an item key (`s:<id>` is a tool's star), and/or open or close a group. */
export interface PaletteKeyAction {
  focus?: string;
  group?: { id: string; open: boolean };
  /** The key is the palette's (the browser's default, e.g. scrolling, is prevented). */
  handled: boolean;
}

/**
 * The palette's keyboard rule. Up / Down / Home / End move between items (a star counts as its row); Right / Left on
 * a group header open / close it; on a tool, Right moves to its star and Left back (only with stars).
 */
export const paletteKeyAction = (items: readonly PaletteItem[], focusedKey: string, key: string, hasStars: boolean): PaletteKeyAction => {
  const rowKey = focusedKey.startsWith('s:') ? `t:${focusedKey.slice(2)}` : focusedKey;
  const index = items.findIndex((i) => i.key === rowKey);
  const item = items[index];
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const right = key === 'ArrowRight';
    if (item?.kind === 'group') return { group: { id: item.group, open: right }, handled: true };
    if (item?.kind === 'tool' && hasStars) return { focus: right ? `s:${item.tool}` : `t:${item.tool}`, handled: true };
    return { handled: true };
  }
  const next = nextFocusIndex(index, key, items.length, 'vertical');
  return next === null ? { handled: false } : { focus: items[next].key, handled: true };
};

/**
 * The toolbar's drag, as a state machine on plain numbers: press on the grip, move, release (report) or cancel
 * (no report). `shown` is what to draw while dragging; the component draws the host's position otherwise.
 */
export class ToolbarDrag {
  private active: { pointerId: number; x: number; y: number; from: ToolbarPosition; area: Size; bar: Size } | null = null;

  get dragging(): boolean {
    return this.active !== null;
  }

  start(pointerId: number, x: number, y: number, from: ToolbarPosition, area: Size, bar: Size): void {
    this.active = { pointerId, x, y, from: clampToolbarPosition(from), area, bar };
  }

  /** The position under the pointer, or null when this pointer is not the drag's. */
  move(pointerId: number, x: number, y: number): ToolbarPosition | null {
    const d = this.active;
    if (!d || d.pointerId !== pointerId) return null;
    return moveToolbarPosition(d.from, x - d.x, y - d.y, d.area, d.bar);
  }

  /** Release: the position to report, or null (another pointer, or it did not move). The drag is over either way. */
  end(pointerId: number, x: number, y: number): ToolbarPosition | null {
    const d = this.active;
    if (!d || d.pointerId !== pointerId) return null;
    const final = this.move(pointerId, x, y)!;
    this.active = null;
    return final.x === d.from.x && final.y === d.from.y ? null : final;
  }

  /** The browser took the pointer: the drag ends with nothing to report. */
  cancel(pointerId: number): void {
    if (this.active?.pointerId === pointerId) this.active = null;
  }

  /** The grip went away mid-drag (the toolbar docked or emptied): end whatever drag there is, reporting nothing. */
  reset(): void {
    this.active = null;
  }
}

/** A grip key's new position (to report), or null for a key that is not a nudge or a nudge that cannot move it. */
export const nudgedPosition = (from: ToolbarPosition, key: string, shift: boolean, area: Size, bar: Size): ToolbarPosition | null => {
  const delta = gripNudge(key, shift);
  if (!delta) return null;
  const start = clampToolbarPosition(from);
  const next = moveToolbarPosition(start, delta[0], delta[1], area, bar);
  return next.x === start.x && next.y === start.y ? null : next;
};

/**
 * After Delete: whether focus goes to the chevron. Only for the render that answers the press (the flag is cleared
 * straight after), only once Delete is disabled, and only when focus was dropped to the page or is still in the toolbar.
 */
export const deleteFocusHandoff = (pressedThisRender: boolean, canDelete: boolean, focusDropped: boolean, focusInside: boolean): boolean => (
  pressedThisRender && !canDelete && (focusDropped || focusInside)
);
