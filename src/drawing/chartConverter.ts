import { findClosestTime, resolveFractionalIndex, timeAtFractionalIndex } from '../charting/scales';
import type { DrawingConverter } from './DrawingController';
import type { DrawingTool } from './registry';

/** Whether drawn points snap to a candle's time: as asked, else point tools do (their labels show a bar's time) and freehand doesn't. */
export const drawingSnaps = (tool: DrawingTool | null, snapToCandles: boolean | undefined): boolean =>
  snapToCandles ?? tool?.points !== 'freehand';

export interface ChartConverterInput {
  /** The price pane's rectangle in SVG px, or undefined when the chart has none. */
  pane: { y: number; height: number } | undefined;
  /** The price pane's y scale. */
  scale: { scale(value: number): number; invert(y: number): number } | undefined;
  /** The chart's x scale: time, or (with compressGaps) index. */
  xScale: ((value: number) => number) & { invert(x: number): number | Date };
  /** With compressGaps: the bars' times, the x scale being their index. */
  indexToRaw?: number[];
  /** Without compressGaps: the bar times, for snapping. */
  times: number[];
  snap: boolean;
}

/**
 * Pixel ↔ data for drawing on the price pane (DWLF-997/998). A gesture may start only inside the
 * pane; once started, points follow the pointer with price held to the pane's height. Time is
 * continuous (a fractional index under compressGaps) unless `snap`.
 */
export const chartDrawingConverter = ({ pane, scale, xScale, indexToRaw, times, snap }: ChartConverterInput): DrawingConverter => ({
  canStart: (_x, y) => Boolean(pane && scale && y >= pane.y && y <= pane.y + pane.height),
  toData: (x, y) => {
    if (!pane || !scale) return null;
    const price = scale.invert(Math.max(0, Math.min(pane.height, y - pane.y)));
    const inverted = xScale.invert(x);
    const value = inverted instanceof Date ? inverted.valueOf() : Number(inverted);
    if (!Number.isFinite(price) || !Number.isFinite(value)) return null;
    let time: number | undefined;
    if (indexToRaw) {
      time = snap
        ? indexToRaw[Math.max(0, Math.min(indexToRaw.length - 1, Math.round(value)))]
        : timeAtFractionalIndex(indexToRaw, value);
    } else {
      time = snap ? findClosestTime(times, value) : value;
    }
    return time !== undefined && Number.isFinite(time) ? { time: Math.round(time), price } : null;
  },
  toPixel: ({ time, price }) => {
    if (!pane || !scale) return null;
    const xValue = indexToRaw ? resolveFractionalIndex(indexToRaw, time) : time;
    if (xValue === undefined) return null;
    const x = xScale(xValue);
    const y = pane.y + scale.scale(price);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  },
});
