import type { Annotation } from '../charting/types';
import {
  createArrowAnnotation,
  createBrushAnnotation,
  createChannelAnnotation,
  createCrossLineAnnotation,
  createEmojiAnnotation,
  createFibExtensionAnnotation,
  createFibRetracementAnnotation,
  createHLineAnnotation,
  createMeasureAnnotation,
  createPitchforkAnnotation,
  createRayAnnotation,
  createRectangleAnnotation,
  createTextAnnotation,
  createTimeRangeAnnotation,
  createTrendLineAnnotation,
  createVLineAnnotation,
  createAlertLineAnnotation,
} from '../components/overlays/AnnotationLayer';
import type { DrawingDraft } from './DrawingController';

export interface AnnotationFromDraftContext {
  symbol: string;
  timeframe: string;
  /** Stroke colour and width, where the tool has them (the factories' defaults otherwise). */
  color?: string;
  lineWidth?: number;
  /** The text tool's text (default 'Text'), an arrow's callout (default none) and the emoji tool's emoji (default '📌'). */
  text?: string;
  emoji?: string;
}

/**
 * A finished draft as an annotation, for the library's own tools, using the same factories a host
 * would. Returns null for a tool it has no factory for (positions, a host's own tools): the host
 * builds those itself from `draft.points`. A two-point channel opens half its rise wide, as retail's does.
 */
export const annotationFromDraft = (draft: DrawingDraft, context: AnnotationFromDraftContext): Annotation | null => {
  const { symbol, timeframe, color, lineWidth } = context;
  const style = { ...(color ? { color } : {}), ...(lineWidth ? { lineWidth } : {}) };
  const [a, b, c] = draft.points;
  if (!a) return null;
  switch (draft.tool) {
    case 'hline': return createHLineAnnotation(symbol, timeframe, a.price, style);
    case 'vline': return createVLineAnnotation(symbol, timeframe, a.time, style);
    case 'crossline': return createCrossLineAnnotation(symbol, timeframe, a.time, a.price, style);
    case 'alert_line': return createAlertLineAnnotation(symbol, timeframe, a.price, style);
    case 'text': return createTextAnnotation(symbol, timeframe, a.time, a.price, context.text ?? 'Text', color ? { color } : {});
    case 'emoji': return createEmojiAnnotation(symbol, timeframe, a.time, a.price, context.emoji ?? '📌');
    case 'brush': return draft.points.length >= 2
      ? createBrushAnnotation(symbol, timeframe, draft.points.map((p) => ({ t: p.time, v: p.price })), style)
      : null;
    default: break;
  }
  if (!b) return null;
  switch (draft.tool) {
    case 'trendline': return createTrendLineAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, style);
    case 'ray': return createRayAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, style);
    case 'rectangle': return createRectangleAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, style);
    case 'timerange': return createTimeRangeAnnotation(symbol, timeframe, Math.min(a.time, b.time), Math.max(a.time, b.time), style);
    case 'arrow': return createArrowAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, context.text ?? '', style);
    case 'channel': return createChannelAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, Math.abs(b.price - a.price) * 0.5 || Math.abs(a.price) * 0.02, style);
    case 'fibRetracement': return createFibRetracementAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, style);
    case 'measure': return createMeasureAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, style);
    default: break;
  }
  if (!c) return null;
  switch (draft.tool) {
    case 'pitchfork': return createPitchforkAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, c.time, c.price, style);
    case 'fib_extension': return createFibExtensionAnnotation(symbol, timeframe, a.time, a.price, b.time, b.price, c.time, c.price, style);
    default: return null;
  }
};
