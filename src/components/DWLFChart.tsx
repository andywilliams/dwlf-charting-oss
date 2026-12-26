import './DWLFChart.css';
import { resolveSurfaceColors, type ChartPaletteConfig } from '../charting/surface';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as d3 from 'd3';
import MarkerOverlay from './overlays/MarkerOverlay.jsx';
import PositionOverlay from './overlays/PositionOverlay.jsx';
import useChartPanZoomVirtual from '../hooks/useChartPanZoomVirtual.js';
import useContainerSize from '../hooks/useContainerSize';
import useTweenedRange from '../hooks/useTweenedRange';
import type {
  Annotation,
  ChartSpec,
  LinePoint,
  OhlcPoint,
  PaneComputedScale,
  PaneGuide,
  PaneSpec,
  SeriesSpec,
  SeriesStyle,
} from '../charting/types';
import type { ChartAnimationState } from '../hooks/useChartAnimations';
import AnnotationLayer from './overlays/AnnotationLayer';
import { estimateBarDurationMs } from '../utils/barDuration';
import { formatOnScale, formatPriceLabel, tickDecimals } from '../utils/priceText';
import { viewportForRange, type RangeInterpolation, type VisibleRange } from '../utils/visibleRange';
import { nextPanWindow, type ViewportWindow } from '../utils/viewportCarry';

// Layout timing in the browser; on the server, where layout effects never run, a plain effect, so
// React 16-18 server renders do not warn.
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import {
  buildPaneScales,
  collectSpecTimes,
  findClosestTime,
  resolveFractionalIndex,
  resolvePaneDomain,
} from '../charting/scales';
import { resolveAxisZoom, useAxisZoom, type AxisZoomOptions, type AxisZoomState, type ManualDomains } from '../hooks/useAxisZoom';
import { isDefaultTimeWindow, panDomain } from '../utils/axisZoom';
import { ALL_DRAWING_TOOLS, type DrawingTool } from '../drawing/registry';
import type { DrawingConverter, DrawingDraft } from '../drawing/DrawingController';
import { chartDrawingConverter, drawingSnaps, type ChartConverterInput } from '../drawing/chartConverter';
import { useDrawingMode } from '../drawing/useDrawingMode';

const DEFAULT_HEIGHT = 400;
const PANE_SPACING = 16;
const defaultTimeFormatter = d3.utcFormat('%Y-%m-%d %H:%M');

interface PaneRect {
  pane: PaneSpec;
  y: number;
  height: number;
}

type HoverSeries = {
  key: string;
  color?: string;
  value: number | null;
  display: string;
  raw: any;
};

type HoverPane = {
  y: number | null;
  series: HoverSeries[];
  lineVisible: boolean;
};

type HoverState = {
  time: number;
  x: number;
  perPane: Record<string, HoverPane>;
};

type MarkerDatum = {
  t: number;
  v: number;
  label?: string;
  shape?: 'arrow-up' | 'arrow-down' | 'circle' | 'none';
  color?: string;
  size?: number;
  offsetY?: number;
  fontSize?: number;
  textColor?: string;
  textOffsetY?: number;
  variant?: 'filled' | 'outline';
  strokeWidth?: number;
  haloSize?: number;
  haloOpacity?: number;
  tooltip?: string;
  text?: string;
};

type PositionDatumMessage = {
  t: number;
  v: number;
  text: string;
};

type PositionDatum = {
  start: number;
  end?: number;
  entry: number;
  stop: number;
  target: number;
  /**
   * Draw the box over the pane's whole height, whatever the price axis resolves to, in `rewardColor`.
   * `entry`/`stop`/`target` are then optional and the box does not widen the price axis: a time band
   * (a window, a regime span) that must reach every price drawn, not stop at a guessed extent. Falls back
   * to the series' `style.fullHeight`, as the colours do.
   */
  fullHeight?: boolean;
  messages?: PositionDatumMessage[];
  riskColor?: string;
  rewardColor?: string;
  bubbleColor?: string;
  textColor?: string;
  fontSize?: number;
  pointer?: boolean;
  padding?: number;
};

// A box spans the pane's full height when it says so, else when its series' style does (as the colours fall back).
const isFullHeight = (point: PositionDatum, style?: SeriesStyle): boolean => (point.fullHeight ?? style?.fullHeight) === true;

// A box is drawn when it has a start and, unless it spans the pane's full height, all three prices.
const isDrawablePosition = (point: PositionDatum | null | undefined, style?: SeriesStyle): point is PositionDatum => (
  !!point && Number.isFinite(point.start) && (isFullHeight(point, style)
    || (Number.isFinite(point.entry) && Number.isFinite(point.stop) && Number.isFinite(point.target)))
);

// Internal D3 scale type - distinct from the simpler XScale interface in charting/types.ts
// which is used for annotation component props
type D3XScale = d3.ScaleTime<number, number> | d3.ScaleLinear<number, number>;

const isLinePointArray = (data: any[]): data is LinePoint[] => {
  if (!Array.isArray(data)) return false;
  if (data.length === 0) return true;
  const sample = data[0];
  return sample && typeof sample.t === 'number' && typeof sample.v === 'number';
};

const isOhlcArray = (data: any[]): data is OhlcPoint[] => {
  if (!Array.isArray(data)) return false;
  if (data.length === 0) return true;
  const sample = data[0];
  return (
    sample
    && typeof sample.t === 'number'
    && typeof sample.o === 'number'
    && typeof sample.h === 'number'
    && typeof sample.l === 'number'
    && typeof sample.c === 'number'
  );
};

const formatNumber = (value: number | null | undefined) => {
  if (!Number.isFinite(value ?? NaN)) return '—';
  const abs = Math.abs(value as number);
  if (abs >= 1000) return (value as number).toFixed(0);
  if (abs >= 100) return (value as number).toFixed(1);
  return (value as number).toFixed(2);
};

/**
 * Log-pane price text (axis ticks and the crosshair label): as formatNumber, except under 1, where 2 decimals
 * print "0.00" across whole decades (and repeat neighbouring ticks of a narrow span). 4 significant figures keep
 * them distinct, even the linear ticks a log pane under one decade uses.
 */
const formatLogPrice = (value: number): string => {
  const abs = Math.abs(value);
  if (abs > 0 && abs < 1) return Number(value.toPrecision(4)).toString();
  return formatNumber(value);
};

/** A value under the pointer: as formatNumber, except under 1, where 2 decimals lose it. */
const formatValue = (value: number | null | undefined): string => (
  Number.isFinite(value ?? NaN) && Math.abs(value as number) < 1 ? formatPriceLabel(value as number) : formatNumber(value)
);

const largestOn = (domain: readonly number[]): number => Math.max(...domain.map(Math.abs));

/** Whether a pane's whole scale is under 1, so that 2 decimals may print the same text for every tick. */
const isSmallScale = (domain: readonly number[]): boolean => largestOn(domain) < 1;

/** The texts of a pane's axis ticks. */
const tickTexts = (ticks: number[], scale: Pick<PaneComputedScale, 'type' | 'domain'>): string[] => {
  if (scale.type === 'log') return ticks.map(formatLogPrice);
  if (!isSmallScale(scale.domain)) return ticks.map(formatNumber);
  const decimals = tickDecimals(ticks);
  return ticks.map(tick => tick.toFixed(decimals));
};

/** The crosshair's price text. */
export const crosshairText = (price: number, scale: Pick<PaneComputedScale, 'type' | 'domain'>): string => {
  if (scale.type === 'log') return formatLogPrice(price);
  return isSmallScale(scale.domain) ? formatOnScale(price, largestOn(scale.domain)) : formatNumber(price);
};

/** The price axis's room at the right edge: wider only on a scale under 1 whose texts would not fit. */
const Y_AXIS_ROOM = 40;
/** At the axis's 11px, in the widest font a host is likely to use: a monospace, with a pixel or two to spare at the edge. */
const TICK_CHARACTER_WIDTH = 7.5;
const yAxisRoom = (texts: string[], domain: readonly number[]): number => (
  isSmallScale(domain) ? Math.max(Y_AXIS_ROOM, ...texts.map(text => text.length * TICK_CHARACTER_WIDTH)) : Y_AXIS_ROOM
);

const formatTime = (value: number, formatter?: (t: number) => string) => (
  formatter ? formatter(value) : defaultTimeFormatter(new Date(value))
);

const cloneSeries = (series: SeriesSpec): SeriesSpec => ({
  ...series,
  data: Array.isArray(series.data) ? [...series.data] : [],
  style: series.style ? { ...series.style } : undefined,
});

const clonePane = (pane: PaneSpec): PaneSpec => ({
  ...pane,
  series: pane.series.map(cloneSeries),
  guides: pane.guides ? pane.guides.map(guide => ({ ...guide })) : undefined,
});

const cloneSpec = (spec?: ChartSpec): ChartSpec => ({
  panes: spec ? spec.panes.map(clonePane) : [],
  timeFormatter: spec?.timeFormatter,
  onCrosshairMove: spec?.onCrosshairMove,
  onSeriesPointClick: spec?.onSeriesPointClick,
  includeOverlaysInAutoScale: spec?.includeOverlaysInAutoScale,
});

const computePaneRects = (spec: ChartSpec, totalHeight: number): { rects: PaneRect[]; heights: Record<string, number> } => {
  if (!spec.panes.length || totalHeight <= 0) {
    return { rects: [], heights: {} };
  }

  const ratios = spec.panes.map(pane => (pane.heightRatio > 0 ? pane.heightRatio : 1));
  const totalRatio = ratios.reduce((acc, ratio) => acc + ratio, 0);
  const gap = Math.max(0, spec.panes.length - 1) * PANE_SPACING;
  const available = Math.max(0, totalHeight - gap);

  const rects: PaneRect[] = [];
  const heights: Record<string, number> = {};
  let y = 0;

  spec.panes.forEach((pane, index) => {
    const ratio = ratios[index];
    const height = available * (ratio / totalRatio);
    rects.push({ pane, y, height });
    heights[pane.id] = height;
    y += height + PANE_SPACING;
  });

  return { rects, heights };
};

const findNearestLinePoint = (data: LinePoint[], time: number): LinePoint | null => {
  if (!data.length) return null;
  let low = 0;
  let high = data.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const current = data[mid];
    if (current.t === time) return current;
    if (current.t < time) low = mid + 1;
    else high = mid - 1;
  }
  const before = data[Math.max(0, high)];
  const after = data[Math.min(data.length - 1, low)];
  return Math.abs(before.t - time) <= Math.abs(after.t - time) ? before : after;
};

const findNearestOhlcPoint = (data: OhlcPoint[], time: number): OhlcPoint | null => {
  if (!data.length) return null;
  let low = 0;
  let high = data.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const current = data[mid];
    if (current.t === time) return current;
    if (current.t < time) low = mid + 1;
    else high = mid - 1;
  }
  const before = data[Math.max(0, high)];
  const after = data[Math.min(data.length - 1, low)];
  return Math.abs(before.t - time) <= Math.abs(after.t - time) ? before : after;
};

const computeCandleWidth = (data: OhlcPoint[], xScale: D3XScale, chartWidth: number): number => {
  if (!data.length) return Math.max(1, chartWidth * 0.01);
  if (data.length === 1) return Math.max(4, Math.min(24, chartWidth * 0.6));
  let minDiff = Infinity;
  for (let i = 1; i < data.length; i += 1) {
    const prev = xScale(data[i - 1].t);
    const next = xScale(data[i].t);
    const diff = Math.abs(next - prev);
    if (diff > 0 && diff < minDiff) {
      minDiff = diff;
    }
  }
  if (!Number.isFinite(minDiff) || minDiff === Infinity) {
    minDiff = chartWidth / data.length;
  }
  return Math.max(1, Math.min(24, minDiff * 0.7));
};

const computePointBandwidth = (
  points: Array<{ t: number }>,
  xScale: D3XScale,
): number => {
  if (!Array.isArray(points) || points.length === 0) {
    return 6;
  }
  if (points.length === 1) {
    return Math.max(4, Math.min(16, 12));
  }
  const sorted = [...points].sort((a, b) => a.t - b.t);
  let minSpacing = Infinity;
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = xScale(sorted[i - 1].t);
    const next = xScale(sorted[i].t);
    const diff = Math.abs(next - prev);
    if (diff > 0 && diff < minSpacing) {
      minSpacing = diff;
    }
  }
  if (!Number.isFinite(minSpacing) || minSpacing === Infinity) {
    return 6;
  }
  return Math.max(4, Math.min(18, minSpacing * 0.5));
};

type PixelPoint = { x: number; y: number };

/**
 * An area filled to a baseline (`style.baseline`): the part above it in `aboveFill`, below it in `belowFill`.
 * Each crossing gets a point at the baseline, interpolated in pixels along the segment the line draws, so the two
 * fills meet there with no gap or overlap on any scale.
 */
const renderBaselineArea = (
  data: LinePoint[],
  baseY: number,
  scale: PaneComputedScale,
  xScale: D3XScale,
  aboveFill: string,
  belowFill: string,
  opacity: number,
) => {
  const points: PixelPoint[] = data.map(point => ({
    x: xScale(point.t),
    y: Number.isFinite(point.v) ? scale.scale(point.v) : Number.NaN,
  }));
  // The baseline is not always inside the pane's domain (a fixed domain, or an overlay that doesn't take part in
  // auto-scaling beside candles), and panes are not clipped, so the fill is clamped to the pane: a baseline off it
  // fills to the pane's edge. Clamping a vertex is only a clip if the segment's own crossings of the pane's edges
  // are vertices too, so each segment gets a point wherever it crosses the baseline, the pane top or the pane
  // bottom, in order along it.
  const [d0, d1] = [scale.scale(scale.domain[0]), scale.scale(scale.domain[1])];
  const top = Math.min(d0, d1);
  const bottom = Math.max(d0, d1);
  const clampY = (y: number) => Math.max(top, Math.min(bottom, y));
  const withCrossings: PixelPoint[] = [];
  points.forEach((point, i) => {
    const prev = points[i - 1];
    if (prev && Number.isFinite(prev.y) && Number.isFinite(point.y)) {
      [baseY, top, bottom]
        .filter(level => (prev.y - level) * (point.y - level) < 0)
        .map(level => (level - prev.y) / (point.y - prev.y))
        .sort((a, b) => a - b)
        .forEach(f => withCrossings.push({ x: prev.x + f * (point.x - prev.x), y: prev.y + f * (point.y - prev.y) }));
    }
    withCrossings.push(point);
  });
  // SVG y grows downwards: above the baseline is a smaller y.
  const fill = (side: 'above' | 'below') => {
    const onSide = withCrossings.some(p => (side === 'above' ? p.y < baseY : p.y > baseY));
    if (!onSide) return null;
    return d3.area<PixelPoint>()
      .defined(p => Number.isFinite(p.y) && Number.isFinite(p.x))
      .x(p => p.x)
      .y0(clampY(baseY))
      .y1(p => clampY(side === 'above' ? Math.min(p.y, baseY) : Math.max(p.y, baseY)))(withCrossings);
  };
  const above = fill('above');
  const below = fill('below');
  if (!above && !below) return null;
  return (
    <g className="area-baseline">
      {above && <path d={above} fill={aboveFill} opacity={opacity} stroke="none" />}
      {below && <path d={below} fill={belowFill} opacity={opacity} stroke="none" />}
    </g>
  );
};

