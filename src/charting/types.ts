export interface LinePoint {
  t: number;
  v: number;
}

export interface OhlcPoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export type Candle = OhlcPoint;

export type SeriesType = 'line' | 'hist' | 'area' | 'ohlc' | 'marker' | 'position';

export interface SeriesStyle {
  color?: string;
  /** OHLC only: the down (bear) candle body colour. Unset: a darker shade of `color`. */
  downColor?: string;
  lineWidth?: number;
  dashed?: boolean;
  opacity?: number;
  /**
   * A time band over the pane's whole height, whatever the price axis resolves to, left out of the auto-scaled
   * domain. Area: fills over the points' times; a finite `v` is not read as a price (a non-finite one still breaks the
   * fill between spans), and the band gives no hover value. Position: every box in the series spans
   * the full height in `rewardColor` without prices, unless a datum's own `fullHeight` says otherwise (as the
   * colours fall back from datum to style). Other series types ignore it.
   */
  fullHeight?: boolean;
  /**
   * Area only: fill between the points and this value, not down to the pane's floor: e.g. 0 for a value that
   * changes sign, 1 for a ratio. It is in the pane's y units. Where the series takes part in auto-scaling, the
   * baseline joins the domain too, so it is on screen; that is any `auto` pane without an OHLC series, or with one
   * when `includeOverlaysInAutoScale` is on. Elsewhere (a `fixed` domain, an overlay beside candles) the fill is
   * clamped to the pane, so a baseline off it fills to the pane's edge. Where the points cross it the fill splits at
   * the crossing, so the part above (in `color`) and the part below (in `belowColor`) meet with no gap or overlap.
   * Ignored when `fullHeight` is set, and on a log pane when it is <= 0 (that has no place on a log axis; the area
   * then fills to the floor as without it). The hover value is unchanged.
   */
  baseline?: number;
  /** Area with `baseline` only: the fill colour where the points are below the baseline. Unset: `color`. */
  belowColor?: string;
  markerShape?: 'arrow-up' | 'arrow-down' | 'circle';
  markerSize?: number;
  markerOffsetY?: number;
  markerFontSize?: number;
  markerTextColor?: string;
  markerTextOffsetY?: number;
  /**
   * 'filled' (default) renders the marker as a solid shape.
   * 'outline' renders just the stroke (hollow ring for circles).
   */
  markerVariant?: 'filled' | 'outline';
  /**
   * Stroke width in pixels for the 'outline' variant. Defaults to 1.5.
   * Has no effect on the 'filled' variant.
   */
  markerStrokeWidth?: number;
  /**
   * If > 0, draws a soft halo (a translucent concentric circle) behind
   * the marker. The halo's outer radius is `markerSize + markerHaloSize`.
   * Defaults to 0 (no halo).
   */
  markerHaloSize?: number;
  /**
   * Opacity of the halo, 0..1. Defaults to 0.25.
   */
  markerHaloOpacity?: number;
  riskColor?: string;
  rewardColor?: string;
  bubbleColor?: string;
  textColor?: string;
  fontSize?: number;
  pointer?: boolean;
  padding?: number;
}

export type TooltipFormatter = (point: any) => string;

export interface SeriesSpec {
  key: string;
  type: SeriesType;
  data: any[];
  /** Shorthand for style.color. If both are set, style.color takes precedence. */
  color?: string;
  style?: SeriesStyle;
  tooltipFormatter?: TooltipFormatter;
  showInTooltip?: boolean;
  /**
   * Optional click handler invoked when a point belonging to this series is
   * clicked. The callback receives the raw datum found by the hit-testing
   * logic (for markers this is typically the marker datum; for OHLC, the
   * candle; for lines, the nearest LinePoint).
   *
   * Consumers should treat this as best-effort hit-testing around the
   * current crosshair time.
   */
  onClick?: (raw: any) => void;
}

export interface PaneGuide {
  y: number;
  dashed?: boolean;
  /**
   * Drawn just above the line's start. Labels that would touch are moved apart, or joined into one when their lines
   * share a `startTime` ("W 61.8% / 65%": words they all begin with are said once).
   */
  label?: string;
  color?: string;
  /**
   * Optional start time for partial-width guides (e.g., S/R lines that start
   * at their formation bar). If omitted, the guide extends from the left edge.
   */
  startTime?: number;
  /**
   * Optional end time for partial-width guides. If omitted, the guide extends
   * to the right edge.
   */
  endTime?: number;
}

