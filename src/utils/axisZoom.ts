/**
 * Axis drag zoom (DWLF-1090): the maths behind dragging the price and time axes, kept pure so the
 * gesture can be tested without a browser. The chart wires it up in `hooks/useAxisZoom`.
 */

export type Domain = [number, number];
export type AxisScaleType = 'linear' | 'log';

/** Travel before a press on an axis becomes a drag, so a click (or the first of a double-click) never zooms. */
export const AXIS_DRAG_THRESHOLD_PX = 3;

/** The fewest bars a time-axis drag can zoom in to: the wheel's limit. */
export const MIN_VISIBLE_BARS = 5;

/** How far one drag can stretch or squeeze an axis, either way. */
const MAX_DRAG_FACTOR = 16;

/** A manual price span stays within these multiples of the pane's auto span. */
export const MIN_SPAN_RATIO = 1 / 1000;
export const MAX_SPAN_RATIO = 50;

/** Strip sizes in px: the price labels sit right-aligned 40px in from the edge, the time labels in the bottom 16px. */
export const AXIS_STRIPS = {
  fine: { price: 64, time: 30 },
  coarse: { price: 80, time: 40 },
} as const;

const clampFactor = (factor: number) => Math.max(1 / MAX_DRAG_FACTOR, Math.min(MAX_DRAG_FACTOR, factor));

/**
 * How much a vertical drag on the price axis stretches the price span. `dy` is the pointer's travel since the press,
 * positive downwards. Half a pane down doubles the span (zoom out); half a pane up halves it (zoom in).
 */
export function priceDragFactor(dy: number, paneHeight: number): number {
  if (!(paneHeight > 0) || !Number.isFinite(dy)) return 1;
  return clampFactor(2 ** ((2 * dy) / paneHeight));
}

/**
 * How much a horizontal drag on the time axis multiplies the bars shown. As TradingView: dragging right spreads the
 * bars (fewer shown, zoom in), dragging left squeezes them (more shown, zoom out). Half the plot's width halves or
 * doubles the count.
 */
export function timeDragFactor(dx: number, plotWidth: number): number {
  if (!(plotWidth > 0) || !Number.isFinite(dx)) return 1;
  return clampFactor(2 ** ((-2 * dx) / plotWidth));
}

const toAxis = (value: number, type: AxisScaleType) => (type === 'log' ? Math.log10(value) : value);
const fromAxis = (value: number, type: AxisScaleType) => (type === 'log' ? 10 ** value : value);

/** A log domain needs both ends above zero; otherwise the pane draws linear, and so does this maths. */
const effectiveType = (domain: Domain, type: AxisScaleType): AxisScaleType => (
  type === 'log' && domain[0] > 0 && domain[1] > 0 ? 'log' : 'linear'
);

/**
 * The domain stretched by `factor` about its centre: the centre of the axis stays put while both ends move, as
 * TradingView's price scale does. A log domain stretches in decades, so it stays positive.
 */
export function scaleDomainAboutCentre(domain: Domain, factor: number, type: AxisScaleType = 'linear'): Domain {
  const t = effectiveType(domain, type);
  const [a, b] = [toAxis(domain[0], t), toAxis(domain[1], t)];
  const centre = (a + b) / 2;
  const half = ((b - a) / 2) * factor;
  return [fromAxis(centre - half, t), fromAxis(centre + half, t)];
}

/**
 * Keeps a manual domain's span within MIN_SPAN_RATIO..MAX_SPAN_RATIO of the auto span, about its own centre. A
 * non-finite or empty domain returns `fallback` (the domain at the press), so a drag never leaves the axis broken.
 */
export function clampDomainSpan(domain: Domain, autoDomain: Domain, type: AxisScaleType, fallback: Domain): Domain {
  const t = effectiveType(autoDomain, type);
  if (t === 'log' && !(domain[0] > 0 && domain[1] > 0)) return fallback;
  const [a, b] = [toAxis(domain[0], t), toAxis(domain[1], t)];
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return fallback;
  const autoSpan = toAxis(autoDomain[1], t) - toAxis(autoDomain[0], t);
  if (!(autoSpan > 0) || !Number.isFinite(autoSpan)) return domain;
  const span = b - a;
  const target = Math.max(autoSpan * MIN_SPAN_RATIO, Math.min(autoSpan * MAX_SPAN_RATIO, span));
  if (target === span) return domain;
  return scaleDomainAboutCentre(domain, target / span, t);
}

export interface PriceDragInput {
  /** The pane's domain when the drag began. */
  domain0: Domain;
  /** The pane's auto-scaled domain now, the reference for the span limits. */
  autoDomain: Domain;
  type: AxisScaleType;
  dy: number;
  paneHeight: number;
}

/** The pane's domain for a price-axis drag `dy` px from the press. Computed from the press, so returning to it restores it exactly. */
export function priceDragDomain({ domain0, autoDomain, type, dy, paneHeight }: PriceDragInput): Domain {
  const stretched = scaleDomainAboutCentre(domain0, priceDragFactor(dy, paneHeight), type);
  return clampDomainSpan(stretched, autoDomain, type, domain0);
}