const renderLineLikeSeries = (
  series: SeriesSpec,
  data: LinePoint[],
  scale: PaneComputedScale,
  xScale: D3XScale,
  animationState?: ChartAnimationState,
) => {
  const style = series.style ?? {};
  const strokeWidth = style.lineWidth ?? 1.5;
  const stroke = style.color ?? series.color ?? '#6b7280';
  const baseOpacity = style.opacity ?? 1;
  const dash = style.dashed ? '4 4' : undefined;

  // Apply animation layer opacity if available
  // During animation, default to hidden (0) until the indicators phase reveals each layer
  const isAnimating = animationState && animationState.phase !== 'complete';
  const layerOpacity = animationState?.layerOpacities?.[series.key] ?? (isAnimating ? 0 : 1);
  const opacity = baseOpacity * layerOpacity;

  if (series.type === 'hist') {
    let minSpacing = Infinity;
    for (let i = 1; i < data.length; i += 1) {
      const prev = xScale(data[i - 1].t);
      const next = xScale(data[i].t);
      const diff = Math.abs(next - prev);
      if (diff > 0 && diff < minSpacing) {
        minSpacing = diff;
      }
    }
    if (!Number.isFinite(minSpacing) || minSpacing === Infinity) {
      minSpacing = 8;
    }
    const half = Math.max(2, Math.min(12, minSpacing * 0.4));
    let path = '';
    data.forEach(point => {
      const x = xScale(point.t);
      const base = scale.scale(0);
      const y = scale.scale(point.v);
      const top = Math.min(y, base);
      const bottom = Math.max(y, base);
      path += `M${x - half},${top}H${x + half}V${bottom}H${x - half}Z`;
    });
    return <path d={path} fill={stroke} opacity={opacity * 0.85} stroke="none" />;
  }

  if (series.type === 'area') {
    const fullHeight = series.style?.fullHeight === true;
    const baseline = style.baseline;
    const baselinePlaced = !fullHeight && typeof baseline === 'number' && Number.isFinite(baseline)
      && !(scale.type === 'log' && baseline <= 0);
    if (baselinePlaced) {
      return renderBaselineArea(data, scale.scale(baseline), scale, xScale, stroke, style.belowColor ?? stroke, Math.min(0.4, opacity));
    }
    const area = d3.area<LinePoint>()
      .defined(point => Number.isFinite(point.v))
      .x(point => xScale(point.t))
      .y0(() => scale.scale(scale.domain[0]))
      .y1(point => (fullHeight ? scale.scale(scale.domain[1]) : scale.scale(point.v)));
    const path = area(data);
    if (!path) return null;
    return <path d={path} fill={stroke} opacity={Math.min(0.4, opacity)} stroke="none" />;
  }

  // Guard against pathological coordinates (e.g. a raw timestamp ~1.7e12
  // leaking through an index-based xScale) that the SVG renderer would
  // silently drop. The limit must be well below browser-native breakage
  // (~17M in Firefox, ~33M in Chrome) but high enough that legitimately
  // extrapolated cross-timeframe trendline endpoints — which routinely
  // reach ±25k–300k px on the hourly chart — pass through unclamped.
  // Clamping x and y independently would otherwise distort the rendered
  // slope. ±1e6 catches raw timestamps while leaving real extrapolation
  // alone.
  const COORD_LIMIT = 1_000_000;
  const clamp = (v: number) => Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, v));

  const line = d3.line<LinePoint>()
    .defined(point => Number.isFinite(point.v))
    .x(point => clamp(xScale(point.t)))
    .y(point => clamp(scale.scale(point.v)));

  const path = line(data);
  if (!path) return null;
  return <path d={path} stroke={stroke} strokeWidth={strokeWidth} fill="none" opacity={opacity} strokeDasharray={dash} />;
};

const renderMarkerSeries = (
  series: SeriesSpec,
  rawData: MarkerDatum[],
  scale: PaneComputedScale,
  xScale: D3XScale,
  animationState?: ChartAnimationState,
) => {
  if (!Array.isArray(rawData) || rawData.length === 0) {
    return null;
  }

  // Hide markers during early animation phases — only show from 'events' phase onward
  const phase = animationState?.phase;
  if (phase && phase !== 'events' && phase !== 'annotations' && phase !== 'complete') {
    return null;
  }

  const bandwidth = computePointBandwidth(rawData, xScale);
  const defaultShape = series.style?.markerShape ?? 'circle';
  const defaultSize = series.style?.markerSize ?? 6;
  const defaultColor = series.style?.color ?? series.color ?? '#fbbf24';
  const defaultOffsetY = series.style?.markerOffsetY ?? 0;
  const defaultFontSize = series.style?.markerFontSize ?? 10;
  const defaultTextColor = series.style?.markerTextColor ?? defaultColor;
  const defaultTextOffsetY = series.style?.markerTextOffsetY ?? 0;
  const defaultVariant = series.style?.markerVariant ?? 'filled';
  const defaultStrokeWidth = series.style?.markerStrokeWidth ?? 1.5;
  const defaultHaloSize = series.style?.markerHaloSize ?? 0;
  const defaultHaloOpacity = series.style?.markerHaloOpacity ?? 0.25;

  type MarkerGroupKey = {
    shape: 'arrow-up' | 'arrow-down' | 'circle';
    size: number;
    color: string;
    offsetY: number;
    fontSize: number;
    textColor: string;
    textOffsetY: number;
    variant: 'filled' | 'outline';
    strokeWidth: number;
    haloSize: number;
    haloOpacity: number;
  };

  const groupMap = new Map<string, { key: MarkerGroupKey; points: MarkerDatum[] }>();
  const animationOrderMap = new Map<MarkerDatum, number>();
  let animationOrder = 0;

  rawData.forEach(point => {
    if (!Number.isFinite(point?.t) || !Number.isFinite(point?.v)) {
      return;
    }
    animationOrderMap.set(point, animationOrder);
    animationOrder += 1;
    const shape = point.shape ?? defaultShape;
    const size = point.size ?? defaultSize;
    const color = point.color ?? defaultColor;
    const offsetY = point.offsetY ?? defaultOffsetY;
    const fontSize = point.fontSize ?? defaultFontSize;
    const textColor = point.textColor ?? defaultTextColor;
    const textOffsetY = point.textOffsetY ?? defaultTextOffsetY;
    const variant = point.variant ?? defaultVariant;
    const strokeWidth = point.strokeWidth ?? defaultStrokeWidth;
    const haloSize = point.haloSize ?? defaultHaloSize;
    const haloOpacity = point.haloOpacity ?? defaultHaloOpacity;
    const keyObj: MarkerGroupKey = {
      shape,
      size,
      color,
      offsetY,
      fontSize,
      textColor,
      textOffsetY,
      variant,
      strokeWidth,
      haloSize,
      haloOpacity,
    };
    const key = JSON.stringify(keyObj);
    if (!groupMap.has(key)) {
      groupMap.set(key, { key: keyObj, points: [] });
    }
    groupMap.get(key)!.points.push(point);
  });

  if (!groupMap.size) {
    return null;
  }

  const yScale = (value: number) => scale.scale(value);
  let markerIndexOffset = 0;

  return (
    <g className="dwlf-marker-series">
      {Array.from(groupMap.values()).map(({ key, points }, index) => {
        const staggerStartIndex = markerIndexOffset;
        markerIndexOffset += points.length;
        return (
          <MarkerOverlay
          // Using index is acceptable because order is stable for the grouped map
          // eslint-disable-next-line react/no-array-index-key
          key={`${series.key}-marker-${index}`}
          points={points.map(point => ({
            date: point.t,
            actualTime: point.__rawTime ?? point.t,
            price: point.v,
            text: point.label,
            tooltip: point.tooltip || point.text,
            animationOrder: animationOrderMap.get(point),
          }))}
          xScale={xScale}
          yScale={yScale}
          xBandwidth={bandwidth}
          shape={key.shape}
          size={key.size}
          color={key.color}
          offsetY={key.offsetY}
          fontSize={key.fontSize}
          textColor={key.textColor}
          textOffsetY={key.textOffsetY}
          variant={key.variant}
          strokeWidth={key.strokeWidth}
          haloSize={key.haloSize}
          haloOpacity={key.haloOpacity}
          animationPhase={animationState?.phase}
          staggerDelay={100}
          staggerStartIndex={staggerStartIndex}
        />
        );
      })}
    </g>
  );
};

const renderPositionSeries = (
  series: SeriesSpec,
  rawData: PositionDatum[],
  scale: PaneComputedScale,
  xScale: D3XScale,
  chartWidth: number,
) => {
  if (!Array.isArray(rawData) || rawData.length === 0) {
    return null;
  }

  const height = Math.abs(scale.scale(scale.domain[0]) - scale.scale(scale.domain[1]));
  if (!Number.isFinite(height) || height === 0) {
    return null;
  }

  const timePoints = rawData.flatMap(point => {
    const values: Array<{ t: number }> = [];
    if (Number.isFinite(point.start)) {
      values.push({ t: point.start });
    }
    if (Number.isFinite(point.end ?? NaN)) {
      values.push({ t: point.end as number });
    }
    return values;
  });

  const bandwidth = computePointBandwidth(timePoints, xScale);
  const defaultRiskColor = series.style?.riskColor ?? 'rgba(255, 107, 107, 0.25)';
  const defaultRewardColor = series.style?.rewardColor ?? 'rgba(76, 175, 80, 0.25)';
  const defaultBubbleColor = series.style?.bubbleColor ?? 'rgba(0,0,0,0.85)';
  const defaultTextColor = series.style?.textColor ?? 'white';
  const defaultFontSize = series.style?.fontSize ?? 11;
  const defaultPointer = series.style?.pointer ?? true;
  const defaultPadding = series.style?.padding ?? 6;

  const yScale = (value: number) => scale.scale(value);
  const paneTop = Math.min(scale.scale(scale.domain[0]), scale.scale(scale.domain[1]));

  return (
    <g className="dwlf-position-series">
      {rawData.map((trade, index) => {
        if (!isDrawablePosition(trade, series.style)) {
          return null;
        }

        const messages = Array.isArray(trade.messages)
          ? trade.messages
              .filter(message => Number.isFinite(message?.t) && Number.isFinite(message?.v) && message?.text)
              .map(message => ({
                date: message.t,
                actualTime: message.__rawTime ?? message.t,
                price: message.v,
                text: message.text,
              }))
          : undefined;

        return (
          <PositionOverlay
            // eslint-disable-next-line react/no-array-index-key
            key={`${series.key}-position-${index}`}
            startDate={trade.start}
            endDate={Number.isFinite(trade.end ?? NaN) ? (trade.end as number) : undefined}
            entryPrice={trade.entry}
            stopPrice={trade.stop}
            takePrice={trade.target}
            fullHeight={isFullHeight(trade, series.style) ? { top: paneTop, height } : undefined}
            xScale={xScale}
            yScale={yScale}
            xBandwidth={bandwidth}
            chartWidth={chartWidth}
            chartHeight={height}
            riskColor={trade.riskColor ?? defaultRiskColor}
            rewardColor={trade.rewardColor ?? defaultRewardColor}
            messages={messages}
            bubbleColor={trade.bubbleColor ?? defaultBubbleColor}
            textColor={trade.textColor ?? defaultTextColor}
            fontSize={trade.fontSize ?? defaultFontSize}
            pointer={trade.pointer ?? defaultPointer}
            padding={trade.padding ?? defaultPadding}
          />
        );
      })}
    </g>
  );
};

const renderOhlcSeries = (
  series: SeriesSpec,
  data: OhlcPoint[],
  scale: PaneComputedScale,
  xScale: D3XScale,
  chartWidth: number,
  darkMode: boolean,
  animationState?: ChartAnimationState,
) => {
  const candleWidth = computeCandleWidth(data, xScale, chartWidth);
  const halfWidth = candleWidth / 2;
  const baseColor = series.style?.color ?? series.color ?? (darkMode ? '#22c55e' : '#16a34a');
  const parsed = d3.color(baseColor);
  const bearFallback = darkMode ? '#ef4444' : '#b91c1c';
  const bearColor = series.style?.downColor || (parsed ? parsed.darker(1.2).formatHex() : bearFallback);
  const bullColor = baseColor;

  // Filter candles based on animation state
  let visibleData = data;
  if (animationState?.phase === 'background' || animationState?.phase === 'idle') {
    visibleData = []; // Hide all candles before animation starts
  } else if (animationState?.phase === 'candles') {
    visibleData = data.slice(0, animationState.candleRevealIndex + 1);
  }

  // Helper function to calculate opacity for leading edge fade
  const getCandleOpacity = (index: number): number => {
    if (!animationState || animationState.phase !== 'candles') {
      return 0.9; // Default opacity when not animating
    }
    
    const revealIndex = animationState.candleRevealIndex;
    const fadeZone = 10; // Number of candles in fade zone
    
    if (index <= revealIndex - fadeZone) {
      return 0.9; // Fully visible
    }
    if (index > revealIndex) {
      return 0; // Hidden
    }
    
    // Gradient fade for leading edge
    const fadeProgress = (revealIndex - index) / fadeZone;
    return Math.max(0, Math.min(0.9, fadeProgress * 0.9));
  };

  let wickPath = '';
  let bullPath = '';
  let bearPath = '';
  const candleElements: JSX.Element[] = [];

  // Render candles with individual opacity for smooth animation
  visibleData.forEach((point, index) => {
    const x = xScale(point.t);
    const high = scale.scale(point.h);
    const low = scale.scale(point.l);
    const open = scale.scale(point.o);
    const close = scale.scale(point.c);
    const opacity = getCandleOpacity(index);

    // Skip invisible candles
    if (opacity === 0) return;

    // Build individual paths for this candle
    const wickSegment = `M${x},${high}L${x},${low}`;
    const top = Math.min(open, close);
    const bottom = Math.max(open, close);
    const left = x - halfWidth;
    const right = x + halfWidth;
    const bodyHeight = Math.max(1, bottom - top);
    const rectPath = `M${left},${top}H${right}V${top + bodyHeight}H${left}Z`;

    const isBull = point.c >= point.o;
    
    // For gradient fade effect, render candles individually during animation
    if (animationState?.phase === 'candles' && opacity < 0.9) {
      candleElements.push(
        <g key={`candle-${index}`} className="dwlf-candle-individual">
          <path 
            d={wickSegment} 
            strokeWidth={1} 
            stroke={darkMode ? 'rgba(148, 163, 184, 0.6)' : 'rgba(100, 116, 139, 0.8)'} 
            fill="none" 
            opacity={opacity}
          />
          <path 
            d={rectPath} 
            fill={isBull ? bullColor : bearColor} 
            stroke="none" 
            opacity={opacity}
          />
        </g>
      );
    } else {
      // Add to combined paths for fully visible candles
      wickPath += wickSegment;
      if (isBull) {
        bullPath += rectPath;
      } else {
        bearPath += rectPath;
      }
    }
  });

  return (
    <g className="dwlf-candles">
      {/* Combined paths for fully visible candles */}
      {wickPath && (
        <path 
          d={wickPath} 
          strokeWidth={1} 
          stroke={darkMode ? 'rgba(148, 163, 184, 0.6)' : 'rgba(100, 116, 139, 0.8)'} 
          fill="none" 
        />
      )}
      {bullPath && (
        <path 
          d={bullPath} 
          fill={bullColor} 
          stroke="none" 
          opacity={0.9} 
        />
      )}
      {bearPath && (
        <path 
          d={bearPath} 
          fill={bearColor} 
          stroke="none" 
          opacity={0.9} 
        />
      )}
      
      {/* Individual candles for fade effect */}
      {candleElements}
    </g>
  );
};

