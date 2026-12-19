# @dwlf/charting

React charting library for financial data — candlestick charts, annotations, overlays, and interaction hooks.

Built with D3 and SVG. Zero indicator dependencies — bring your own data.

## Install

```bash
npm install @dwlf/charting
# or
pnpm add @dwlf/charting
```

## Quick Start

```tsx
import { DWLFChart } from '@dwlf/charting';
import '@dwlf/charting/styles';
import type { ChartSpec } from '@dwlf/charting';

const spec: ChartSpec = {
  panes: [
    {
      id: 'price',
      heightRatio: 3,
      yScale: { mode: 'auto' },
      series: [
        {
          key: 'candles',
          type: 'ohlc',
          data: candles, // array of { t, o, h, l, c }
        },
      ],
    },
  ],
};

function MyChart() {
  return <DWLFChart spec={spec} darkMode={true} enablePanZoom={true} />;
}
```

`@dwlf/charting/styles` is the stylesheet. It ships its own type declarations, so a TypeScript app with `noUncheckedSideEffectImports` (on in the Vite templates) builds without a hand-written `declare module`.

The chart takes its size from its container (400 px high when the container sets no height). It measures the container before the first paint, and a `ResizeObserver` follows it after that, so it also draws in a headless browser (screenshots, tests).

## Dark Mode

Dark mode is supported via the `darkMode` prop (defaults to `true`):

```tsx
<DWLFChart spec={spec} darkMode={true} />
```

This controls the background, text, grid, crosshair, tooltip, and candle colors automatically. To set the down-candle colour yourself, give the OHLC series `style.downColor`.

For further customisation, use `axisColors`:

```tsx
<DWLFChart
  spec={spec}
  darkMode={true}
  axisColors={{ dark: '#8b949e', light: '#57606a' }}
/>
```

To match the chart's surface to your own theme, pass `palette` with per-mode overrides. Any key left
out (or empty) keeps the default:

```tsx
<DWLFChart
  spec={spec}
  darkMode={isDark}
  palette={{
    dark: { background: '#0a0a0c', grid: 'rgba(255,255,255,0.06)', text: '#ffffff', tooltipBackground: '#18181c' },
    light: { background: '#ffffff', text: '#0a0a0c' },
  }}
/>
```

`background` is the plot surface. `grid` sets the grid lines, any pane guide without its own colour (e.g. 20/80 levels), and the tooltip border. `text` sets pane
titles, tooltip text and the crosshair price label; axis ticks use `axisColors`. `tooltipBackground` sets
the tooltip and the price-label box.

## Timestamps

**Important:** The charting library expects timestamps in **milliseconds** (Unix epoch in ms). If your data uses seconds (common in crypto APIs), multiply by 1000:

```tsx
const chartData = candles.map(c => ({
  t: c.t * 1000, // seconds → milliseconds
  o: c.o,
  h: c.h,
  l: c.l,
  c: c.c,
}));
```

When pairing with `@dwlf/indicators`, note that indicator output uses the same timestamp format as input. If your source data uses seconds, the indicator output will too — convert when passing to the chart.

## Series Configuration

Each pane contains an array of series. Every series needs a `key` (unique identifier), `type`, and `data`.

### Series Types

| Type | Description | Data format |
|------|-------------|-------------|
| `ohlc` | Candlestick chart | `{ t, o, h, l, c }[]` |
| `line` | Line chart | `{ t, v }[]` |
| `hist` | Histogram bars | `{ t, v }[]` |
| `area` | Filled area | `{ t, v }[]`; with `style.baseline` it fills around that value instead of down to the pane's floor (see [Baseline fill](#baseline-fill)); with `style.fullHeight: true` it fills the pane's whole height over its times (a time band) and never widens the price axis; each point still needs a finite placeholder `v` (e.g. 0), and a non-finite one breaks the fill between spans |
| `marker` | Point markers | `{ t, v, label?, shape?, color?, size? }[]` |
| `position` | Trade boxes, or full-height time bands | `{ start, end?, entry, stop, target, riskColor?, rewardColor?, messages? }[]`; with `fullHeight: true` (per box, or for the whole series in `style.fullHeight`) the box spans the pane's whole height in `rewardColor`, needs no prices and never widens the price axis |