export interface PaneSpec {
  id: string;
  title?: string;
  heightRatio: number;
  /**
   * `type: 'log'` draws the pane on a base-10 log scale (default `linear`). Meant for price panes over long
   * spans, where a linear axis flattens the early history. It needs positive values: `auto` derives its domain
   * from the positive values only, and a non-positive point clamps to the domain's floor. A pane with no positive
   * values, or a `fixed` domain with a bound <= 0 (an unset `min` counts as 0), falls back to linear.
   * Annotations stay linear-price objects (fib spacing, channel offsets): keep drawing tools off on log panes
   * until their log semantics are decided (see README, "Log price scale").
   */
  yScale: { mode: 'auto' | 'fixed'; min?: number; max?: number; type?: 'linear' | 'log' };
  series: SeriesSpec[];
  guides?: PaneGuide[];
  /**
   * When true, the pane is rendered without its right-edge y-axis tick
   * labels. Useful for "marker band" panes that show events along the
   * time axis but don't have a meaningful price/value scale to label.
   *
   * Has no effect on the pane's hover crosshair or its data — only the
   * visible tick text and tick label positioning are skipped.
   */
  hideYAxis?: boolean;
}

export interface ChartSpec {
  panes: PaneSpec[];
  timeFormatter?: (t: number) => string;
  onCrosshairMove?: (t: number) => void;
  /**
   * When true, include all series (markers, positions, overlays) when deriving
   * the automatic Y-domain for panes that contain OHLC data. By default only
   * OHLC series influence the auto-scale, while panes without OHLC series
   * continue to consider every series to avoid empty domains.
   */
  includeOverlaysInAutoScale?: boolean;
  /**
   * Optional global handler fired when the user clicks on the chart canvas
   * and a nearest series/point has been resolved. This is useful for
   * higher-level interactions (e.g. selecting a cycle-low marker) without
   * requiring every series to declare its own onClick handler.
   */
  onSeriesPointClick?: (info: {
    paneId: string;
    seriesKey: string;
    time: number;
    raw: any;
  }) => void;
}

export interface PaneComputedScale {
  domain: [number, number];
  scale: (value: number) => number;
  invert: (value: number) => number;
  /** `log` only when the pane asked for it and has a positive domain. */
  type?: 'linear' | 'log';
  /** Axis/grid tick values for about `count` labels (log: 1-2-5 per decade, thinned to fit). */
  ticks?: (count: number) => number[];
}

/** X-axis scale function with optional invert/range accessors */
export type XScale = ((value: number) => number) & {
  invert?: (value: number) => number | Date;
  range?: () => [number, number];
};

// ─────────────────────────────────────────────────────────────────────────────
// Chart Annotations (Phase 1)
// ─────────────────────────────────────────────────────────────────────────────

export type AnnotationType = 'hline' | 'vline' | 'text' | 'trendline' | 'ray' | 'crossline' | 'rectangle' | 'emoji' | 'timerange' | 'arrow' | 'channel' | 'fibRetracement' | 'measure' | 'alert_line' | 'brush' | 'pitchfork' | 'fib_extension' | 'order_block' | 'fair_value_gap' | 'bos_line' | 'long_position' | 'short_position';
export type LineStyle = 'solid' | 'dashed' | 'dotted';