const filterSeriesDataForRange = (
  series: SeriesSpec,
  startTime: number,
  endTime: number,
  slotMs: number,
) => {
  const buffer = slotMs;
  const windowStart = startTime - buffer;
  const windowEnd = endTime + buffer;

  const inWindow = (value: number | undefined | null) => {
    if (!Number.isFinite(value ?? NaN)) {
      return false;
    }
    const numeric = value as number;
    return numeric >= windowStart && numeric <= windowEnd;
  };

  if (!Array.isArray(series.data)) {
    return [];
  }

  if (series.type === 'ohlc') {
    return series.data.filter((point: any) => inWindow(point?.t));
  }

  if (series.type === 'line' || !series.type) {
    // For 2-point line series (trendlines), keep both endpoints whenever
    // the segment crosses the window — even if both endpoints sit outside
    // it. SVG clips the visible portion. Multi-point line series
    // (indicators like MACD, oscillators) still get filtered by point so
    // their off-window values don't distort the pane's y-domain.
    if (series.data.length === 2) {
      const first = series.data[0] as { t?: number | null };
      const second = series.data[1] as { t?: number | null };
      const hasFiniteTimes =
        Number.isFinite(first?.t ?? NaN) && Number.isFinite(second?.t ?? NaN);
      if (hasFiniteTimes) {
        const firstTime = Number(first?.t);
        const secondTime = Number(second?.t);
        const segmentStart = Math.min(firstTime, secondTime);
        const segmentEnd = Math.max(firstTime, secondTime);
        const segmentInWindow = segmentEnd >= windowStart && segmentStart <= windowEnd;
        if (inWindow(firstTime) || inWindow(secondTime) || segmentInWindow) {
          return series.data;
        }
      }
    }
    return series.data.filter((point: any) => inWindow(point?.t));
  }

  if (series.type === 'area' && series.style?.fullHeight === true) {
    // A time band: keep each point whose segment to a neighbour reaches the window, so a band whose edges are
    // both off-screen (zoomed into it) or only one is on screen still has the points that span the view.
    const data = series.data as LinePoint[];
    const reaches = (a?: LinePoint, b?: LinePoint) => !!a && !!b && Number.isFinite(a.t) && Number.isFinite(b.t)
      && Math.max(a.t, b.t) >= windowStart && Math.min(a.t, b.t) <= windowEnd;
    return data.filter((point, i) => inWindow(point?.t) || reaches(data[i - 1], point) || reaches(point, data[i + 1]));
  }

  if (series.type === 'hist' || series.type === 'area') {
    return series.data.filter((point: any) => inWindow(point?.t));
  }

  if (series.type === 'marker') {
    return series.data.filter((point: any) => inWindow(point?.t));
  }

  if (series.type === 'position') {
    return series.data.filter((point: any) => {
      const start = Number.isFinite(point?.start) ? Number(point.start) : Number(point?.t) || 0;
      const rawEnd = Number.isFinite(point?.end) ? Number(point.end) : undefined;
      const end = rawEnd ?? start;
      return end >= windowStart && start <= windowEnd;
    });
  }

  return series.data;
};

type CompressedTimeData = { rawToIndex: Map<number, number>; indexToRaw: number[] };

/**
 * One position datum's times onto the compressed index scale: its edges and its message times. A time off the
 * bars (a band that started before the view, or runs past the last bar, or a message between bars) maps to a
 * fractional index as line and area points do, else to just off-screen: a raw timestamp on the index scale would
 * draw the box ~1e12px wide, or not at all, and point a bubble at x ~1e13.
 */
const remapPositionDatum = (point: any, compressedTimeData: CompressedTimeData) => {
  if (!point) {
    return point;
  }
  const next: any = { ...point };

  const toIndex = (original: number): number | undefined => {
    const times = compressedTimeData.indexToRaw;
    const exact = compressedTimeData.rawToIndex.get(original);
    if (exact !== undefined) return exact;
    const fractional = resolveFractionalIndex(times, original);
    if (fractional !== undefined) return fractional;
    if (!times.length) return undefined;
    return original <= times[0] ? -1 : times.length;
  };

  const originalStart = point.__rawStart ?? point.start;
  if (Number.isFinite(originalStart)) {
    const idxStart = toIndex(originalStart as number);
    if (idxStart !== undefined) {
      next.__rawStart = originalStart;
      next.start = idxStart;
    }
  }

  if (Number.isFinite(point.end ?? NaN)) {
    const originalEnd = point.__rawEnd ?? point.end;
    if (Number.isFinite(originalEnd)) {
      const idxEnd = toIndex(originalEnd as number);
      if (idxEnd !== undefined) {
        next.__rawEnd = originalEnd;
        next.end = idxEnd;
      }
    }
  }

  if (Array.isArray(point.messages)) {
    next.messages = point.messages.map((message: any) => {
      if (!Number.isFinite(message?.t ?? NaN)) {
        return message;
      }
      const original = message.__rawTime ?? message.t;
      const idxMessage = toIndex(original);
      if (idxMessage === undefined) {
        return message;
      }
      if (message.t === idxMessage && message.__rawTime) {
        return message;
      }
      return { ...message, __rawTime: original, t: idxMessage };
    });
  }

  return next;
};

const renderSeries = (
  series: SeriesSpec,
  scale: PaneComputedScale,
  xScale: D3XScale,
  chartWidth: number,
  darkMode: boolean,
  animationState?: ChartAnimationState,
) => {
  if (!Array.isArray(series.data) || series.data.length === 0) {
    return null;
  }

  // Hide all data layers during loading phase - show chart background only
  if (animationState?.phase === 'loading') {
    return null;
  }

  if (series.type === 'ohlc' && isOhlcArray(series.data)) {
    return renderOhlcSeries(series, series.data, scale, xScale, chartWidth, darkMode, animationState);
  }
  if (series.type === 'marker') {
    return renderMarkerSeries(series, series.data as MarkerDatum[], scale, xScale, animationState);
  }
  if (series.type === 'position') {
    return renderPositionSeries(series, series.data as PositionDatum[], scale, xScale, chartWidth);
  }
  if (isLinePointArray(series.data)) {
    return renderLineLikeSeries(series, series.data, scale, xScale, animationState);
  }
  return null;
};

/**
 * The hover for a series at `time`, past the chart's last bar (in the blank future slots, DWLF-1090): a series whose
 * data has ended shows no value, rather than its last one against a date it never reached. A series with points out
 * there (a projection) still shows them.
 */
const seriesHoverAt = (series: SeriesSpec, time: number, pastLastBar: boolean): HoverSeries => {
  if (pastLastBar && Array.isArray(series.data) && seriesEndTime(series.data) < time) {
    return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
  }
  return computeSeriesHover(series, time);
};

/**
 * When a series' data ends: its latest point (`t`), or a position's box `end` (no `end`: its `start`, as the range
 * filter reads it). Data with no times at all is treated as never ending, so it shows as before.
 */
const seriesEndTime = (data: unknown[]): number => {
  let latest = -Infinity;
  for (const datum of data) {
    const d = datum as { t?: number; start?: number; end?: number } | null;
    if (!d) continue;
    const at = Number.isFinite(d.t) ? d.t! : Number.isFinite(d.end) ? d.end! : Number.isFinite(d.start) ? d.start! : NaN;
    if (Number.isFinite(at)) latest = Math.max(latest, at);
  }
  return latest === -Infinity ? Infinity : latest;
};

const computeSeriesHover = (series: SeriesSpec, time: number): HoverSeries => {
  if (!Array.isArray(series.data) || series.data.length === 0) {
    return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
  }

  // A full-height area is a time band: its `v` is not a price, so it never feeds the crosshair, the price label or
  // a click.
  if (series.type === 'area' && series.style?.fullHeight === true) {
    const point = isLinePointArray(series.data) ? findNearestLinePoint(series.data, time) : null;
    const display = series.tooltipFormatter && point ? series.tooltipFormatter(point) : '—';
    return { key: series.key, color: series.style?.color ?? series.color, value: null, display, raw: null };
  }

  if (series.type === 'ohlc' && isOhlcArray(series.data)) {
    const point = findNearestOhlcPoint(series.data, time);
    if (!point) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }
    const display = series.tooltipFormatter
      ? series.tooltipFormatter(point)
      : `O ${formatValue(point.o)}  H ${formatValue(point.h)}  L ${formatValue(point.l)}  C ${formatValue(point.c)}`;
    return { key: series.key, color: series.style?.color ?? series.color, value: point.c ?? null, display, raw: point };
  }

  if (series.type === 'marker') {
    const data = (series.data as MarkerDatum[])
      .filter(point => Number.isFinite(point?.t) && Number.isFinite(point?.v));
    if (!data.length) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }
    const linePoints: LinePoint[] = data.map(point => ({ t: point.t, v: point.v }));
    const nearest = findNearestLinePoint(linePoints, time);
    if (!nearest) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }
    const match = data.find(point => point.t === nearest.t && point.v === nearest.v) ?? null;
    const display = series.tooltipFormatter
      ? series.tooltipFormatter(match ?? nearest)
      : match?.label
        ? `${match.label} ${formatValue(nearest.v)}`
        : formatValue(nearest.v);
    const color = match?.color ?? series.style?.color;
    return { key: series.key, color, value: nearest.v ?? null, display, raw: match ?? nearest };
  }

  if (series.type === 'position') {
    const data = (series.data as PositionDatum[]).filter((point) => isDrawablePosition(point, series.style));
    if (!data.length) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }

    const nearest = data.reduce<PositionDatum | null>((acc, current) => {
      const startDiff = Math.abs(current.start - time);
      const endCandidate = Number.isFinite(current.end ?? NaN) ? Math.abs((current.end as number) - time) : startDiff;
      const diff = Math.min(startDiff, endCandidate);
      if (!acc) {
        return current;
      }
      const accStartDiff = Math.abs(acc.start - time);
      const accEndDiff = Number.isFinite(acc.end ?? NaN) ? Math.abs((acc.end as number) - time) : accStartDiff;
      const accDiff = Math.min(accStartDiff, accEndDiff);
      return diff < accDiff ? current : acc;
    }, null);

    if (!nearest) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }

    const display = series.tooltipFormatter
      ? series.tooltipFormatter(nearest)
      : isFullHeight(nearest, series.style)
        ? '—'
        : `Entry ${formatValue(nearest.entry)}  Stop ${formatValue(nearest.stop)}  Target ${formatValue(nearest.target)}`;

    const color = series.style?.color ?? series.style?.riskColor ?? 'rgba(239, 68, 68, 0.8)';

    // A full-height band is not a price: it never feeds the crosshair (as a full-height area does not).
    const value = isFullHeight(nearest, series.style) ? null : nearest.entry ?? null;
    return { key: series.key, color, value, display, raw: nearest };
  }

  if (isLinePointArray(series.data)) {
    const point = findNearestLinePoint(series.data, time);
    if (!point) {
      return { key: series.key, color: series.style?.color ?? series.color, value: null, display: '—', raw: null };
    }
    const display = series.tooltipFormatter
      ? series.tooltipFormatter(point)
      : formatValue(point.v);
    return { key: series.key, color: series.style?.color ?? series.color, value: point.v ?? null, display, raw: point };
  }

  const fallback = series.data.find((item: any) => item && typeof item.t === 'number');
  const display = series.tooltipFormatter ? series.tooltipFormatter(fallback) : '—';
  return { key: series.key, color: series.style?.color ?? series.color, value: null, display, raw: fallback };
};

/** Where the crosshair's time-axis label sits: centred on the crosshair, kept inside the plot. */
export const crosshairTimeLabelBox = (textLength: number, crosshairX: number, plotWidth: number, plotHeight: number) => {
  const width = Math.max(48, textLength * 6.6 + 14);
  const height = 18;
  const x = Math.max(0, Math.min(plotWidth - width, crosshairX - width / 2));
  return { x, y: plotHeight - height - 1, width, height };
};

/** Estimated width of a time-axis label character at the axis's 10px font, on the generous side. */
const X_TICK_CHAR_PX = 6;

/**
 * Where each time-axis tick label is drawn. A label that would be cut off at an edge of the plot moves
 * in just far enough to fit, so it still touches its tick; one that would then overlap its neighbour,
 * or is wider than the plot, is left out rather than drawn clipped or on top of another.
 */
export const placeXTickLabels = <T extends { text: string; x: number }>(ticks: T[], plotWidth: number): T[] => {
  const placed = ticks.map(tick => {
    const half = (tick.text.length * X_TICK_CHAR_PX) / 2;
    return { tick, half, x: Math.max(half, Math.min(plotWidth - half, tick.x)) };
  });
  return placed
    .filter(({ tick, half, x }, i) => {
      if (half * 2 > plotWidth) return false;
      if (x === tick.x) return true;
      const neighbour = placed[x > tick.x ? i + 1 : i - 1];
      return !neighbour || Math.abs(neighbour.x - x) >= neighbour.half + half;
    })
    .map(({ tick, x }) => ({ ...tick, x }));
};

/** Half the height of a price-axis label at its 11px font, centred on its tick (dominant-baseline middle). */
const Y_TICK_HALF_PX = 6;
/** The band at the foot of the chart that the time-axis labels (10px, baseline 6px up) are drawn in. */
const X_AXIS_BAND_PX = 15;

