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