### Series Colors

Set colors with the `color` shorthand or `style.color` (both work):

```tsx
// Shorthand
{ key: 'ema8', type: 'line', data: ema8, color: '#58a6ff' }

// Full style object (takes precedence)
{ key: 'ema8', type: 'line', data: ema8, style: { color: '#58a6ff', lineWidth: 2, dashed: true } }
```

### Style Options

```tsx
interface SeriesStyle {
  color?: string;        // Series color
  downColor?: string;    // OHLC only: down-candle body colour (default: a darker shade of color)
  lineWidth?: number;    // Line thickness (default: 1.5)
  dashed?: boolean;      // Dashed line
  opacity?: number;      // Opacity (0-1)
  markerShape?: 'arrow-up' | 'arrow-down' | 'circle';
  markerSize?: number;
  baseline?: number;     // Area only: fill around this value (see Baseline fill)
  belowColor?: string;   // Area with baseline: fill colour below it (default: color)
}
```

### Baseline fill

An `area` with `style.baseline` fills between its points and that value, not down to the pane's floor: for example 0 for a value that changes sign, or 1 for a ratio. The part above is in `color` and the part below in `belowColor`:

```tsx
{ key: 'fill', type: 'area', data: points, style: { baseline: 0, color: '#3b82f6', belowColor: '#f59e0b' } },
{ key: 'edge', type: 'line', data: points, color: '#e5e7eb' }, // an area draws no line of its own
```

- Where the points cross the baseline, both fills end at the interpolated crossing, so they meet with no gap or overlap.
- Where the series takes part in auto-scaling (any `auto` pane without candles, or with them when `includeOverlaysInAutoScale` is on), the baseline joins the domain too, so it is on screen. Elsewhere (a `fixed` domain, an overlay beside candles) the fill is clamped to the pane: a baseline off it fills to the pane's edge.
- `belowColor` unset: the part below is in `color` too.
- On a log pane a baseline <= 0 has no place, so it is ignored and the area fills to the floor as without it.
- `fullHeight` wins: a full-height area ignores `baseline`.
- The hover value is the point's value, unchanged.

## Multi-Pane Layout

Use `heightRatio` to control pane proportions:

```tsx
const spec: ChartSpec = {
  panes: [
    {
      id: 'price',
      heightRatio: 3,  // 75% of height
      yScale: { mode: 'auto' },
      series: [{ key: 'candles', type: 'ohlc', data: candles }],
    },
    {
      id: 'dss',
      heightRatio: 1,  // 25% of height
      yScale: { mode: 'fixed', min: 0, max: 100 },
      series: [
        { key: 'dss', type: 'line', data: dssData, color: '#22c55e' },
        { key: 'signal', type: 'line', data: signalData, color: '#ef4444' },
      ],
      guides: [
        { y: 80, dashed: true, label: 'OB', color: '#ef4444' },
        { y: 20, dashed: true, label: 'OS', color: '#22c55e' },
      ],
    },
  ],
};
```

### Log price scale

For long histories (e.g. Bitcoin from 2015), set `yScale.type: 'log'` so that equal ratios get equal heights:

```tsx
{ id: 'price', heightRatio: 3, yScale: { mode: 'auto', type: 'log' }, series: [{ key: 'candles', type: 'ohlc', data: candles }] }
```