/**
 * Which price-axis tick labels are drawn in a pane. A label that would be cut off at the top or bottom
 * of the pane is left out, and so is one in the bottom pane that would sit on the time-axis labels.
 * The tick's grid line is still drawn.
 */
export const placeYTickLabels = <T extends { y: number }>(ticks: T[], paneHeight: number, aboveTimeAxis: boolean): T[] => {
  const floor = paneHeight - Y_TICK_HALF_PX - (aboveTimeAxis ? X_AXIS_BAND_PX : 0);
  return ticks.filter(({ y }) => Number.isFinite(y) && y >= Y_TICK_HALF_PX && y <= floor);
};

export interface AxisColorConfig {
  light?: string;
  dark?: string;
}

export type { ChartSurfaceColors, ChartPaletteConfig } from '../charting/surface';

export interface DWLFChartProps {
  spec?: ChartSpec;
  darkMode?: boolean;
  showGrid?: boolean;
  className?: string;
  style?: React.CSSProperties;
  enablePanZoom?: boolean;
  timeframe?: string;
  initialVisibleCount?: number;
  extraRightSlots?: number;
  compressGaps?: boolean;
  axisColors?: AxisColorConfig;
  /** Override the chart's surface colours per mode; defaults are unchanged when omitted. */
  palette?: ChartPaletteConfig;
  crosshairSnapMode?: 'series' | 'pointer';
  /**
   * When true, draw a small price label on the right-hand axis that tracks
   * the crosshair position for each pane.
   *
   * This mirrors the old Chart.js behaviour used in the portfolio frontend
   * and is wired to the global "Crosshair Price Label" user preference.
   */
  showCrosshairPriceLabel?: boolean;
  /**
   * When true (default), draw the crosshair's date as a label on the time axis, under the vertical
   * crosshair line — the time counterpart of the price label.
   */
  showCrosshairTimeLabel?: boolean;
  /**
   * When true (default), show a hover box per pane with its title, the date and each series' value.
   * Hosts that show the hovered values themselves (e.g. an OHLC header) can turn it off; the date
   * then stays readable on the time axis via `showCrosshairTimeLabel`.
   */
  showPaneTooltips?: boolean;
  /**
   * Chart annotations (horizontal lines, text labels) for the price pane.
   * Rendered as an overlay layer above series but below crosshair.
   */
  annotations?: Annotation[];
  /**
   * Currently selected annotation ID (shows selection handles).
   */
  selectedAnnotationId?: string | null;
  /**
   * Callback when an annotation is clicked/selected.
   */
  onAnnotationSelect?: (id: string | null) => void;
  /**
   * Callback when an annotation is moved (drag).
   */
  onAnnotationMove?: (id: string, update: Partial<Annotation>) => void;
  /**
   * Callback when text annotation requests edit (double-click).
   */
  onAnnotationTextEdit?: (id: string) => void;
  /**
   * Callback when an annotation is double-clicked.
   */
  onAnnotationDoubleClick?: (id: string) => void;
  /**
   * When false, the entire annotation layer is pointer-events: none. Set this
   * during a two-point or brush placement so existing annotations don't
   * absorb the second click and clicks always reach the canvas commit handler.
   * Defaults to true. Hosts placing through `activeTool` need not set it: an
   * armed tool already lets clicks through the layer.
   */
  interactiveAnnotations?: boolean;
  /**
   * Callback when user clicks on chart canvas (for placing annotations).
   * Receives { time, price, paneId, screenX, screenY }. Host-driven placement;
   * `activeTool` + `onAnnotationCreate` is the chart-driven way (press-drag,
   * touch, no pan), and this does not fire while a tool is armed.
   */
  onChartCanvasClick?: (info: {
    time: number;
    price: number;
    paneId: string;
    screenX: number;
    screenY: number;
  }) => void;
  /**
   * Same payload as onChartCanvasClick, but fires on mouseup. Useful for
   * gestures where the browser might suppress the synthesized click event
   * (e.g., second-click commit during a two-point placement when the cursor
   * jitters slightly during the press).
   */
  onCanvasMouseUp?: (info: {
    time: number;
    price: number;
    paneId: string;
    screenX: number;
    screenY: number;
  }) => void;
  /**
   * Callback when user moves mouse over chart canvas (for annotation previews).
   * Only fires when the prop is provided to avoid unnecessary overhead.
   * Receives { time, price, paneId, screenX, screenY }.
   */
  onCanvasMouseMove?: (info: {
    time: number;
    price: number;
    paneId: string;
    screenX: number;
    screenY: number;
  }) => void;
  /**
   * Alias for onCanvasMouseMove - callback when user hovers over chart canvas.
   * Receives { time, price } coordinates for annotation preview generation.
   */
  onChartCanvasHover?: (info: { time: number; price: number }) => void;
  /**
   * Optional animation state for controlling chart reveal animations.
   * When provided, the chart will render based on the current animation phase.
   */
  animationState?: ChartAnimationState;
  /**
   * The span of time the x-axis shows (epoch ms), set by the host rather than the reader. It may run
   * past the last bar into the blank right-hand slots. While set, it replaces pan/zoom (the reader
   * cannot drag the chart, and the handle's zoom/pan methods do nothing) and compressGaps; a new
   * range eases from the one on screen. Clearing it returns the chart to its default view, or to the
   * window last given to the handle's `setVisibleTimeRange`.
   */
  visibleRange?: VisibleRange;
  /** How long a change of `visibleRange` takes, in ms (default 700). Reduced motion always jumps. */
  visibleRangeTransitionMs?: number;
  /** Called once the chart shows `visibleRange` (after the ease, or at once when it jumps). */
  onVisibleRangeSettled?: (range: VisibleRange) => void;
  /**
   * How a change of `visibleRange` eases: `linear` (default) moves both edges evenly; `zoom` scales
   * the span by an even factor each moment, so a large zoom (weekly to hourly is ~170x) reads as
   * one motion instead of happening at the very end.
   */
  visibleRangeInterpolation?: RangeInterpolation;
  /**
   * Called when the reader's pan/zoom window changes, including when bars are added under it. Only
   * while pan/zoom is on (`enablePanZoom`, no `visibleRange`). `startIndex` is the first bar shown, so
   * a small value means the reader is near the oldest loaded bar; `barCount` is the bars loaded.
   */
  onViewportChange?: (viewport: ChartViewport) => void;
  /**
   * The armed drawing tool (an id from `drawingTools`), or null/undefined for none. Controlled: the
   * chart asks for a change through `onToolChange` and the host decides. While a tool is armed a
   * press or drag on the price pane draws, no drag pans on any pane (wheel zoom still works),
   * existing annotations let clicks through, `touch-action` is off so a finger draws, and
   * `onChartCanvasClick` / `onCanvasMouseUp` / series clicks do not fire (nor does the click that
   * ends a drawing). A tool stays armed after each placement; a host that wants one-shot tools sets
   * it to null in `onAnnotationCreate`. Ignored on a log price pane, or with no pane id 'price'.
   */
  activeTool?: string | null;
  /** The tools `activeTool` names (default: `DRAWING_TOOLS` and `EXTRA_DRAWING_TOOLS`). An id not in it places one point. */
  drawingTools?: readonly DrawingTool[];
  /** The chart asks to change the tool: null on Escape with nothing in progress. */
  onToolChange?: (tool: string | null) => void;
  /**
   * A placement finished: the tool and its points in data coordinates (time in epoch ms: a candle's
   * time for point tools, between candles for freehand, unless `snapToCandles` says otherwise). Fires once per placement; turn it into an annotation with
   * `annotationFromDraft` or the host's own factory, and add it to `annotations`.
   */
  onAnnotationCreate?: (draft: DrawingDraft) => void;
  /**
   * The placement in progress for a 1–3 point tool (placed points plus the pointer), at most once a
   * frame, then null when it ends: for a host that draws a tool-specific preview. Never fires
   * during a freehand stroke, so the host does not re-render while one is drawn.
   */
  onDraftChange?: (draft: DrawingDraft | null) => void;
  /**
   * Snap drawn points to the nearest candle's time. Default: point tools snap (their time labels
   * read as a bar's), a freehand stroke does not (it sits where it was drawn). Set to force either.
   */
  snapToCandles?: boolean;
  /** Colour and width of the drawing preview (default #3b82f6, 2px: `createBrushAnnotation`'s defaults). */
  drawingStyle?: { color?: string; lineWidth?: number };
  /**
   * TradingView-style axis drag zoom (default off). Drag the price axis (the right edge of a pane) up to stretch
   * prices, down to squeeze them: that pane leaves auto-scale until reset. Drag the time axis (the foot of the chart)
   * right to zoom in, left to zoom out, the latest bar staying put. Double-click (or double-tap) an axis to reset it;
   * the corner buttons are A (prices back to auto) and ⟲ (reset the whole view, shown when it has changed). Needs
   * `enablePanZoom`; does nothing while `visibleRange` is set or a drawing tool is armed. A new series, or a host
   * `visibleRange`, returns prices to auto. `true` turns on every part; an object picks them.
   */
  axisZoom?: boolean | AxisZoomOptions;
  /**
   * Called when the axis-zoomed view changes: each manual pane's domain, and whether time shows its default window. It
   * fires as a drag moves (at most once a frame), so a host that stores it should not re-render the chart on each call.
   */
  onAxisZoomChange?: (state: AxisZoomState) => void;
}

/**
 * The reader's pan/zoom window, as `onViewportChange` reports it. Indices count real bars, then blank slots: `endIndex`
 * is at most `barCount + extraRightSlots`, or, with axisZoom's `futurePan`, up to about 90% of the window past the last
 * bar (`endIndex - barCount` blank slots are in view; `endTime` is then in the future).
 */
export interface ChartViewport extends VisibleRange {
  startIndex: number;
  endIndex: number;
  barCount: number;
  firstTime: number;
  lastTime: number;
}

export interface DwlfChartHandle {
  setSpec(spec: ChartSpec): void;
  addPane(pane: PaneSpec): void;
  removePane(paneId: string): void;
  updatePane(paneId: string, patch: Partial<PaneSpec>): void;
  addSeries(paneId: string, series: SeriesSpec): void;
  updateSeries(paneId: string, key: string, data: any[]): void;
  removeSeries(paneId: string, key: string): void;
  addGuide(paneId: string, guide: PaneGuide): void;
  removeGuide(paneId: string, y: number): void;
  enableSharedCrosshair(enabled: boolean): void;
  zoomIn(): void;
  zoomOut(): void;
  /** Back to the default view: the latest bars, and (with `axisZoom`) every pane's prices on auto. */
  resetView(): void;
  panToStart(): void;
  panToEnd(): void;
  /** The time span on screen (the host's `visibleRange` while one is set, every bar without pan/zoom), or null before any bars. */
  getVisibleTimeRange(): VisibleRange | null;
  /**
   * Moves the reader's pan/zoom window to a time span. While `visibleRange` is set, or before any bars,
   * it is kept and applied when pan/zoom takes over, so a host can hand the reader the window an ease ended on.
   */
  setVisibleTimeRange(range: VisibleRange): void;
  /** The panes on a manual price scale (from an axis drag or `setPriceDomain`) and their domains; empty when all are on auto. */
  getPriceDomains(): Record<string, [number, number]>;
  /**
   * Puts a pane's prices on a manual domain `[min, max]`, as an axis drag would, or back to auto with null: a host can
   * restore a saved view. Called before axis zoom is live (bars still loading, a `visibleRange` set), it is kept and
   * applied when it is, after the new series opens. While live, a later new series or timeframe returns prices to auto,
   * so restore after the bars are shown. Ignored for a pane id not in the spec, or a log pane with `min <= 0`.
   */
  setPriceDomain(paneId: string, domain: [number, number] | null): void;
}