/**
 * The domain moved by a vertical drag of the plot `dy` px (positive downwards): the candles follow the pointer. A log
 * domain moves in decades.
 */
export function panDomain(domain: Domain, dy: number, paneHeight: number, type: AxisScaleType = 'linear'): Domain {
  if (!(paneHeight > 0) || !Number.isFinite(dy)) return domain;
  const t = effectiveType(domain, type);
  const [a, b] = [toAxis(domain[0], t), toAxis(domain[1], t)];
  const shift = (dy * (b - a)) / paneHeight;
  return [fromAxis(a + shift, t), fromAxis(b + shift, t)];
}

export interface TimeDragInput {
  /** The window when the drag began, in bar indices (end exclusive). */
  window0: { start: number; end: number };
  dx: number;
  plotWidth: number;
  /** The widest the window can be (bars plus the default blank slots). */
  maxCount: number;
  minBars?: number;
}

/**
 * The window for a time-axis drag `dx` px from the press. The right edge stays where it was (TradingView anchors the
 * latest bar); the count of bars scales by `timeDragFactor`, between the wheel's limits. Zooming out stops when the
 * window reaches the first bar, rather than moving the right edge.
 */
export function timeDragWindow({ window0, dx, plotWidth, maxCount, minBars = MIN_VISIBLE_BARS }: TimeDragInput): { start: number; end: number } {
  // The right edge stays put, also past the default blank slots (the pan hook clamps the window it settles on).
  const end = Math.max(0, window0.end);
  const count0 = Math.max(1, window0.end - window0.start);
  const wanted = Math.round(count0 * timeDragFactor(dx, plotWidth));
  // Never wider than the window can be, so the pan hook's clamp keeps the right edge rather than trimming it.
  const count = Math.max(Math.min(minBars, end), Math.min(end, maxCount, wanted));
  return { start: end - count, end };
}

/** Whether a time window is the chart's default one: the latest `initialVisibleCount` bars and slots, as `resetView` places it. */
export function isDefaultTimeWindow(window: { start: number; end: number }, total: number, initialVisibleCount: number): boolean {
  const count = Math.min(initialVisibleCount, total);
  return window.end === total && window.end - window.start === count;
}

export interface Tap {
  time: number;
  x: number;
  y: number;
}

/** Two presses close enough in time and place to be a double-click or double-tap. */
export function isDoubleTap(previous: Tap | null, next: Tap, maxMs = 300, maxPx = 10): boolean {
  if (!previous) return false;
  return next.time - previous.time <= maxMs && Math.hypot(next.x - previous.x, next.y - previous.y) <= maxPx;
}

export interface StripLayoutPane {
  id: string;
  y: number;
  height: number;
  hideYAxis?: boolean;
}

export interface AxisStripLayout {
  width: number;
  height: number;
  panes: StripLayoutPane[];
  /** Every pane that shows prices, or only the panes named. */
  price: boolean | readonly string[];
  time: boolean;
  controls: boolean;
  coarse?: boolean;
}

export type AxisStrip =
  | { kind: 'price'; paneId: string; x: number; y: number; width: number; height: number }
  | { kind: 'time'; x: number; y: number; width: number; height: number }
  | { kind: 'corner'; x: number; y: number; width: number; height: number };

/**
 * Where the axis strips sit, in svg pixels. The chart has no axis gutters: the labels are drawn over the plot, so the
 * strips are the plot's right edge (one per pane that shows a price axis) and its foot. Where they meet, the corner
 * holds the reset controls. The price strip of the last pane stops above the time strip.
 */
export function axisStrips({ width, height, panes, price, time, controls, coarse = false }: AxisStripLayout): AxisStrip[] {
  if (!(width > 0) || !(height > 0)) return [];
  const size = coarse ? AXIS_STRIPS.coarse : AXIS_STRIPS.fine;
  const priceW = Math.min(size.price, width / 3);
  const timeH = Math.min(size.time, height / 3);
  const bottomBand = time || controls ? timeH : 0;
  const strips: AxisStrip[] = [];
  if (price) {
    panes.forEach((pane) => {
      if (pane.hideYAxis || (Array.isArray(price) && !price.includes(pane.id))) return;
      const bottom = Math.min(pane.y + pane.height, height - bottomBand);
      if (bottom - pane.y <= 0) return;
      strips.push({ kind: 'price', paneId: pane.id, x: width - priceW, y: pane.y, width: priceW, height: bottom - pane.y });
    });
  }
  const cornerW = controls ? priceW : 0;
  if (time) {
    strips.push({ kind: 'time', x: 0, y: height - timeH, width: width - cornerW, height: timeH });
  }
  if (controls) {
    strips.push({ kind: 'corner', x: width - cornerW, y: height - timeH, width: cornerW, height: timeH });
  }
  return strips;
}