- `auto` pads the domain by 15 % of its span in decades.
- Ticks are 1-2-5 per decade, thinned to whole decades over a wide span. Under one decade they are linear ticks.
- Prices under 1 on a log pane (ticks and the crosshair label) show 4 significant figures, not 2 decimals.
- Only positive values place the domain. A non-positive point (e.g. a hist bar's 0 base) clamps to the floor.
- A pane with no positive values falls back to linear, and so does a `fixed` domain with a bound <= 0 (an unset `min` counts as 0). The computed scale's `type` says which one it drew.
- The default is `linear`.

⚠️ **Annotations are linear-price objects.** Their anchors follow the axis. Fib levels, channel offsets and
brush moves are still spaced in linear price, and a trendline's extension is straight in pixels. So on a log
pane a saved channel or fib won't look the way it would on a linear pane. Until log semantics for annotations
are decided, the chart ignores `activeTool` on a log price pane (no drawing there); hosts placing annotations
their own way should keep that off too (`interactiveAnnotations={false}`), and should not evaluate saved
trendline or channel prices against a log view.

## DWLFChart Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `spec` | `ChartSpec` | — | Chart specification (panes, series, guides) |
| `darkMode` | `boolean` | `true` | Dark/light theme |
| `enablePanZoom` | `boolean` | `false` | Enable scroll-to-zoom and drag-to-pan |
| `axisZoom` | `boolean \| { price?: boolean \| paneIds[], time?, controls? }` | `false` | TradingView-style drag on the price and time axes, with reset (see [Axis drag zoom](#axis-drag-zoom)); needs `enablePanZoom` |
| `onAxisZoomChange` | `({ priceDomains, timeDefault }) => void` | — | The axis-zoomed view changed (manual panes' domains; whether time is at its default) |
| `timeframe` | `string` | `'daily'` | Affects X-axis date formatting (`'daily'`, `'weekly'`, `'4h'`, `'1h'`) |
| `initialVisibleCount` | `number` | — | Number of candles visible initially (controls default zoom) |
| `extraRightSlots` | `number` | — | Blank slots after the last bar in the default view; with `axisZoom` a pan can go further (see [Right-Side Buffer](#right-side-buffer)) |
| `visibleRange` | `{ startTime: number; endTime: number }` | — | Time span (epoch ms) the x-axis shows, set by the host; replaces pan/zoom while set |
| `visibleRangeTransitionMs` | `number` | `700` | How long a change of `visibleRange` eases for |
| `onVisibleRangeSettled` | `(range) => void` | — | Called once the chart shows `visibleRange` |
| `compressGaps` | `boolean` | `false` | Remove weekend/holiday gaps |
| `crosshairSnapMode` | `'series' \| 'pointer'` | `'series'` | `'pointer'` follows mouse freely, `'series'` snaps to nearest candle |
| `showCrosshairPriceLabel` | `boolean` | `true` | Show price label on crosshair |
| `axisColors` | `{ light?: string; dark?: string }` | — | Custom axis/crosshair colors |
| `palette` | `{ light?: ChartSurfaceColors; dark?: ChartSurfaceColors }` | — | Per-mode surface colours: `background`, `grid`, `text`, `tooltipBackground` |
| `showCrosshairTimeLabel` | `boolean` | `true` | Crosshair date as a label on the time axis |
| `showPaneTooltips` | `boolean` | `true` | Per-pane hover box (title, date, series values); turn off if the host shows hovered values itself |
| `annotations` | `Annotation[]` | — | Chart annotations (lines, text, fib, etc.) |
| `className` | `string` | — | CSS class on container |
| `style` | `CSSProperties` | — | Inline styles on container |
| `animationState` | `ChartAnimationState` | — | Control entry animations |
| `activeTool` | `string \| null` | — | The armed drawing tool (see [Drawing tools](#drawing-tools)) |
| `drawingTools` | `DrawingTool[]` | defaults + extras | The tools `activeTool` names |
| `onToolChange` | `(tool \| null) => void` | — | The chart asks to change the tool (null on Escape) |
| `onAnnotationCreate` | `(draft) => void` | — | A placement finished: `{ tool, points: [{ time, price }] }` |
| `onDraftChange` | `(draft \| null) => void` | — | The placement in progress (not during a freehand stroke) |
| `snapToCandles` | `boolean` | point tools snap, freehand doesn't | Snap drawn points to the nearest candle's time |
| `drawingStyle` | `{ color?, lineWidth? }` | `#3b82f6`, 2 | Colour and width of the drawing preview |

## Crosshair Modes

By default the crosshair snaps to the nearest candle (`'series'` mode). Most traders prefer the crosshair to follow the mouse freely — use `'pointer'` mode:

```tsx
<DWLFChart spec={spec} crosshairSnapMode="pointer" />
```

| Mode | Behaviour |
|------|-----------|
| `'series'` (default) | Snaps to nearest candle — good for precise OHLC readouts |
| `'pointer'` | Follows mouse position freely — feels more natural for interactive use |

## Pan & Zoom

Set `enablePanZoom={true}` to enable scroll-to-zoom and drag-to-pan. **This is off by default**, so the chart won't capture mouse scroll events unless you opt in.

```tsx
<DWLFChart spec={spec} enablePanZoom={true} />
```

If the chart is embedded in a scrollable page, be aware that `enablePanZoom` will capture scroll events over the chart area for zooming. You may want to place the chart in a fixed-height container so page scrolling still works outside the chart.

Use `initialVisibleCount` to control how many candles are visible on first render (the default shows all data):

```tsx
<DWLFChart spec={spec} enablePanZoom={true} initialVisibleCount={100} />
```

## Axis drag zoom

`axisZoom` adds TradingView-style axis dragging on top of pan/zoom. It is **off by default**, so hosts that don't ask for it are unchanged.

```tsx
<DWLFChart spec={spec} enablePanZoom axisZoom />
```

- **Price axis** (the right edge of each pane that shows prices): drag up to stretch prices, down to squeeze them, about the middle of the axis. The pane leaves auto-scale and holds that range (new bars may run off it) until reset. A log pane stretches in decades.
- **Plot, once prices are manual**: dragging the plot moves that pane up and down as well as through time (until then a drag pans through time only, as before).
- **Time axis** (the foot of the chart): drag right to zoom in, left to zoom out. The latest bar stays where it is; the limits are the wheel's.
- **Plot pan into the future** (`futurePan`, on by default): a pan can drag the latest bar most of the way across, leaving blank dated space on the right (see [Right-Side Buffer](#right-side-buffer)); double-clicking the time axis or ⟲ returns to the default. `onViewportChange`'s `endIndex` (and `endTime`) can then run well past `barCount + extraRightSlots`.
- **Reset**: double-click (or double-tap) an axis to reset it. The corner where the axes meet holds **A** (lit while any pane is manual; click for auto prices) and **⟲** (shown once the view has changed; resets prices and time). From code: `ref.current.resetView()` resets time and prices; `setPriceDomain(paneId, [min, max] | null)` and `getPriceDomains()` set and read a pane's manual prices (null is auto), so a host can save and restore the view.
- A new series, a new `timeframe` or a host `visibleRange` returns prices to auto. Time keeps whatever window the host or the series carry gives it.
- `{ price, time, controls, futurePan }` turns parts off, e.g. `axisZoom={{ controls: false }}` for a host with its own reset button. `price` can name panes, e.g. `axisZoom={{ price: ['price'] }}` to keep a 0–100 oscillator pinned. `onAxisZoomChange` reports `{ priceDomains: { [paneId]: [min, max] }, timeDefault }` as the view changes (at most once a frame during a drag).

The axes have no gutters: their labels are drawn over the plot, so the axis strips are bands along the plot's right edge and foot (wider on touch screens). With `axisZoom` on, a press there starts an axis drag, not a pan, a canvas click or a series click. While a drawing tool is armed the strips do nothing.

## Right-Side Buffer

By default the chart fits data edge-to-edge. To add empty space on the right (useful for seeing the latest candle clearly or leaving room for annotations), use `extraRightSlots`:

```tsx
<DWLFChart spec={spec} extraRightSlots={5} />
```

This adds 5 candle-widths of empty space to the right of the last data point. With `enablePanZoom` that is where the view opens, where reset returns, and how far a pan can go. With `axisZoom` on (its `futurePan`), a pan can drag the latest bar further left, as in TradingView, until bars fill only the left tenth of the view. The future is dated on the time axis, and hovering it shows its date with no values for series that have ended (a series with points out there, such as a projection, still shows them).

Alternatively, you can append placeholder candles to your data with the same timestamp spacing but no visible data — the chart will render the empty space naturally.

## Steering the View

To move the chart from your own code — a guided tour, a story that zooms to each chapter — pass `visibleRange`, a span of time in epoch milliseconds:

```tsx
<DWLFChart spec={spec} timeframe="weekly" visibleRange={{ startTime: chapterStart, endTime: chapterEnd }} />
```

Only the bars in the range (and one either side) are drawn, and the price axis fits them. `endTime` may run past the last bar, into the blank slots, to show something projected ahead. When the range changes, the chart eases from the span on screen to the new one over `visibleRangeTransitionMs` (700 ms by default; `0` jumps). A reader who prefers reduced motion always gets the jump. `onVisibleRangeSettled` fires when the chart arrives, so you can reveal what belongs to the new view only once it is there. While `visibleRange` is set, the reader cannot pan or zoom (the handle's zoom and pan methods do nothing) and `compressGaps` is ignored; clearing it returns the chart to its default view.

## Annotations

20+ built-in annotation types with creation helpers:

```tsx
import {
  DWLFChart,
  AnnotationLayer,
  createHLineAnnotation,
  createTrendLineAnnotation,
  createFibRetracementAnnotation,
} from '@dwlf/charting';

const annotations = [
  createHLineAnnotation({ price: 42000, label: 'Support', color: '#22c55e' }),
  createTrendLineAnnotation({ time1, price1, time2, price2, color: '#3b82f6' }),
  createFibRetracementAnnotation({ time1, price1, time2, price2 }),
];

<DWLFChart
  spec={spec}
  annotations={annotations}
  onAnnotationSelect={(id) => console.log('selected', id)}
  onAnnotationMove={(id, update) => console.log('moved', id, update)}
/>
```

**Available annotations:** Horizontal Line, Vertical Line, Text, Trend Line, Ray, Cross Line, Rectangle, Channel, Fibonacci Retracement, Fibonacci Extension, Measure, Pitchfork, Arrow, Time Range, Alert Line, Brush, Emoji, Order Block, Fair Value Gap, BOS Line.

## Drawing tools

The chart has a drawing mode: arm a tool and a press-drag-release on the price pane draws instead of panning (wheel zoom still works), mouse, trackpad, pen and finger alike. While a tool is armed no drag pans, on any pane; a drawing starts only on the price pane and, once started, follows the pointer held to that pane's height. Existing annotations let clicks through, and `onChartCanvasClick` / `onCanvasMouseUp` / series clicks do not fire, nor does the click that ends a drawing even when the host disarms the tool on commit. With no tool armed nothing changes.

```tsx
import { DWLFChart, DRAWING_TOOLS, annotationFromDraft } from '@dwlf/charting';

const [tool, setTool] = useState<string | null>(null);

<DWLFChart
  spec={spec}
  enablePanZoom
  annotations={annotations}
  activeTool={tool}
  onToolChange={setTool}
  onAnnotationCreate={(draft) => {
    const annotation = annotationFromDraft(draft, { symbol: 'BTC/USD', timeframe: 'daily' });
    if (annotation) setAnnotations((list) => [...list, annotation]);
  }}
/>
```

- **Placing:** a 1-point tool takes a click; a 2- or 3-point tool takes a click per point, or press-drag-release for the first two. A tool stays armed after each placement (set `activeTool` to null in `onAnnotationCreate` for one-shot tools). Escape drops a placement in progress; Escape with nothing in progress calls `onToolChange(null)`.
- **Snapping:** point tools land on the nearest candle's time (their time labels read as a bar's); a freehand stroke stays where it was drawn. `snapToCandles` forces either way.
- **Freehand (`brush`):** press, draw, release. Points are stored as time/price between candles, thinned to 2px while drawing, simplified to at most 300 points on release and drawn as a smooth curve. The preview is drawn outside React, so neither the chart nor the host re-renders during a stroke.
- **Stroke storage:** a stroke is still `BrushAnnotation.points` (`{ t, v }`), so saved strokes load unchanged. Its detail is set on release, in screen pixels at the zoom it was drawn at (no point strays more than ~1.25px there): zoom far in afterwards and a stroke drawn zoomed out shows its corners. From this release every brush, old ones included, is drawn as a Catmull–Rom curve through its points, and with `compressGaps` a point between two bars is drawn between them rather than on the nearer bar.
- **Where:** drawing happens on the pane with id `price` (where annotations draw). The chart ignores `activeTool` when it has no such pane, or when that pane is on a log scale (see the log price scale note).
- **Registry:** `DRAWING_TOOLS` lists the tools (id, label, group, icon path, point count, default shortcut) in menu order, `EXTRA_DRAWING_TOOLS` the ones a host opts into (positions, alert line, fib extension). `resolveDrawingTools({ add, hide, override })` makes a host's list and `groupDrawingTools(tools)` groups it for a menu. An `activeTool` id the registry does not know places one point.
- **Drafts:** `onAnnotationCreate` gets `{ tool, points: [{ time, price }] }`; `annotationFromDraft` turns the library's tools into annotations, or build your own from the points. `onDraftChange` reports a placement in progress for tool-specific previews.

### Tool palette and favourites toolbar

Two presentational components to drive `activeTool` with. Both are controlled: the host keeps the armed tool, the starred tools and the toolbar's position (in its own state, localStorage or account), and the library stores nothing. Pass them the chart's `darkMode` and `palette` so they match it.

```tsx
import { DWLFChart, DrawingToolPalette, FloatingDrawingToolbar, type ToolbarPosition } from '@dwlf/charting';

const [tool, setTool] = useState<string | null>(null);
const [favourites, setFavourites] = useState<string[]>(['trendline', 'hline']);
const [position, setPosition] = useState<ToolbarPosition>({ x: 0.5, y: 0 });

<aside>
  <DrawingToolPalette activeTool={tool} onToolChange={setTool} favourites={favourites} onFavouritesChange={setFavourites} />
</aside>
<div style={{ position: 'relative' }}>{/* the toolbar floats inside this element */}
  <DWLFChart spec={spec} activeTool={tool} onToolChange={setTool} /* … */ />
  <FloatingDrawingToolbar
    favourites={favourites}
    activeTool={tool}
    onToolChange={setTool}
    position={position}
    onPositionChange={setPosition}
    onDeleteSelected={deleteSelected}
    canDeleteSelected={selectedId !== null}
  />
</div>
```

- **`DrawingToolPalette`:** the tools by group, each row an icon, a name, its shortcut and a star (`onFavouritesChange` gets the new list; leave it out for no stars). Choosing the armed tool again calls `onToolChange(null)`. Groups fold; `openGroups` / `onOpenGroupsChange` control that, or leave them out and the palette keeps it. Keyboard: Up / Down, Home / End between headers and tools, Enter or Space to arm, Right to a tool's star and Left back, Right / Left on a header to open and close it. It binds no shortcut keys: the registry's `shortcut` is for the host to bind.
- **`FloatingDrawingToolbar`:** shown while at least one favourite is a known tool. A drag grip, the starred tools in `favourites` order, delete-selected (with `onDeleteSelected`; disabled until `canDeleteSelected`), anything you pass as `children` (a colour or width picker), and a chevron that folds it to the grip (`collapsed` / `onCollapsedChange`, or uncontrolled).
- **Position:** `{ x, y }`, each a fraction from 0 (flush left / top) to 1 (flush right / bottom) of the room inside the parent element, so a stored position stays on screen at any chart size. A drag moves the toolbar locally and calls `onPositionChange` once, on release; with the grip focused, the arrow keys move it (Shift for bigger steps) and report each move. `clampToolbarPosition` cleans a restored value; `DEFAULT_TOOLBAR_POSITION` is top centre.
- **Docking:** while the parent is narrower than `dockBelowWidth` (600px), the toolbar docks along its bottom edge, full width and without the grip. That covers the bottom ~38px of the chart (the time axis), so a phone layout may want that much padding below the chart. `dock="always"` / `"never"` force it.
- **Keyboard:** Tab reaches the first tool, and Left / Right, Home / End move between buttons. On the grip the arrows move the toolbar instead; Home / End or Tab move on.
- `toggleFavourite(favourites, id)` adds or removes a star, for a host's own star buttons.
- **Saving them:** favourites are registry tool ids, which are a stable contract (never renamed or reused). An id the toolbar's `tools` does not hold (default `ALL_DRAWING_TOOLS`, as the chart's) is skipped, not removed, so a saved list survives a tool a host hides. A position is only ever a pair of fractions: a restored one is clamped, so a stale value can't put the toolbar off screen.
- **Log panes:** the chart ignores `activeTool` on a log price pane; pass `disabled` to both so their tools can't be armed there (stars, delete and collapse still work).
- **Defaults:** `darkMode` defaults to true, as the chart's. Colours come from the chart's `palette` keys: `tooltipBackground` (floating toolbar), `background` (docked toolbar), `text`, and `grid` (borders); `accentColor` sets the armed highlight. `className` / `style` and the `dwlf-tool-palette*` / `dwlf-tool-toolbar*` classes are there for further styling.

## Hooks

```tsx
import {
  useCandlestickChart,   // D3 scales and layout for candlestick data
  useChartPanZoom,        // Pan and zoom state management
  useChartLayout,         // Chart dimension calculations
  useContainerSize,       // Responsive container sizing
  useChartAnimations,     // Entry animation orchestration
  useOverlayToggles,      // Overlay visibility management
} from '@dwlf/charting';
```

## Using with @dwlf/indicators

Fetch candles from your data source, compute indicators, render:

```tsx
import { EMA, Bollinger, DSS } from '@dwlf/indicators';
import { DWLFChart } from '@dwlf/charting';
import '@dwlf/charting/styles';

// Compute indicators (timestamps must match your candle timestamps)
const ema8 = EMA.computeEMA(candles, { length: 8 });
const bb = Bollinger.computeBollingerBands(candles, { length: 20 });

// Build chart spec — remember to convert timestamps to milliseconds
const spec = {
  panes: [{
    id: 'price',
    heightRatio: 1,
    yScale: { mode: 'auto' },
    series: [
      { key: 'candles', type: 'ohlc', data: candles.map(c => ({ ...c, t: c.t * 1000 })) },
      { key: 'ema8', type: 'line', data: ema8.ema.map(p => ({ t: p.t * 1000, v: p.v })), color: '#58a6ff' },
      { key: 'bb-upper', type: 'line', data: bb.upper.map(p => ({ t: p.t * 1000, v: p.v })), color: '#8b949e', style: { dashed: true } },
      { key: 'bb-lower', type: 'line', data: bb.lower.map(p => ({ t: p.t * 1000, v: p.v })), color: '#8b949e', style: { dashed: true } },
    ],
  }],
};
```

## Tutorial: Build Your First Dashboard

For a complete step-by-step guide to building a market intelligence dashboard with `@dwlf/charting`, `@dwlf/indicators`, and the DWLF API, see **[Build Your First DWLF Dashboard](docs/BUILD-YOUR-FIRST-DASHBOARD.md)**.

## Used By

This is the same charting engine that powers [DWLF](https://dwlf.co.uk) — a market intelligence platform for AI agents and traders.

It also draws the charts on [Block](https://block.dwlf.co.uk), daily Bitcoin on-chain readings from our own node. To chart Block's data yourself, start at [Build your own view](https://block.dwlf.co.uk/docs/build/). The package ships an `llms.txt` for coding agents.

## License

MIT