const DWLFChart = forwardRef<DwlfChartHandle, DWLFChartProps>(function DWLFChart(
  {
    spec,
    darkMode = true,
    showGrid = true,
    className,
    style,
    enablePanZoom = false,
    timeframe = 'daily',
    initialVisibleCount = 160,
    extraRightSlots = 30,
    compressGaps = false,
    axisColors,
    palette,
    crosshairSnapMode = 'series',
    showCrosshairPriceLabel = true,
    showCrosshairTimeLabel = true,
    showPaneTooltips = true,
    annotations = [],
    selectedAnnotationId = null,
    onAnnotationSelect,
    onAnnotationMove,
    onAnnotationTextEdit,
    onAnnotationDoubleClick,
    interactiveAnnotations = true,
    onChartCanvasClick,
    onCanvasMouseUp,
    onCanvasMouseMove,
    onChartCanvasHover,
    animationState,
    visibleRange,
    visibleRangeTransitionMs = 700,
    onVisibleRangeSettled,
    visibleRangeInterpolation = 'linear',
    onViewportChange,
    activeTool = null,
    drawingTools = ALL_DRAWING_TOOLS,
    onToolChange,
    onAnnotationCreate,
    onDraftChange,
    snapToCandles,
    drawingStyle,
    axisZoom,
    onAxisZoomChange,
  },
  ref,
) {
  const [chartSpec, setChartSpec] = useState<ChartSpec>(() => cloneSpec(spec));
  useEffect(() => {
    setChartSpec(cloneSpec(spec));
  }, [spec]);

  const [sharedCrosshair, setSharedCrosshair] = useState(true);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [containerRef, { width, height }] = useContainerSize();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const resolvedHeight = height || DEFAULT_HEIGHT;

  // One bar of the timeframe — the same rule the virtual slots and the measure
  // tool use (DWLF-266); the x scale beyond the last candle steps by this.
  const slotMs = estimateBarDurationMs(timeframe);

  const baseOhlcSeries = useMemo(() => {
    for (const pane of chartSpec.panes) {
      const found = pane.series.find(series => series.type === 'ohlc' && Array.isArray(series.data));
      if (found) {
        return found;
      }
    }
    return null;
  }, [chartSpec]);

  const baseSeriesData = useMemo(() => {
    if (!baseOhlcSeries || !Array.isArray(baseOhlcSeries.data)) {
      return [] as Array<{ t: number }>;
    }
    return (baseOhlcSeries.data as Array<{ t: number }>).filter(point => Number.isFinite(point?.t));
  }, [baseOhlcSeries]);

  const panData = useMemo(
    () => baseSeriesData.map(point => ({ date: new Date(point.t).toISOString() })),
    [baseSeriesData],
  );

  // axisZoom's futurePan (on by default): a pan may drag the latest bar most of the way across (TradingView), and
  // hovering past the last bar shows no values for ended series. Other hosts are unchanged (DWLF-1090).
  const farRightPan = resolveAxisZoom(axisZoom)?.futurePan === true;
  const panZoom = useChartPanZoomVirtual(panData, initialVisibleCount, extraRightSlots, timeframe, { farRight: farRightPan });
  // With no bars yet the range has nothing to show, so it is not followed (nor reported settled) until they arrive.
  const shownRange = useTweenedRange(
    baseSeriesData.length > 0 ? visibleRange : undefined,
    visibleRangeTransitionMs,
    onVisibleRangeSettled,
    visibleRangeInterpolation,
  );
  const fixedRangeEnabled = shownRange !== undefined && baseSeriesData.length > 0;
  const panEnabled = enablePanZoom && !fixedRangeEnabled && baseSeriesData.length > 0;
  // Axis drag zoom (DWLF-1090): the reader's manual price domain per pane, applied while axis zoom is on.
  const axisZoomOptions = useMemo(
    () => resolveAxisZoom(axisZoom),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [typeof axisZoom === 'object' && axisZoom ? `${axisZoom.price}:${axisZoom.time}:${axisZoom.controls}:${axisZoom.futurePan}` : axisZoom],
  );
  const [manualDomains, setManualDomains] = useState<ManualDomains>({});
  const clearManualDomains = useCallback(() => {
    setManualDomains(current => (Object.keys(current).length ? {} : current));
  }, []);
  // setPriceDomain calls made before axis zoom is live (bars loading, a host range), applied once it is.
  const pendingPriceDomainsRef = useRef<Record<string, [number, number] | null> | null>(null);
  const chartSpecRef = useRef(chartSpec);
  chartSpecRef.current = chartSpec;
  // One setPriceDomain call on the stored domains, held to what buildPaneScales will draw: a pane that exists, finite
  // ordered bounds, and above zero on a log pane. Anything else leaves the state as it was.
  const applyPriceDomain = useCallback((current: ManualDomains, paneId: string, domain: [number, number] | null): ManualDomains => {
    if (domain === null) {
      if (!(paneId in current)) return current;
      const { [paneId]: _dropped, ...rest } = current;
      return rest;
    }
    const pane = chartSpecRef.current.panes.find(p => p.id === paneId);
    const [min, max] = domain;
    if (!pane || !Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return current;
    if (pane.yScale?.type === 'log' && !(min > 0)) return current;
    return { ...current, [paneId]: [min, max] };
  }, []);
  const compressEnabled = compressGaps && !fixedRangeEnabled && baseSeriesData.length > 0;

  const {
    mouseHandlers: panMouseHandlers,
    chartElementRef: registerPanElement,
    zoomIn: panZoomIn,
    zoomOut: panZoomOut,
    resetView: panResetView,
    setViewport: panSetViewport,
    panToStart: panStart,
    panToEnd: panEnd,
  } = panZoom;

  const indexToTime = useCallback(
    (index: number): number => {
      if (!baseSeriesData.length) {
        return Date.now() + index * slotMs;
      }
      if (index <= 0) {
        return baseSeriesData[Math.max(0, index)].t;
      }
      if (index < baseSeriesData.length) {
        return baseSeriesData[index].t;
      }
      const lastTime = baseSeriesData[baseSeriesData.length - 1].t;
      const offset = index - (baseSeriesData.length - 1);
      return lastTime + offset * slotMs;
    },
    [baseSeriesData, slotMs],
  );

  const panRange = useMemo(() => {
    if (!panEnabled) {
      return null;
    }
    const startIndex = panZoom.viewportStart;
    const endIndexExclusive = Math.max(panZoom.viewportEnd, startIndex + 1);
    const startTime = indexToTime(startIndex);
    const rawEndTime = indexToTime(endIndexExclusive);
    const adjustedEndTime = rawEndTime <= startTime ? startTime + slotMs : rawEndTime;
    return {
      startTime,
      endTime: adjustedEndTime,
      viewportStart: panZoom.viewportStart,
      viewportEnd: panZoom.viewportEnd,
      visibleCount: panZoom.visibleCount,
    };
  }, [panEnabled, panZoom.viewportStart, panZoom.viewportEnd, panZoom.visibleCount, indexToTime, slotMs]);

  const baseTimes = useMemo(() => baseSeriesData.map(point => point.t), [baseSeriesData]);
  // The last bar's time, past which a hover is in the blank future and ended series show no value: only with
  // axisZoom's futurePan, so other hosts are unchanged (no bars, or off: nothing is past it).
  const lastBarTime = farRightPan && baseTimes.length ? baseTimes[baseTimes.length - 1] : Infinity;

  // The window the chart draws: the host's visibleRange when set, else the reader's pan/zoom, else everything.
  const activeRange = useMemo(() => {
    if (fixedRangeEnabled && shownRange) {
      const { start, end } = viewportForRange(baseTimes, slotMs, shownRange);
      return {
        startTime: shownRange.startTime,
        endTime: Math.max(shownRange.endTime, shownRange.startTime + 1),
        viewportStart: start,
        viewportEnd: end,
        visibleCount: end - start,
      };
    }
    return panEnabled ? panRange : null;
  }, [fixedRangeEnabled, shownRange, baseTimes, slotMs, panEnabled, panRange]);

  // A host-moved (or cleared) range shifts the scales under a still pointer; drop the hover rather than leave it on the wrong bar.
  useEffect(() => {
    setHoverState(null);
  }, [shownRange]);

  const panInitializedRef = useRef(false);
  // The series the pan window was last placed on, to tell an extended series from a replaced one.
  const panSeriesRef = useRef<{ bars: Array<{ t: number }>; times: number[] } | null>(null);
  // A window for pan/zoom to open on, from setVisibleTimeRange while pan/zoom could not take it.
  const pendingTimeRangeRef = useRef<VisibleRange | null>(null);
  // The window just placed, until the pan state shows it, so onViewportChange skips the frame in between.
  const placedWindowRef = useRef<ViewportWindow | null>(null);
  const panWindowRef = useRef<ViewportWindow>({ start: panZoom.viewportStart, end: panZoom.viewportEnd });
  panWindowRef.current = { start: panZoom.viewportStart, end: panZoom.viewportEnd };

  // Places the window when the bars change (nextPanWindow): the same series grown or revised keeps
  // the reader's view; a different series, or pan/zoom taking over, opens on a pending range or the
  // latest bars. A layout effect, so the placed window is what gets painted. Waits while the host
  // sets a range: on the render its first bars arrive the tween has not drawn it yet and pan/zoom
  // looks active, and placing then would spend a handed-over range before the hand-off.
  const hostRangeSet = visibleRange !== undefined;
  // A host range or a new timeframe returns prices to auto (a timeframe switch keeps its time span: DWLF-427).
  // Layout effects declared before the placement below, so in one commit they clear first and a pending
  // setPriceDomain (applied after the placement) survives.
  useIsomorphicLayoutEffect(() => {
    if (hostRangeSet) clearManualDomains();
  }, [hostRangeSet, clearManualDomains]);
  const timeframeRef = useRef(timeframe);
  useIsomorphicLayoutEffect(() => {
    if (timeframeRef.current === timeframe) return;
    timeframeRef.current = timeframe;
    clearManualDomains();
  }, [timeframe, clearManualDomains]);
  useIsomorphicLayoutEffect(() => {
    if (!panEnabled || hostRangeSet || baseSeriesData.length === 0) {
      panInitializedRef.current = false;
      return;
    }
    const current = panWindowRef.current;
    const { window: placedWindow, fresh } = nextPanWindow({
      prev: panSeriesRef.current,
      bars: baseSeriesData,
      times: baseTimes,
      initialized: panInitializedRef.current,
      pending: pendingTimeRangeRef.current,
      window: current,
      extraSlots: extraRightSlots,
      initialVisibleCount,
      slotMs,
    });
    panSeriesRef.current = { bars: baseSeriesData, times: baseTimes };
    panInitializedRef.current = true;
    if (fresh) {
      pendingTimeRangeRef.current = null;
      // A different series (or pan/zoom taking over from a host range) opens with prices on auto.
      clearManualDomains();
    }
    if (!placedWindow) return;
    const placed = panSetViewport(placedWindow.start, placedWindow.end);
    placedWindowRef.current = placed.start === current.start && placed.end === current.end ? null : placed;
  }, [panEnabled, hostRangeSet, baseSeriesData, baseTimes, extraRightSlots, slotMs, initialVisibleCount, panSetViewport, clearManualDomains]);


  const lastReportedViewportRef = useRef('');
  useEffect(() => {
    if (!panRange || hostRangeSet || baseTimes.length === 0) return;
    const placed = placedWindowRef.current;
    if (placed) {
      if (placed.start !== panRange.viewportStart || placed.end !== panRange.viewportEnd) return;
      placedWindowRef.current = null;
    }
    if (!onViewportChange) return;
    const viewport: ChartViewport = {
      startTime: panRange.startTime,
      endTime: panRange.endTime,
      startIndex: panRange.viewportStart,
      endIndex: panRange.viewportEnd,
      barCount: baseTimes.length,
      firstTime: baseTimes[0],
      lastTime: baseTimes[baseTimes.length - 1],
    };
    const key = [viewport.startIndex, viewport.endIndex, viewport.barCount, viewport.firstTime, viewport.lastTime].join(':');
    if (key === lastReportedViewportRef.current) return;
    lastReportedViewportRef.current = key;
    onViewportChange(viewport);
  }, [onViewportChange, panRange, hostRangeSet, baseTimes]);

  const compressedTimeData = useMemo(() => {
    if (!compressEnabled) {
      return null;
    }
    let rawTimes: number[] = [];
    if (panEnabled && panRange) {
      const count = Math.max(0, panRange.viewportEnd - panRange.viewportStart);
      rawTimes = Array.from({ length: count }, (_, idx) => indexToTime(panRange.viewportStart + idx));
    } else {
      rawTimes = collectSpecTimes(chartSpec);
    }
    const unique = Array.from(new Set(rawTimes.filter(time => Number.isFinite(time)))).sort((a, b) => a - b);
    if (!unique.length) {
      return null;
    }
    const rawToIndex = new Map<number, number>();
    unique.forEach((time, idx) => rawToIndex.set(time, idx));
    return { rawToIndex, indexToRaw: unique };
  }, [compressEnabled, panEnabled, panRange, chartSpec, indexToTime]);

  const annotationTimeToIndex = useMemo<((time: number) => number | undefined) | undefined>(() => {
    if (!compressedTimeData) {
      return undefined;
    }
    return (time: number) => compressedTimeData.rawToIndex.get(time);
  }, [compressedTimeData]);

  const annotationIndexToTime = useMemo<((index: number) => number) | undefined>(() => {
    if (!compressedTimeData) {
      return undefined;
    }
    return (index: number) => {
      const maxIndex = compressedTimeData.indexToRaw.length - 1;
      const clamped = Math.max(0, Math.min(maxIndex, index));
      return compressedTimeData.indexToRaw[clamped];
    };
  }, [compressedTimeData]);

  const mergedContainerRef = useCallback((node: HTMLDivElement | null) => {
    if (panEnabled) {
      registerPanElement(node);
    }
    if (containerRef) {
      (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    }
  }, [panEnabled, registerPanElement, containerRef]);

  const specForRender = useMemo(() => {
    const remapGuideTime = (value: number) => {
      if (!compressedTimeData || !Number.isFinite(value)) {
        return value;
      }
      const { rawToIndex, indexToRaw } = compressedTimeData;
      const direct = rawToIndex.get(value);
      if (direct !== undefined) {
        return direct;
      }
      const len = indexToRaw.length;
      if (len > 0 && Number.isInteger(value) && value >= 0 && value <= len - 1) {
        return value;
      }
      if (!len) {
        return value;
      }
      const closestRaw = findClosestTime(indexToRaw, value);
      const closestIdx = rawToIndex.get(closestRaw);
      return closestIdx ?? value;
    };

    const remapGuides = (guides?: PaneGuide[]) => {
      if (!compressedTimeData || !guides) {
        return guides;
      }
      return guides.map((guide) => {
        let next = guide;
        if (Number.isFinite(guide.startTime ?? NaN)) {
          const mapped = remapGuideTime(guide.startTime as number);
          if (mapped !== guide.startTime) {
            next = { ...next, startTime: mapped };
          }
        }
        if (Number.isFinite(guide.endTime ?? NaN)) {
          const mapped = remapGuideTime(guide.endTime as number);
          if (mapped !== guide.endTime) {
            next = next === guide ? { ...next } : next;
            next.endTime = mapped;
          }
        }
        return next;
      });
    };

    const remapSeriesData = (series: SeriesSpec, data: any[]) => {
      if (!compressedTimeData || !Array.isArray(data)) {
        return data;
      }

      if (series.type === 'position') {
        return data.map(point => remapPositionDatum(point, compressedTimeData));
      }

      return data.map(point => {
        if (!point || typeof point.t !== 'number') {
          return point;
        }
        const original = point.__rawTime ?? point.t;
        const times = compressedTimeData.indexToRaw;
        // Off-range timestamps must map to fractional indices — the
        // xScale domain is [0, N], so leaving a raw timestamp (~1.7e12)
        // would produce impossibly large pixel coordinates and the SVG
        // renderer would silently drop the path. Shared helper mirrors
        // the annotationUtils path so line series and annotations agree.
        let idx: number | undefined = compressedTimeData.rawToIndex.get(original);
        if (idx === undefined) idx = resolveFractionalIndex(times, original);
        if (idx === undefined) {
          // Last resort: clamp to an off-screen index so the path still draws.
          if (times.length > 0) {
            idx = original <= times[0] ? -1 : times.length;
          } else {
            return point;
          }
        }
        if (point.t === idx && point.__rawTime) {
          return point;
        }
        return { ...point, __rawTime: original, t: idx };
      });
    };

    if (!activeRange) {
      if (!compressedTimeData) {
        return chartSpec;
      }
      const cloned = cloneSpec(chartSpec);
      cloned.panes = cloned.panes.map(pane => ({
        ...pane,
        series: pane.series.map(series => ({
          ...series,
          data: Array.isArray(series.data) ? remapSeriesData(series, series.data) : series.data,
        })),
        guides: remapGuides(pane.guides),
      }));
      return cloned;
    }

    const filtered = cloneSpec(chartSpec);
    filtered.panes = filtered.panes.map(pane => {
      const nextSeries = pane.series.map(series => {
        const filteredData = filterSeriesDataForRange(series, activeRange.startTime, activeRange.endTime, slotMs);
        if (!Array.isArray(filteredData)) {
          return { ...series, data: filteredData };
        }
        return {
          ...series,
          data: remapSeriesData(series, filteredData),
        };
      });

      return {
        ...pane,
        series: nextSeries,
        guides: remapGuides(pane.guides),
      };
    });
    return filtered;
  }, [chartSpec, activeRange, slotMs, indexToTime, compressedTimeData]);

  const { rects: paneRects, heights: paneHeights } = useMemo(
    () => computePaneRects(specForRender, resolvedHeight),
    [specForRender, resolvedHeight],
  );

  const paneRectMap = useMemo(() => {
    const map = new Map<string, PaneRect>();
    paneRects.forEach((rect) => {
      map.set(rect.pane.id, rect);
    });
    return map;
  }, [paneRects]);

  // Manual domains apply only while axis zoom can change them, so turning it off (or a host range) shows auto again.
  // hostRangeSet as well as panEnabled: on the render a host range's first bars arrive the tween has not drawn it yet
  // and pan/zoom looks active (as the placement above guards), which would spend a pending setPriceDomain for a frame.
  const axisZoomLive = axisZoomOptions !== null && panEnabled && !hostRangeSet;
  // What is stored is what is drawn: leaving axis zoom (off, pan/zoom off, a host range) drops the manual domains, so
  // getPriceDomains never reports a pane drawn on auto, and turning it back on starts from auto.
  useEffect(() => {
    if (!axisZoomLive) clearManualDomains();
  }, [axisZoomLive, clearManualDomains]);
  // Apply what setPriceDomain was given while axis zoom was not live, after the placement above has opened the series
  // (and cleared the old domains) in the same commit.
  useIsomorphicLayoutEffect(() => {
    const pending = pendingPriceDomainsRef.current;
    if (!axisZoomLive || !pending) return;
    pendingPriceDomainsRef.current = null;
    setManualDomains(current => Object.entries(pending).reduce((acc, [id, d]) => applyPriceDomain(acc, id, d), current));
  }, [axisZoomLive, applyPriceDomain]);
  // A pane that goes away takes its manual domain with it (A and ⟲ would stay lit for nothing on screen, and a pane
  // added back with the same id would come back stretched).
  const paneIdsKey = chartSpec.panes.map(pane => pane.id).join('\u0000');
  useEffect(() => {
    const ids = new Set(paneIdsKey.split('\u0000'));
    setManualDomains(current => {
      const kept = Object.entries(current).filter(([id]) => ids.has(id));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
  }, [paneIdsKey]);
  const domainOverrides = axisZoomLive && Object.keys(manualDomains).length ? manualDomains : undefined;
  const paneScales = useMemo(
    () => buildPaneScales(specForRender, paneHeights, { domainOverrides }),
    [specForRender, paneHeights, domainOverrides],
  );

  const times = useMemo(() => {
    if (compressedTimeData) {
      return compressedTimeData.indexToRaw.map((_, idx) => idx);
    }
    if (!activeRange) {
      return collectSpecTimes(specForRender);
    }
    const indices: number[] = [];
    for (let i = activeRange.viewportStart; i < activeRange.viewportEnd; i += 1) {
      indices.push(indexToTime(i));
    }
    if (!indices.length) {
      return [activeRange.startTime, activeRange.endTime];
    }
    return indices;
  }, [compressedTimeData, activeRange, specForRender, indexToTime]);

  const xScale = useMemo(() => {
    const safeWidth = Math.max(0, width);
    if (!times.length || safeWidth <= 0) {
      const now = Date.now();
      return d3.scaleUtc().domain([now - 3600000, now]).range([0, safeWidth || 1]);
    }
    if (compressedTimeData) {
      const len = compressedTimeData.indexToRaw.length;
      const end = len > 1 ? len - 1 : 1;
      return d3.scaleLinear().domain([0, end]).range([0, safeWidth]);
    }
    let start = times[0];
    let end = times[times.length - 1];
    if (activeRange) {
      start = activeRange.startTime;
      end = activeRange.endTime;
    }
    if (start === end) {
      end = start + slotMs;
    }
    return d3.scaleUtc().domain([start, end]).range([0, safeWidth]);
  }, [times, width, activeRange, slotMs, compressedTimeData]);

  const xTicks = useMemo(() => {
    if (!times.length || width <= 0) return [] as number[];
    const tickCount = Math.min(12, Math.max(2, Math.floor(width / 140)));
    if (compressedTimeData) {
      const len = compressedTimeData.indexToRaw.length;
      if (!len) return [] as number[];
      const scale = d3.scaleLinear().domain([0, Math.max(1, len - 1)]);
      const rawTicks = scale.ticks(tickCount);
      const deduped = Array.from(new Set(rawTicks.map(value => {
        const rounded = Math.round(value);
        return Math.max(0, Math.min(len - 1, rounded));
      })));
      return deduped.sort((a, b) => a - b);
    }
    return xScale
      .ticks(tickCount)
      .map(d => (d instanceof Date ? d.valueOf() : Number(d)));
  }, [xScale, times, width, compressedTimeData]);

  const getRawTimeFromValue = useCallback((value: number) => {
    if (compressedTimeData) {
      if (!compressedTimeData.indexToRaw.length) {
        return value;
      }
      const index = Math.max(0, Math.min(compressedTimeData.indexToRaw.length - 1, Math.round(value)));
      return compressedTimeData.indexToRaw[index];
    }
    return value;
  }, [compressedTimeData]);

  const hover = sharedCrosshair ? hoverState : null;

  // Drawing needs a price pane (annotations live there), and none on a log one: annotations are
  // linear-price objects (README, log price scale). Otherwise a tool stays unarmed, so nothing is blocked.
  const drawable = Boolean(paneScales.price) && paneScales.price?.type !== 'log';
  const armedTool = useMemo<DrawingTool | null>(() => {
    if (!activeTool || !drawable) return null;
    return drawingTools.find((tool) => tool.id === activeTool)
      ?? { id: activeTool, label: activeTool, group: 'custom', icon: '', points: 1 };
  }, [activeTool, drawingTools, drawable]);
  // Point tools land on a candle's time unless told otherwise (their labels show it); a freehand stroke sits where it was drawn.
  const snapDrawn = drawingSnaps(armedTool, snapToCandles);

  // Drawing (DWLF-997/998): pixel ↔ data on the price pane (chartDrawingConverter).
  const drawingConverter = useMemo<DrawingConverter>(() => chartDrawingConverter({
    pane: paneRectMap.get('price'),
    scale: paneScales.price,
    xScale: xScale as unknown as ChartConverterInput['xScale'],
    indexToRaw: compressedTimeData?.indexToRaw,
    times,
    snap: snapDrawn,
  }), [paneRectMap, paneScales, compressedTimeData, xScale, times, snapDrawn]);

  const drawing = useDrawingMode({
    tool: armedTool,
    converter: drawingConverter,
    svgRef,
    onCommit: onAnnotationCreate,
    onDraftChange,
    onExit: onToolChange ? () => onToolChange(null) : undefined,
    color: drawingStyle?.color ?? '#3b82f6',
    lineWidth: drawingStyle?.lineWidth ?? 2,
  });
  const drawingArmed = drawing.armed;

  // The default view: the latest bars, and every pane's prices on auto.
  const resetViewAll = useCallback(() => {
    clearManualDomains();
    if (panEnabled) panResetView();
  }, [clearManualDomains, panEnabled, panResetView]);
  const clearHover = useCallback(() => setHoverState(current => (current === null ? current : null)), []);
  const stripPanes = useMemo(
    () => paneRects.map(({ pane, y, height: paneHeight }) => ({ id: pane.id, y, height: paneHeight, hideYAxis: pane.hideYAxis })),
    [paneRects],
  );
  const autoDomainFor = useCallback((paneId: string): [number, number] | null => {
    const pane = specForRender.panes.find(p => p.id === paneId);
    if (!pane) return null;
    return resolvePaneDomain(pane, { includeOverlaysInAutoScale: specForRender.includeOverlaysInAutoScale ?? false });
  }, [specForRender]);
  const totalSlots = baseTimes.length + extraRightSlots;
  const timeDefault = !panEnabled
    || isDefaultTimeWindow({ start: panZoom.viewportStart, end: panZoom.viewportEnd }, totalSlots, initialVisibleCount);
  const axisZoomSurface = resolveSurfaceColors(darkMode, palette);
  const axisZoomState = useAxisZoom({
    // Inert while a tool is armed: the press draws.
    options: axisZoomLive && !drawingArmed ? axisZoomOptions : null,
    width,
    height: resolvedHeight,
    panes: stripPanes,
    paneScales,
    autoDomain: autoDomainFor,
    manualDomains: domainOverrides ?? {},
    setManualDomains,
    timeWindow: { start: panZoom.viewportStart, end: panZoom.viewportEnd },
    maxTimeCount: totalSlots,
    timeDefault,
    setTimeWindow: panSetViewport,
    resetTime: panResetView,
    resetView: resetViewAll,
    onHoverAxis: clearHover,
    colors: {
      axis: darkMode ? axisColors?.dark ?? '#94a3b8' : axisColors?.light ?? '#475569',
      background: axisZoomSurface.background,
      border: axisZoomSurface.grid,
      accent: '#3b82f6',
    },
  });

  // With strips on, what is drawn above them lets a press through (it would otherwise reach the svg and pan); with
  // them off nothing changes, so other hosts render exactly as before.
  const axisStripsOn = axisZoomLive && !drawingArmed && width > 0;
  const passThrough = axisStripsOn ? 'none' : undefined;

  const reportedDomains = axisZoomLive ? manualDomains : null;
  const lastAxisZoomReportRef = useRef<string | null>(null);
  useEffect(() => {
    if (!onAxisZoomChange || !reportedDomains) return;
    const key = JSON.stringify([reportedDomains, timeDefault]);
    if (key === lastAxisZoomReportRef.current) return;
    // The first report is skipped while the view is the default one: nothing has changed yet.
    const isDefault = Object.keys(reportedDomains).length === 0 && timeDefault;
    const first = lastAxisZoomReportRef.current === null;
    lastAxisZoomReportRef.current = key;
    if (first && isDefault) return;
    onAxisZoomChange({ priceDomains: { ...reportedDomains }, timeDefault });
  }, [onAxisZoomChange, reportedDomains, timeDefault]);

  const handlePointerMove = useCallback(
    (event: React.MouseEvent<SVGElement>) => {
      if (!sharedCrosshair || !svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const clampedX = Math.max(0, Math.min(x, Math.max(0, width)));
      const inverted = xScale.invert(clampedX);
      const rawTime = inverted instanceof Date ? inverted.valueOf() : inverted;
      if (!Number.isFinite(rawTime)) {
        setHoverState(null);
        return;
      }
      const closestTime = findClosestTime(times, rawTime);
      if (!Number.isFinite(closestTime)) {
        setHoverState(null);
        return;
      }

      const pointerY = event.clientY - rect.top;

      let pointerPaneId: string | null = null;
      if (crosshairSnapMode === 'pointer') {
        for (const paneRect of paneRectMap.values()) {
          const bottom = paneRect.y + paneRect.height;
          if (pointerY >= paneRect.y && pointerY <= bottom) {
            pointerPaneId = paneRect.pane.id;
            break;
          }
        }
      }

      const pastLastBar = getRawTimeFromValue(closestTime) > lastBarTime;
      const perPane: HoverState['perPane'] = {};
      specForRender.panes.forEach(pane => {
        const scale = paneScales[pane.id];
        if (!scale) return;
        const visibleSeries = pane.series.filter(item => item.showInTooltip !== false);
        const series = visibleSeries.map(item => seriesHoverAt(item, closestTime, pastLastBar));
        const primary = series.find(entry => Number.isFinite(entry.value ?? NaN));
        const paneRect = paneRectMap.get(pane.id);
        const isPointerPane = crosshairSnapMode === 'pointer' ? pane.id === pointerPaneId : true;

        let y: number | null = null;
        if (crosshairSnapMode === 'pointer' && paneRect && isPointerPane) {
          const relative = pointerY - paneRect.y;
          const clamped = Math.max(0, Math.min(relative, paneRect.height));
          y = Number.isFinite(clamped) ? clamped : 0;
        } else if (primary) {
          y = scale.scale(primary.value as number);
        } else {
          y = scale.scale(scale.domain[0]);
        }

        perPane[pane.id] = {
          y,
          series,
          // Snapped to a series with no value past the last bar: no price line to draw.
          lineVisible: crosshairSnapMode === 'pointer' ? isPointerPane && paneRect != null : !pastLastBar || primary != null,
        };
      });

      const displayTime = getRawTimeFromValue(closestTime);

      setHoverState({ time: displayTime, x: xScale(closestTime), perPane });
      specForRender.onCrosshairMove?.(displayTime);

      // Fire canvas mouse move callback for annotation previews
      if (onCanvasMouseMove || onChartCanvasHover) {
        for (const [paneId, paneRect] of paneRectMap.entries()) {
          const bottom = paneRect.y + paneRect.height;
          if (pointerY >= paneRect.y && pointerY <= bottom) {
            const scale = paneScales[paneId];
            if (scale) {
              const relativeY = pointerY - paneRect.y;
              const price = scale.invert(relativeY);
              if (Number.isFinite(price)) {
                // Call the full callback if provided
                onCanvasMouseMove?.({
                  time: displayTime,
                  price,
                  paneId,
                  screenX: event.clientX,
                  screenY: event.clientY,
                });
                // Call the simplified hover callback if provided
                onChartCanvasHover?.({
                  time: displayTime,
                  price,
                });
              }
            }
            break;
          }
        }
      }
    },
    [
      sharedCrosshair,
      svgRef,
      width,
      xScale,
      times,
      specForRender,
      paneScales,
      getRawTimeFromValue,
      lastBarTime,
      paneRectMap,
      crosshairSnapMode,
      onCanvasMouseMove,
      onChartCanvasHover,
    ],
  );

  const handlePointerLeave = useCallback(() => {
    setHoverState(null);
  }, []);

  const handleSeriesClick = useCallback(
    (event: React.MouseEvent<SVGSVGElement, MouseEvent>) => {
      // An armed tool owns the click: it is a point of the drawing, not a canvas or series click. The click
      // that ends a drawing gesture is dropped even if the host disarmed the tool on commit (one-shot tools).
      const drawingClick = drawing.consumeClick();
      if (drawingClick || drawingArmed || !sharedCrosshair || !svgRef.current) return;

      let time: number;
      let perPane: HoverState['perPane'];

      if (hoverState) {
        // Use the existing hover state as the source of truth for which
        // series/point is "nearest" to the pointer at the time of click.
        time = hoverState.time;
        perPane = hoverState.perPane;
      } else {
        // If there is no hover state yet (e.g. the user clicked without
        // moving the mouse first), derive the nearest time / series from
        // the click position itself.
        const rect = svgRef.current.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const clampedX = Math.max(0, Math.min(x, Math.max(0, width)));
        const inverted = xScale.invert(clampedX);
        const rawTime = inverted instanceof Date ? inverted.valueOf() : inverted;
        if (!Number.isFinite(rawTime)) {
          return;
        }
        const closestTime = findClosestTime(times, rawTime);
        if (!Number.isFinite(closestTime)) {
          return;
        }

        const pointerY = event.clientY - rect.top;

        let pointerPaneId: string | null = null;
        if (crosshairSnapMode === 'pointer') {
          for (const paneRect of paneRectMap.values()) {
            const bottom = paneRect.y + paneRect.height;
            if (pointerY >= paneRect.y && pointerY <= bottom) {
              pointerPaneId = paneRect.pane.id;
              break;
            }
          }
        }

        const pastLastBar = getRawTimeFromValue(closestTime) > lastBarTime;
        perPane = {};
        specForRender.panes.forEach(pane => {
          const scale = paneScales[pane.id];
          if (!scale) return;
          const visibleSeries = pane.series.filter(item => item.showInTooltip !== false);
          const series = visibleSeries.map(item => seriesHoverAt(item, closestTime, pastLastBar));
          const primary = series.find(entry => Number.isFinite(entry.value ?? NaN));
          const paneRect = paneRectMap.get(pane.id);
          const isPointerPane = crosshairSnapMode === 'pointer' ? pane.id === pointerPaneId : true;

          let y: number | null = null;
          if (crosshairSnapMode === 'pointer' && paneRect && isPointerPane) {
            const relative = pointerY - paneRect.y;
            const clamped = Math.max(0, Math.min(relative, paneRect.height));
            y = Number.isFinite(clamped) ? clamped : 0;
          } else if (primary) {
            y = scale.scale(primary.value as number);
          } else {
            y = scale.scale(scale.domain[0]);
          }

          perPane[pane.id] = {
            y,
            series,
            lineVisible: crosshairSnapMode === 'pointer' ? isPointerPane && paneRect != null : !pastLastBar || primary != null,
          };
        });

        const displayTime = getRawTimeFromValue(closestTime);
        time = displayTime;
      }

      // Fire canvas click callback (for annotation placement) before series click handling
      if (onChartCanvasClick) {
        const rect = svgRef.current.getBoundingClientRect();
        const pointerY = event.clientY - rect.top;
        
        // Find which pane was clicked
        for (const [paneId, paneRect] of paneRectMap.entries()) {
          const bottom = paneRect.y + paneRect.height;
          if (pointerY >= paneRect.y && pointerY <= bottom) {
            const scale = paneScales[paneId];
            if (scale) {
              const relativeY = pointerY - paneRect.y;
              const price = scale.invert(relativeY);
              if (Number.isFinite(price)) {
                onChartCanvasClick({
                  time,
                  price,
                  paneId,
                  screenX: event.clientX,
                  screenY: event.clientY,
                });
              }
            }
            break;
          }
        }
      }

      // Prefer the first pane that has any series entries with a non-null value.
      for (const pane of specForRender.panes) {
        const hoverInfo = perPane[pane.id];
        const hoverSeries = hoverInfo?.series ?? [];
        const hoverByKey = new Map<string, HoverSeries>();
        hoverSeries.forEach(entry => {
          if (entry && entry.key) {
            hoverByKey.set(entry.key, entry);
          }
        });

        const seriesEntries: HoverSeries[] = pane.series.map(seriesSpec => {
          const existing = hoverByKey.get(seriesSpec.key);
          if (existing) {
            return existing;
          }
          const computed = seriesHoverAt(seriesSpec, time, time > lastBarTime);
          hoverByKey.set(seriesSpec.key, computed);
          return computed;
        });

        // Prefer a series that has an explicit onClick handler defined,
        // falling back to the first series with a non-null raw value.
        let chosen: HoverSeries | null = null;
        let chosenSpec: SeriesSpec | null = null;

        // First pass: any series with onClick?
        // seriesEntries is ordered; we keep that ordering when searching.
        for (const entry of seriesEntries) {
          if (!entry || entry.raw == null) continue;
          const specForKey = pane.series.find(s => s.key === entry.key);
          if (specForKey && typeof specForKey.onClick === 'function') {
            chosen = entry;
            chosenSpec = specForKey;
            break;
          }
        }

        // Second pass: fall back to the first entry with raw != null.
        if (!chosen) {
          const fallback = seriesEntries.find(entry => entry && entry.raw != null);
          if (!fallback) continue;
          chosen = fallback;
          chosenSpec = pane.series.find(s => s.key === fallback.key) ?? null;
        }

        if (!chosen) continue;
        const raw = chosen.raw;

        if (!chosenSpec) {
          // Still allow the global handler to fire with whatever we have.
          specForRender.onSeriesPointClick?.({
            paneId: pane.id,
            seriesKey: chosen.key,
            time,
            raw,
          });
          return;
        }

        // Invoke per-series onClick first (if present), then global handler.
        if (typeof chosenSpec.onClick === 'function') {
          try {
            chosenSpec.onClick(raw);
          } catch (err) {
            // Swallow errors from consumer callbacks to avoid breaking the chart.
            // eslint-disable-next-line no-console
            console.error('DWLFChart: series onClick handler threw', err);
          }
        }

        specForRender.onSeriesPointClick?.({
          paneId: pane.id,
          seriesKey: chosenSpec.key,
          time,
          raw,
        });

        return;
      }
    },
    [
      sharedCrosshair,
      svgRef,
      hoverState,
      specForRender,
      width,
      xScale,
      times,
      paneScales,
      paneRectMap,
      crosshairSnapMode,
      getRawTimeFromValue,
      lastBarTime,
      onChartCanvasClick,
      drawingArmed,
      drawing,
    ],
  );

  const setSpec = useCallback<DwlfChartHandle['setSpec']>((nextSpec) => {
    setChartSpec(cloneSpec(nextSpec));
  }, []);

  const addPane = useCallback<DwlfChartHandle['addPane']>((pane) => {
    setChartSpec(prev => ({
      ...prev,
      panes: [...prev.panes, clonePane(pane)],
    }));
  }, []);

  const removePane = useCallback<DwlfChartHandle['removePane']>((paneId) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.filter(pane => pane.id !== paneId),
    }));
  }, []);

  const updatePane = useCallback<DwlfChartHandle['updatePane']>((paneId, patch) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => {
        if (pane.id !== paneId) return pane;
        const next: PaneSpec = { ...pane, ...patch };
        if (patch.series) {
          next.series = patch.series.map(cloneSeries);
        }
        if (patch.guides) {
          next.guides = patch.guides.map(guide => ({ ...guide }));
        }
        return next;
      }),
    }));
  }, []);

  const addSeries = useCallback<DwlfChartHandle['addSeries']>((paneId, series) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => {
        if (pane.id !== paneId) return pane;
        const nextSeries = pane.series.some(item => item.key === series.key)
          ? pane.series.map(item => (item.key === series.key ? cloneSeries(series) : item))
          : [...pane.series, cloneSeries(series)];
        return { ...pane, series: nextSeries };
      }),
    }));
  }, []);

  const updateSeries = useCallback<DwlfChartHandle['updateSeries']>((paneId, key, data) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => {
        if (pane.id !== paneId) return pane;
        const nextSeries = pane.series.map(series => (
          series.key === key ? { ...series, data: Array.isArray(data) ? [...data] : [] } : series
        ));
        return { ...pane, series: nextSeries };
      }),
    }));
  }, []);

  const removeSeries = useCallback<DwlfChartHandle['removeSeries']>((paneId, key) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => (
        pane.id === paneId
          ? { ...pane, series: pane.series.filter(series => series.key !== key) }
          : pane
      )),
    }));
  }, []);

  const addGuide = useCallback<DwlfChartHandle['addGuide']>((paneId, guide) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => (
        pane.id === paneId
          ? { ...pane, guides: [...(pane.guides ?? []), { ...guide }] }
          : pane
      )),
    }));
  }, []);

  const removeGuide = useCallback<DwlfChartHandle['removeGuide']>((paneId, y) => {
    setChartSpec(prev => ({
      ...prev,
      panes: prev.panes.map(pane => (
        pane.id === paneId
          ? { ...pane, guides: (pane.guides ?? []).filter(guide => guide.y !== y) }
          : pane
      )),
    }));
  }, []);

  const enableSharedCrosshair = useCallback<DwlfChartHandle['enableSharedCrosshair']>((enabled) => {
    setSharedCrosshair(Boolean(enabled));
    if (!enabled) {
      setHoverState(null);
    }
  }, []);

  const handleZoomIn = useCallback(() => {
    if (panEnabled) {
      panZoomIn();
    }
  }, [panEnabled, panZoomIn]);

  const handleZoomOut = useCallback(() => {
    if (panEnabled) {
      panZoomOut();
    }
  }, [panEnabled, panZoomOut]);

  const handleResetView = resetViewAll;

  const handlePanToStart = useCallback(() => {
    if (panEnabled) {
      panStart();
    }
  }, [panEnabled, panStart]);

  const handlePanToEnd = useCallback(() => {
    if (panEnabled) {
      panEnd();
    }
  }, [panEnabled, panEnd]);

  // A plot drag on a pane whose prices are manual (axis zoom) also moves it up and down, as TradingView does: with
  // a squeezed or stretched axis the candles could not otherwise be brought back into view.
  const plotPriceDragRef = useRef<{ paneId: string; y0: number; domain0: [number, number]; type: 'linear' | 'log'; height: number } | null>(null);

  const handleMouseDownForPan = useCallback((event: React.MouseEvent<SVGElement>) => {
    // An armed tool never pans: a drag draws (pointerdown already suppresses these mouse events; this is the backstop).
    if (!panEnabled || drawingArmed || !panMouseHandlers.onMouseDown) {
      return;
    }
    panMouseHandlers.onMouseDown(event);
    plotPriceDragRef.current = null;
    if (!axisZoomLive || !svgRef.current) return;
    const pointerY = event.clientY - svgRef.current.getBoundingClientRect().top;
    const hit = paneRects.find(rect => pointerY >= rect.y && pointerY <= rect.y + rect.height);
    const manual = hit ? manualDomains[hit.pane.id] : undefined;
    if (!hit || !manual) return;
    plotPriceDragRef.current = {
      paneId: hit.pane.id,
      y0: event.clientY,
      domain0: manual,
      type: paneScales[hit.pane.id]?.type === 'log' ? 'log' : 'linear',
      height: hit.height,
    };
  }, [panEnabled, drawingArmed, panMouseHandlers, axisZoomLive, paneRects, manualDomains, paneScales]);

  const handleMouseMoveForPan = useCallback((event: React.MouseEvent<SVGElement>) => {
    if (!panEnabled || !panMouseHandlers.onMouseMove) {
      return;
    }
    panMouseHandlers.onMouseMove(event);
    const drag = plotPriceDragRef.current;
    if (!drag) return;
    if ((event.buttons & 1) === 0) {
      plotPriceDragRef.current = null;
      return;
    }
    const domain = panDomain(drag.domain0, event.clientY - drag.y0, drag.height, drag.type);
    setManualDomains(current => (current[drag.paneId] ? { ...current, [drag.paneId]: domain } : current));
  }, [panEnabled, panMouseHandlers]);

  const handleMouseUpForPan = useCallback((event: React.MouseEvent<SVGElement>) => {
    plotPriceDragRef.current = null;
    if (panEnabled && panMouseHandlers.onMouseUp) {
      panMouseHandlers.onMouseUp(event);
    }

    // Fire onCanvasMouseUp with the same payload shape as onChartCanvasClick,
    // for consumers (e.g., annotation placement) that need a reliable commit
    // signal even when the browser suppresses the synthesized click event.
    // Not while a tool is armed: the drawing mode owns the gesture.
    if (drawingArmed || !onCanvasMouseUp || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const clampedX = Math.max(0, Math.min(x, Math.max(0, width)));
    const inverted = xScale.invert(clampedX);
    const rawTime = inverted instanceof Date ? inverted.valueOf() : inverted;
    if (!Number.isFinite(rawTime)) return;
    const closestTime = findClosestTime(times, rawTime);
    if (!Number.isFinite(closestTime)) return;
    const displayTime = getRawTimeFromValue(closestTime);
    const pointerY = event.clientY - rect.top;
    for (const [paneId, paneRect] of paneRectMap.entries()) {
      const bottom = paneRect.y + paneRect.height;
      if (pointerY >= paneRect.y && pointerY <= bottom) {
        const scale = paneScales[paneId];
        if (scale) {
          const relativeY = pointerY - paneRect.y;
          const price = scale.invert(relativeY);
          if (Number.isFinite(price)) {
            onCanvasMouseUp({
              time: displayTime,
              price,
              paneId,
              screenX: event.clientX,
              screenY: event.clientY,
            });
          }
        }
        break;
      }
    }
  }, [panEnabled, drawingArmed, panMouseHandlers, onCanvasMouseUp, svgRef, width, xScale, times, getRawTimeFromValue, paneRectMap, paneScales]);

  const handleMouseLeaveForPan = useCallback((event: React.MouseEvent<SVGElement>) => {
    plotPriceDragRef.current = null;
    if (!panEnabled || !panMouseHandlers.onMouseLeave) {
      return;
    }
    panMouseHandlers.onMouseLeave(event);
  }, [panEnabled, panMouseHandlers]);

  const activeRangeRef = useRef(activeRange);
  activeRangeRef.current = activeRange;
  const baseTimesRef = useRef(baseTimes);
  baseTimesRef.current = baseTimes;
  const panEnabledRef = useRef(panEnabled);
  panEnabledRef.current = panEnabled;
  // The host's range, not the one on screen: a first range is reported settled before the chart has
  // drawn it, while pan/zoom still looks active, and the window must wait for the hand-off all the same.
  const hostRangeRef = useRef(visibleRange);
  hostRangeRef.current = visibleRange;

  const getVisibleTimeRange = useCallback((): VisibleRange | null => {
    const range = activeRangeRef.current;
    if (range) return { startTime: range.startTime, endTime: range.endTime };
    // Without pan/zoom or a host range the chart draws every bar.
    const times = baseTimesRef.current;
    return times.length ? { startTime: times[0], endTime: times[times.length - 1] } : null;
  }, []);

  const setVisibleTimeRange = useCallback((range: VisibleRange) => {
    if (hostRangeRef.current || !panEnabledRef.current || !panInitializedRef.current) {
      pendingTimeRangeRef.current = range;
      return;
    }
    const times = panSeriesRef.current?.times ?? [];
    const { start, end } = viewportForRange(times, slotMs, range);
    if (end > start) panSetViewport(start, end);
  }, [slotMs, panSetViewport]);

  const manualDomainsRef = useRef(manualDomains);
  manualDomainsRef.current = manualDomains;
  const axisZoomLiveRef = useRef(axisZoomLive);
  axisZoomLiveRef.current = axisZoomLive;
  const getPriceDomains = useCallback(() => ({ ...manualDomainsRef.current }), []);
  const setPriceDomain = useCallback((paneId: string, domain: [number, number] | null) => {
    // Not live yet (bars loading, a host range, axis zoom off): kept, and applied when it is, as setVisibleTimeRange
    // keeps a range. Stored now it would be state that is not drawn.
    if (!axisZoomLiveRef.current) {
      pendingPriceDomainsRef.current = { ...(pendingPriceDomainsRef.current ?? {}), [paneId]: domain };
      return;
    }
    setManualDomains(current => applyPriceDomain(current, paneId, domain));
  }, [applyPriceDomain]);

  useImperativeHandle(ref, () => ({
    setSpec,
    addPane,
    removePane,
    updatePane,
    addSeries,
    updateSeries,
    removeSeries,
    addGuide,
    removeGuide,
    enableSharedCrosshair,
    zoomIn: handleZoomIn,
    zoomOut: handleZoomOut,
    resetView: handleResetView,
    panToStart: handlePanToStart,
    panToEnd: handlePanToEnd,
    getVisibleTimeRange,
    setVisibleTimeRange,
    getPriceDomains,
    setPriceDomain,
  }), [
    getVisibleTimeRange,
    setVisibleTimeRange,
    getPriceDomains,
    setPriceDomain,
    setSpec,
    addPane,
    removePane,
    updatePane,
    addSeries,
    updateSeries,
    removeSeries,
    addGuide,
    removeGuide,
    enableSharedCrosshair,
    handleZoomIn,
    handleZoomOut,
    handleResetView,
    handlePanToStart,
    handlePanToEnd,
  ]);

  const surface = resolveSurfaceColors(darkMode, palette);
  const background = surface.background;
  const gridColor = surface.grid;
  const axisColor = useMemo(
    () => (darkMode ? axisColors?.dark ?? '#94a3b8' : axisColors?.light ?? '#475569'),
    [axisColors, darkMode],
  );
  const crosshairColor = useMemo(
    () => (darkMode ? axisColors?.dark : axisColors?.light) ?? (darkMode ? '#f1f5f9' : '#0f172a'),
    [axisColors, darkMode],
  );
  const textColor = surface.text;
  const tooltipBackground = surface.tooltipBackground;

  const containerClasses = [
    'dwlf-chart-container',
    className,
    animationState ? 'fade-transition' : '',
    animationState?.phase || '',
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={mergedContainerRef}
      className={containerClasses}
      style={{ position: 'relative', width: '100%', height: '100%', background, ...(style ?? {}) }}
    >
      <svg
        ref={svgRef}
        width={width}
        height={resolvedHeight}
        className={drawingArmed ? 'dwlf-chart-svg dwlf-chart-svg--drawing' : 'dwlf-chart-svg'}
        style={drawingArmed ? { touchAction: 'none', cursor: 'crosshair' } : undefined}
        onClick={handleSeriesClick}
        onMouseDown={handleMouseDownForPan}
        onMouseMove={(event) => {
          // The crosshair holds still during a stroke or drag: no chart re-render per sample.
          if (drawing.isCapturing()) return;
          if (panEnabled && !drawingArmed) {
            handleMouseMoveForPan(event);
          }
          // Over an axis strip or the corner controls there is no crosshair, also while a plot pan passes over them
          // with the button down (the pan carries on), so a pan released over an axis leaves no date label behind.
          if (axisStripsOn && (event.target as Element | null)?.closest?.('.dwlf-axis-zoom-strip, .dwlf-axis-zoom-controls')) {
            clearHover();
            return;
          }
          handlePointerMove(event);
        }}
        onPointerDown={drawing.handlers.onPointerDown}
        onPointerMove={drawing.handlers.onPointerMove}
        onPointerUp={drawing.handlers.onPointerUp}
        onPointerCancel={(event) => {
          drawing.handlers.onPointerCancel(event);
          // With axis zoom, a cancelled pointer (a touch taken by the browser, the window losing it) leaves no
          // crosshair behind. Other hosts are unchanged.
          if (axisZoomOptions) clearHover();
        }}
        onPointerLeave={axisZoomOptions ? clearHover : undefined}
        onMouseUp={handleMouseUpForPan}
        onMouseLeave={(event) => {
          if (panEnabled) {
            handleMouseLeaveForPan(event);
          }
          handlePointerLeave();
        }}
      >
        <rect x={0} y={0} width={width} height={resolvedHeight} fill={background} />
        {paneRects.map(({ pane, y, height: paneHeight }, paneIndex) => {
          const scale = paneScales[pane.id];
          if (!scale) return null;
          const ticks = scale.ticks ? scale.ticks(4) : d3.scaleLinear().domain(scale.domain).ticks(4);
          const tickText = tickTexts(ticks, scale);
          const hoverInfo = hover?.perPane[pane.id];
          return (
            <g key={pane.id} transform={`translate(0, ${y})`}>
              <rect x={0} y={0} width={width} height={paneHeight} fill={background} />
              {showGrid && xTicks.map((tick, index) => (
                <line
                  // eslint-disable-next-line react/no-array-index-key
                  key={`x-grid-${tick}-${index}`}
                  x1={xScale(tick)}
                  x2={xScale(tick)}
                  y1={0}
                  y2={paneHeight}
                  stroke={gridColor}
                  strokeWidth={1}
                />
              ))}
              {showGrid && ticks.map((tick, index) => {
                const yPos = scale.scale(tick);
                if (!Number.isFinite(yPos)) {
                  return null;
                }
                return (
                  <line
                    // eslint-disable-next-line react/no-array-index-key
                    key={`y-grid-${tick}-${index}`}
                    x1={0}
                    x2={width}
                    y1={yPos}
                    y2={yPos}
                    stroke={gridColor}
                    strokeWidth={1}
                  />
                );
              })}
              {pane.guides?.map((guide, idx) => {
                const guideY = scale.scale(guide.y);
                // Support partial-width guides via startTime/endTime
                let x1 = 0;
                let x2 = width;
                if (guide.startTime !== undefined && Number.isFinite(guide.startTime)) {
                  const startX = xScale(guide.startTime);
                  if (Number.isFinite(startX)) {
                    x1 = Math.max(0, startX);
                  }
                }
                if (guide.endTime !== undefined && Number.isFinite(guide.endTime)) {
                  const endX = xScale(guide.endTime);
                  if (Number.isFinite(endX)) {
                    x2 = Math.min(width, endX);
                  }
                }
                // Skip if the guide is entirely outside the visible range
                if (x1 >= width || x2 <= 0 || x1 >= x2) {
                  return null;
                }
                return (
                  <g key={`${guide.y}-${idx}`}>
                    <line
                      x1={x1}
                      x2={x2}
                      y1={guideY}
                      y2={guideY}
                      stroke={guide.color ?? gridColor}
                      strokeDasharray={guide.dashed ? '4 4' : undefined}
                    />
                    {guide.label && (
                      <text
                        x={x1 + 12}
                        y={guideY - 4}
                        fill={axisColor}
                        fontSize={11}
                      >
                        {guide.label}
                      </text>
                    )}
                  </g>
                );
              })}
              {pane.series.map(series => (
                <React.Fragment key={series.key}>
                  {renderSeries(series, scale, xScale, width, darkMode, animationState)}
                </React.Fragment>
              ))}
              {/* Axis zoom strips: above the series, below the annotations, so annotation handles win. */}
              {axisZoomState.renderPaneStrips(pane.id, y, paneIndex === paneRects.length - 1)}
              {/* Annotation Layer - render on price pane only */}
              {pane.id === 'price' && annotations.length > 0 && (
                <AnnotationLayer
                  annotations={annotations}
                  xScale={xScale}
                  yScale={scale}
                  chartWidth={width}
                  paneHeight={paneHeight}
                  darkMode={darkMode}
                  selectedAnnotationId={selectedAnnotationId}
                  onAnnotationSelect={onAnnotationSelect}
                  onAnnotationMove={onAnnotationMove}
                  onAnnotationTextEdit={onAnnotationTextEdit}
                  onAnnotationDoubleClick={onAnnotationDoubleClick}
                  timeToIndex={annotationTimeToIndex}
                  indexToTime={annotationIndexToTime}
                  dataLength={compressedTimeData?.indexToRaw.length ?? times.length}
                  compressedTimes={compressedTimeData?.indexToRaw}
                  currentTimeframe={timeframe}
                  animationPhase={animationState?.phase}
                  interactive={interactiveAnnotations && !drawingArmed}
                />
              )}
              {hoverInfo && hoverInfo.lineVisible !== false && Number.isFinite(hoverInfo.y ?? NaN) && (
                <line
                  pointerEvents={passThrough}
                  x1={0}
                  x2={width}
                  y1={hoverInfo.y as number}
                  y2={hoverInfo.y as number}
                  stroke={crosshairColor}
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                />
              )}
              {!pane.hideYAxis && (
                <g className="dwlf-y-axis" transform={`translate(${width - yAxisRoom(tickText, scale.domain)}, 0)`} pointerEvents={passThrough}>
                  {placeYTickLabels(
                    ticks.map((tick, i) => ({ tick, text: tickText[i], y: scale.scale(tick) })),
                    paneHeight,
                    // The time-axis labels are drawn over the foot of the last pane.
                    paneIndex === paneRects.length - 1,
                  ).map(({ tick, text, y: tickY }, index) => (
                    <text
                      key={`${tick}-${index}`}
                      x={0}
                      y={tickY}
                      fill={axisColor}
                      fontSize={11}
                      alignmentBaseline="middle"
                      dominantBaseline="middle"
                    >
                      {text}
                    </text>
                  ))}
                </g>
              )}
              {pane.title && (
                <text x={12} y={14} fill={textColor} fontSize={12} fontWeight={600} pointerEvents={passThrough}>
                  {pane.title}
                </text>
              )}
            </g>
          );
        })}
        {drawing.preview}
        {hover && (
          <g className="dwlf-crosshair" pointerEvents={passThrough}>
            <line
              x1={hover.x}
              x2={hover.x}
              y1={0}
              y2={resolvedHeight}
              stroke={crosshairColor}
              strokeWidth={1.5}
              strokeDasharray="3 3"
            />
          </g>
        )}
        <g className="dwlf-x-axis">
          {placeXTickLabels(
            xTicks.map(tick => ({ tick, x: xScale(tick), text: formatTime(getRawTimeFromValue(tick), specForRender.timeFormatter) })),
            width,
          ).map(({ tick, x, text }) => (
            <text key={`tick-${tick}`} x={x} y={resolvedHeight - 6} fill={axisColor} fontSize={10} textAnchor="middle">
              {text}
            </text>
          ))}
          {hover && showCrosshairTimeLabel && (() => {
            // Drawn after the ticks so it covers the tick under the crosshair; never catches the pointer,
            // so annotations and drag handles under it stay usable.
            const text = formatTime(hover.time, specForRender.timeFormatter);
            const box = crosshairTimeLabelBox(text.length, hover.x, width, resolvedHeight);
            return (
              <g className="dwlf-crosshair-time-label" pointerEvents="none">
                <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={4} ry={4}
                  fill={tooltipBackground} stroke={crosshairColor} strokeWidth={1} />
                <text x={box.x + box.width / 2} y={box.y + box.height / 2} fill={textColor} fontSize={11}
                  textAnchor="middle" alignmentBaseline="middle">
                  {text}
                </text>
              </g>
            );
          })()}
        </g>
        <g className="dwlf-crosshair-labels">
            {/* Crosshair price labels, drawn last: above the crosshair lines and the axis ticks, so nothing runs
                through their text; they never catch the pointer, so what's under them stays usable. */}
            {hover && showCrosshairPriceLabel && paneRects.map(({ pane, y: paneY, height: paneHeight }) => {
              const scale = paneScales[pane.id];
              const hoverInfo = hover.perPane[pane.id];
              if (!scale || pane.hideYAxis || !hoverInfo || hoverInfo.lineVisible === false
                || !Number.isFinite(hoverInfo.y ?? NaN)) {
                return null;
              }
              return (
                <React.Fragment key={`price-label-${pane.id}`}>
                  {(() => {
                    const labelWidth = 72;
                    const labelHeight = 18;
                    const halfHeight = labelHeight / 2;
                    const xRightPadding = 4;
                    const x = Math.max(0, width - labelWidth - xRightPadding);
                    const rawCenterY = hoverInfo.y as number;
                    const clampedCenterY = Math.max(
                      halfHeight + 2,
                      Math.min(paneHeight - halfHeight - 2, rawCenterY),
                    );
                    const yTop = clampedCenterY - halfHeight;
                    const priceAtPointer = scale.invert(clampedCenterY);
                    if (!Number.isFinite(priceAtPointer)) {
                      return null;
                    }
                    const labelText = crosshairText(priceAtPointer as number, scale);
                    return (
                      <g className="dwlf-crosshair-price-label" transform={`translate(0, ${paneY})`} pointerEvents="none">
                        <rect
                          x={x}
                          y={yTop}
                          width={labelWidth}
                          height={labelHeight}
                          rx={4}
                          ry={4}
                          fill={tooltipBackground}
                          stroke={crosshairColor}
                          strokeWidth={1}
                        />
                        <text
                          x={x + labelWidth / 2}
                          y={clampedCenterY}
                          fill={textColor}
                          fontSize={11}
                          textAnchor="middle"
                          alignmentBaseline="middle"
                        >
                          {labelText}
                        </text>
                      </g>
                    );
                  })()}
                </React.Fragment>
              );
            })}
        </g>
        {axisZoomState.controls}
      </svg>
      {hover && showPaneTooltips && paneRects.map(({ pane, y, height: paneHeight }) => {
        const info = hover.perPane[pane.id];
        if (!info) return null;
        return (
          <div
            key={`tooltip-${pane.id}`}
            className="dwlf-pane-tooltip"
            style={{
              top: y,
              left: 0,
              color: textColor,
              borderColor: gridColor,
              backgroundColor: tooltipBackground,
              width: '100%',
            }}
          >
            <div className="dwlf-pane-tooltip__title">
              {pane.title ?? 'Pane'} · {formatTime(hover.time, specForRender.timeFormatter)}
            </div>
            <div className="dwlf-pane-tooltip__content">
              {info.series.map(series => (
                <div key={series.key} className="dwlf-pane-tooltip__row">
                  <span style={{ color: series.color ?? textColor }}>{series.key}</span>
                  <span>{series.display}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
});

export {
  computeSeriesHover as __computeSeriesHoverForTests,
  filterSeriesDataForRange as __filterSeriesDataForRangeForTests,
  remapPositionDatum as __remapPositionDatumForTests,
};
export type { DwlfChartHandle, DWLFChartProps };
export default DWLFChart;