export interface AnnotationBase {
  id: string;
  type: AnnotationType;
  symbol: string;
  timeframe: string;
  /** Timeframes this annotation is visible on. Null/undefined/empty = visible on all. */
  visibleTimeframes?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface HLineAnnotation extends AnnotationBase {
  type: 'hline';
  price: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  showPrice: boolean;
}

export interface VLineAnnotation extends AnnotationBase {
  type: 'vline';
  time: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  showTime: boolean;
}

export interface TextAnnotation extends AnnotationBase {
  type: 'text';
  time: number;
  price: number;
  text: string;
  color: string;
  backgroundColor?: string;
  fontSize: number;
}

/** A single point in a freehand brush stroke (chart coordinates). */
export type BrushPoint = LinePoint;

/** Standard Fibonacci retracement level ratios */
export const FIB_LEVELS_DEFAULT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** Optional extension levels beyond the 0–100% range */
export const FIB_EXTENSIONS_DEFAULT = [1.272, 1.618, 2.0, 2.618] as const;

export interface TrendLineAnnotation extends AnnotationBase {
  type: 'trendline';
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  color?: string;
  lineWidth?: number;
  lineStyle?: LineStyle;
  label?: string;
  extendLeft: boolean;
  extendRight: boolean;
}

export interface ChannelAnnotation extends AnnotationBase {
  type: 'channel';
  /** First anchor point of the base line */
  time1: number;
  price1: number;
  /** Second anchor point of the base line */
  time2: number;
  price2: number;
  /**
   * Price offset for the parallel line. Positive = above the base line,
   * negative = below. The parallel line runs through
   * (time1, price1 + priceOffset) → (time2, price2 + priceOffset).
   */
  priceOffset: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  /** Opacity of the fill between the two parallel lines (0–1) */
  fillOpacity: number;
  extendLeft: boolean;
  extendRight: boolean;
}

export interface RayAnnotation extends AnnotationBase {
  type: 'ray';
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
}

export interface RectangleAnnotation extends AnnotationBase {
  type: 'rectangle';
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  color: string;
  fillOpacity: number;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
}

export interface TimeRangeAnnotation extends AnnotationBase {
  type: 'timerange';
  time1: number;
  time2: number;
  color: string;
  /** The band's strength: the fill's opacity, or a hatch's line opacity. */
  fillOpacity: number;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  /**
   * How the band is filled: `solid` (the default) or `hatch`, fine 45° lines in `color` at
   * `fillOpacity`, so two bands of one hue, or a band printed in greyscale, still read apart.
   */
  fillPattern?: 'solid' | 'hatch';
  /** The gap between a hatch's lines, in px. Default 6. */
  hatchSpacing?: number;
  /**
   * How the label is drawn: `badge` (the default), white text on a filled tag in `color`; or `text`,
   * the label alone in `color`, for a quieter chart. A `text` label that would run past the plot's
   * right edge ends at that edge instead.
   */
  labelStyle?: 'badge' | 'text';
  /**
   * A `text` label's outline colour, normally the host's chart background, so it reads over candles,
   * as a BOS line's `labelHalo`. Unset: no outline.
   */
  labelHalo?: string;
  /** A `text` label's colour, for when the band's own colour is too light to read as text. Unset: `color`. */
  labelColor?: string;
  /** A `text` label's font family. Unset: the chart's. */
  labelFontFamily?: string;
  /** A `text` label's font size, in px. Default 11. */
  labelFontSize?: number;
  /**
   * The label's row down from the band's top, 0 first: two bands that can overlap set different rows
   * so their labels never sit on each other. Default 0.
   */
  labelRow?: number;
}

export interface CrossLineAnnotation extends AnnotationBase {
  type: 'crossline';
  time: number;
  price: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  showPrice: boolean;
  showTime: boolean;
}

export interface AlertLineAnnotation extends AnnotationBase {
  type: 'alert_line';
  price: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  showPrice: boolean;
  /** Whether the alert has been triggered */
  triggered: boolean;
  /** Direction: 'above' = alert when price crosses above, 'below' = crosses below */
  direction: 'above' | 'below';
  /** Server-side alert ID from POST /v2/alerts (set after sync) */
  alertId?: string;
}

export interface EmojiAnnotation extends AnnotationBase {
  type: 'emoji';
  time: number;
  price: number;
  emoji: string;
  size: number;
}

export interface ArrowAnnotation extends AnnotationBase {
  type: 'arrow';
  /** Text box / callout origin point */
  time1: number;
  price1: number;
  /** Arrow target point (arrowhead rendered here) */
  time2: number;
  price2: number;
  text: string;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  fontSize: number;
}

export interface FibRetracementAnnotation extends AnnotationBase {
  type: 'fibRetracement' | 'measure';
  /** Swing point 1 (typically the high or low where the move starts) */
  time1: number;
  price1: number;
  /** Swing point 2 (the other extreme of the move) */
  time2: number;
  price2: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  /** Opacity of the fill bands between adjacent levels (0–1) */
  fillOpacity: number;
  /** Fib ratios to display. Defaults to FIB_LEVELS_DEFAULT. */
  levels: number[];
  /** Whether to show extension levels beyond 100% */
  showExtensions: boolean;
  /** Whether to extend level lines to the right edge of the chart */
  extendRight: boolean;
}

export interface MeasureAnnotation extends AnnotationBase {
  type: 'measure';
  /** First anchor point */
  time1: number;
  price1: number;
  /** Second anchor point */
  time2: number;
  price2: number;
  color: string;
}

/**
 * Long/short risk-reward position tool. Renders as a stop zone (red), an
 * entry line, and a target zone (green) bounded by [time1, time2].
 *  - Long:  stop < entry < target  (visually: red below, green above).
 *  - Short: target < entry < stop  (visually: green below, red above).
 */
export interface LongPositionAnnotation extends AnnotationBase {
  type: 'long_position';
  /** Left edge time */
  time1: number;
  /** Right edge time */
  time2: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  /** Position size in account currency or quote units. Optional metadata for
   *  the info badge — does not affect rendering geometry. */
  size?: number;
  label?: string;
}

export interface ShortPositionAnnotation extends AnnotationBase {
  type: 'short_position';
  time1: number;
  time2: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  size?: number;
  label?: string;
}

export interface BrushAnnotation extends AnnotationBase {
  type: 'brush';
  /** Ordered array of points forming the freehand path. */
  points: BrushPoint[];
  color: string;
  lineWidth: number;
}

/**
 * Andrew's Pitchfork — three-point tool.
 * P1 is the pivot (start of the median line).
 * P2 and P3 define the swing high/low.
 * The median line extends from P1 through the midpoint of P2–P3.
 * Upper parallel runs through P2; lower parallel runs through P3.
 */
export interface PitchforkAnnotation extends AnnotationBase {
  type: 'pitchfork';
  /** Pivot point (start of median line) */
  time1: number;
  price1: number;
  /** Second anchor (e.g., swing high) */
  time2: number;
  price2: number;
  /** Third anchor (e.g., swing low) */
  time3: number;
  price3: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  /** Opacity of the fill between upper and lower parallels (0–1) */
  fillOpacity: number;
  /** Extend lines to chart edges */
  extendRight: boolean;
}

/**
 * Fibonacci Extension — three-point tool for projecting price targets.
 * P1 is the start of the initial move (e.g., swing low).
 * P2 is the end of the initial move (e.g., swing high).
 * P3 is the end of the retracement (e.g., pullback low).
 * Extension levels are projected from P3 using the P1→P2 move distance.
 */
export interface FibExtensionAnnotation extends AnnotationBase {
  type: 'fib_extension';
  /** Start of initial move */
  time1: number;
  price1: number;
  /** End of initial move */
  time2: number;
  price2: number;
  /** End of retracement */
  time3: number;
  price3: number;
  color: string;
  lineStyle: LineStyle;
  lineWidth: number;
  label?: string;
  /** Extension levels to display (e.g., [0, 0.618, 1, 1.272, 1.618, 2, 2.618]) */
  levels: number[];
  /** Opacity of the fill between levels (0–1) */
  fillOpacity: number;
  /** Show price labels on each level */
  showPrices: boolean;
}

/**
 * SMC Order Block — a zone where institutional activity occurred.
 * Rendered as a shaded price zone between low and high of the block candle.
 */
export interface OrderBlockAnnotation extends AnnotationBase {
  type: 'order_block';
  /** Time of the order block candle */
  time: number;
  /** Optional right edge — the box extends from `time` to here. Omit for the
      legacy narrow-box behaviour. Use the live edge for active zones, or the
      mitigation time to terminate a spent/ghost block at its fill. */
  endTime?: number;
  /** High price of the order block candle */
  high: number;
  /** Low price of the order block candle */
  low: number;
  /** Direction: bullish (green) or bearish (red) */
  direction: 'bullish' | 'bearish';
  /** Current state of the order block */
  state: 'active' | 'tested' | 'mitigated';
  /** Color (auto-computed from direction if not provided) */
  color?: string;
  /** Fill opacity (0-1) */
  fillOpacity: number;
  /** Border/stroke opacity (0-1). Optional — defaults to 1 (or 0.3 mitigated). */
  strokeOpacity?: number;
  /** Border line style */
  lineStyle: LineStyle;
  /** Border line width */
  lineWidth: number;
  /** Optional label (e.g., "OB", "Buy OB"). Pass '' to suppress the label. */
  label?: string;
}

/**
 * SMC Fair Value Gap — the unfilled gap between three consecutive candles.
 * The gap is between the low of the middle candle and high of the adjacent candle.
 */
export interface FairValueGapAnnotation extends AnnotationBase {
  type: 'fair_value_gap';
  /** Time of the first candle (left side of gap) */
  time1: number;
  /** Time of the third candle (right side of gap) */
  time2: number;
  /** Top of the FVG zone (high of candle1 vs candle3, whichever is higher) */
  top: number;
  /** Bottom of the FVG zone (low of candle1 vs candle3, whichever is lower) */
  bottom: number;
  /** Direction: bullish (green) or bearish (red) */
  direction: 'bullish' | 'bearish';
  /** Whether the FVG has been filled (mitigated) */
  filled: boolean;
  /** Color (auto-computed from direction if not provided) */
  color?: string;
  /** Fill opacity (0-1) */
  fillOpacity: number;
  /** Border/stroke opacity (0-1). Optional — defaults to 1 (or 0.3 when filled). */
  strokeOpacity?: number;
  /** Border line style */
  lineStyle: LineStyle;
  /** Border line width */
  lineWidth: number;
  /** Optional label (e.g., "FVG"). Pass '' to suppress the label entirely. */
  label?: string;
}

/**
 * SMC BOS (Break of Structure) or ChoCH (Change of Character) level line.
 * A horizontal line at the level where price broke a structure.
 */
export interface BosLineAnnotation extends AnnotationBase {
  type: 'bos_line';
  /** Time at which the break occurred (right end of the segment) */
  time: number;
  /**
   * Optional start time — the swing/pivot that was broken. When set, the line
   * is drawn as a bounded horizontal segment from `startTime` to `time` (the
   * SMC convention) instead of extending to the right edge of the chart.
   */
  startTime?: number;
  /** Price level of the break */
  price: number;
  /** Type: BOS or ChoCH */
  bosType: 'BOS' | 'ChoCH';
  /** Direction: bullish (green) or bearish (red) */
  direction: 'bullish' | 'bearish';
  /** Whether this is a confirmed break (vs pending) */
  confirmed: boolean;
  /** Color (auto-computed from direction if not provided) */
  color?: string;
  /** Custom type-label text. Falls back to BOS/ChoCH (from bosType) when unset,
   *  so the bounded-segment primitive can be reused for other level types
   *  (e.g. liquidity pools labelled BSL/SSL). */
  label?: string;
  /** Line style */
  lineStyle: LineStyle;
  /** Line width */
  lineWidth: number;
  /** Show price label */
  showPrice: boolean;
  /** Show type label (BOS/ChoCH, or the custom `label`) */
  showLabel: boolean;
  /**
   * The line's and its label's strength, 0 to 1, as order blocks' and gaps' `strokeOpacity`: set, it
   * replaces the default (1, or 0.5 for a pending line); e.g. faint for earlier breaks behind the latest.
   */
  strokeOpacity?: number;
  /**
   * A colour to outline the type label in, normally the host's chart background, so the label stays
   * legible over candles and zones (a static chart, such as a printed one, cannot be panned to clear
   * it). Unset: no outline. It is a colour, not a theme lookup, so set it where the annotations are
   * built for a render; a saved annotation keeps the colour it was saved with.
   */
  labelHalo?: string;
  /**
   * Where the type label sits, at the drawn line's right end (`end`: a segment's break) or its left
   * end (`start`: a segment's swing): above or below the line just inside that end, or `beside` it,
   * level with the line just outside that end (beside a segment's break, past its price badge when one
   * is drawn; on a full-width line, whose right end is the chart's edge, `end-beside` is drawn as
   * `start-beside`). `auto` is worked out when drawn: the first of
   * end-above, end-below, start-above, start-below, start-beside, end-beside (a full-width line:
   * start-above, start-below, start-beside) whose label box is inside the pane and clear of every
   * order block and fair value gap the layer draws on it and of the line's own price badge; else the
   * first inside the pane; else the first. `auto` promises a clear place by the library's current
   * rule, so a release may move a saved `auto` label to a better place. Older releases: 1.17.0 draws
   * `start-beside` at start-above and `end-beside` at end-above; releases before 1.17.0 ignore the
   * field and draw the line's default. A view rendered directly is given the boxes as `avoidRects`
   * (`orderBlockRect`, `fairValueGapRect`). On a pane, every `auto` label also keeps clear of the other
   * BOS lines and of the labels already placed, in the order the annotations are given: the first gets
   * first choice, so a host lists the break that matters most first (`resolveBosLabels`). Default:
   * `end-above` for a bounded segment, `start-above` for a full-width line.
   */
  labelPlacement?: 'auto' | 'end-above' | 'end-below' | 'start-above' | 'start-below' | 'start-beside' | 'end-beside';
}

export type Annotation = HLineAnnotation | VLineAnnotation | TextAnnotation | TrendLineAnnotation | RayAnnotation | CrossLineAnnotation | RectangleAnnotation | EmojiAnnotation | TimeRangeAnnotation | ArrowAnnotation | ChannelAnnotation | FibRetracementAnnotation | MeasureAnnotation | AlertLineAnnotation | BrushAnnotation | PitchforkAnnotation | FibExtensionAnnotation | OrderBlockAnnotation | FairValueGapAnnotation | BosLineAnnotation | LongPositionAnnotation | ShortPositionAnnotation;// v1.1.1
