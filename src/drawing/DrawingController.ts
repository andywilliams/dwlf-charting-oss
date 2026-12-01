import type { DrawingTool } from './registry';
import { farEnough, polylineWithDots, simplifyStroke, smoothPath, type PixelPoint } from './geometry';

/** A point in data coordinates: epoch ms and price. Strokes store these, so they survive zoom, pan and timeframe changes. */
export interface DataPoint {
  time: number;
  price: number;
}

/**
 * What a finished (or, for `onDraftChange`, in-progress) placement gives the host: the tool and
 * its points in data coordinates. The host turns it into an annotation (`annotationFromDraft`, or
 * its own factory), so symbol, styling and persistence stay the host's.
 */
export interface DrawingDraft {
  tool: string;
  points: DataPoint[];
}

/** One pointer sample, in px relative to the chart's SVG. */
export interface DrawingPointerEvent {
  pointerId: number;
  x: number;
  y: number;
  /** 0 = primary (left button, touch contact, pen tip). */
  button: number;
}

export interface DrawingConverter {
  toData(x: number, y: number): DataPoint | null;
  toPixel(point: DataPoint): PixelPoint | null;
  /** Whether a gesture may start here (the price pane); a gesture that starts here may then leave it. Default: anywhere. */
  canStart?(x: number, y: number): boolean;
}

export interface DrawingControllerOptions {
  converter: () => DrawingConverter;
  onCommit: (draft: DrawingDraft) => void;
  /** Samples closer than this to the last kept one are dropped while capturing (default 2px). */
  minSampleDistance?: number;
  /** A press that moves further than this becomes a drag (default 5px). */
  dragThreshold?: number;
  /** RDP tolerance on commit (default 1.25px) and the most points a stroke keeps (default 300). */
  simplifyEpsilon?: number;
  maxStrokePoints?: number;
}

/** What to draw for the placement in progress, in SVG px. */
export type DrawingPreview =
  | { kind: 'stroke'; path: string }
  | { kind: 'points'; line: string; dots: string }
  | null;

type Press = { pointerId: number; start: PixelPoint; startData: DataPoint; dragging: boolean };
type Stroke = { pointerId: number; points: DataPoint[]; last: PixelPoint };

/**
 * The drawing state machine, with no React and no DOM, so it can be tested on plain samples.
 *
 * - A freehand tool draws while pressed: press starts a stroke, moves add samples (thinned to
 *   `minSampleDistance`), release commits it, simplified, and the tool stays armed.
 * - A 1–3 point tool takes a point per click; for 2 or 3 points, press-drag-release places the
 *   first two in one gesture. With the last point placed it commits and starts over, still armed.
 * - A second pointer going down (a pinch) or a cancelled pointer drops the gesture in progress.
 */
export class DrawingController {
  private tool: DrawingTool | null = null;

  private placed: DataPoint[] = [];

  private cursor: DataPoint | null = null;

  private press: Press | null = null;

  private stroke: Stroke | null = null;

  private readonly down = new Set<number>();

  /** The last pointer gesture was the controller's: the click that ends it belongs to the drawing too. */
  private owned = false;

  constructor(private readonly options: DrawingControllerOptions) {}

  setTool(tool: DrawingTool | null): void {
    if (tool?.id === this.tool?.id && tool?.points === this.tool?.points) {
      this.tool = tool;
      return;
    }
    this.tool = tool;
    this.reset();
  }

  /** True while a press or stroke is in progress (the chart pauses its crosshair). */
  get capturing(): boolean {
    return this.press !== null || this.stroke !== null;
  }

  /** The placement in progress for `onDraftChange` (null when none, and always null for a stroke). */
  get draft(): DrawingDraft | null {
    if (!this.tool || this.tool.points === 'freehand') return null;
    const points = [...this.placed];
    // A drag places its first point where it was pressed.
    if (this.press?.dragging && this.placed.length === 0) points.push(this.press.startData);
    if (this.cursor && points.length > 0) points.push(this.cursor);
    return points.length ? { tool: this.tool.id, points } : null;
  }

  /** Drops whatever is in progress; the tool stays armed. */
  reset(): void {
    this.placed = [];
    this.cursor = null;
    this.press = null;
    this.stroke = null;
    this.down.clear();
  }

  /**
   * The click the browser sends after a gesture: true (and consumed) when the gesture was the
   * controller's, so the chart drops it even if the host disarmed the tool on commit in between.
   */
  consumeClick(): boolean {
    const owned = this.owned;
    this.owned = false;
    return owned;
  }

  /** Escape: drops a placement in progress (`cancelled`), or with none asks to disarm (`exit`). */
  escape(): 'cancelled' | 'exit' {
    if (this.capturing || this.draft) {
      this.reset();
      return 'cancelled';
    }
    return 'exit';
  }

  /** Returns true when the event is the controller's (the chart then captures the pointer and stops pan). */
  pointerDown(e: DrawingPointerEvent): boolean {
    const handled = this.startGesture(e);
    // A second finger joins a gesture already owned; any other press not handled is the host's.
    if (handled) this.owned = true;
    else if (this.down.size === 0) this.owned = false;
    return handled;
  }

  private startGesture(e: DrawingPointerEvent): boolean {
    if (!this.tool || e.button !== 0) return false;
    if (this.down.size === 0 && this.options.converter().canStart?.(e.x, e.y) === false) return false;
    this.down.add(e.pointerId);
    if (this.down.size > 1) {
      // A second finger: a pinch, not a drawing. Drop the gesture; the placed points stay.
      this.press = null;
      this.stroke = null;
      return true;
    }
    const data = this.options.converter().toData(e.x, e.y);
    if (!data) return false;
    const at = { x: e.x, y: e.y };
    if (this.tool.points === 'freehand') {
      this.stroke = { pointerId: e.pointerId, points: [data], last: at };
    } else {
      this.press = { pointerId: e.pointerId, start: at, startData: data, dragging: false };
      this.cursor = data;
    }
    return true;
  }

  /** `samples` are the coalesced events behind this one, oldest first (or just the event). Returns true when the preview changed. */
  pointerMove(e: DrawingPointerEvent, samples: readonly DrawingPointerEvent[] = [e]): boolean {
    if (!this.tool) return false;
    const { converter, minSampleDistance = 2, dragThreshold = 5 } = this.options;
    if (this.stroke) {
      if (e.pointerId !== this.stroke.pointerId) return false;
      let changed = false;
      const convert = converter();
      for (const sample of samples) {
        const at = { x: sample.x, y: sample.y };
        if (!farEnough(this.stroke.last, at, minSampleDistance)) continue;
        const data = convert.toData(at.x, at.y);
        if (!data) continue;
        this.stroke.points.push(data);
        this.stroke.last = at;
        changed = true;
      }
      return changed;
    }
    if (this.press && e.pointerId !== this.press.pointerId) return false;
    if (this.press && !this.press.dragging && this.placed.length === 0 && this.tool.points !== 1
      && farEnough(this.press.start, { x: e.x, y: e.y }, dragThreshold)) {
      this.press.dragging = true;
    }
    // Hovering with nothing placed shows nothing: the crosshair already marks the spot.
    if (!this.press && this.placed.length === 0) return false;
    const data = converter().toData(e.x, e.y);
    if (!data) return false;
    this.cursor = data;
    return true;
  }

  pointerUp(e: DrawingPointerEvent): boolean {
    this.down.delete(e.pointerId);
    if (!this.tool) return false;
    if (this.stroke) {
      if (e.pointerId !== this.stroke.pointerId) return false;
      this.pointerMove(e);
      const { points } = this.stroke;
      this.stroke = null;
      if (points.length >= 2) this.commit(this.simplify(points));
      return true;
    }
    if (!this.press || e.pointerId !== this.press.pointerId) return false;
    const press = this.press;
    this.press = null;
    const data = this.options.converter().toData(e.x, e.y) ?? this.cursor ?? press.startData;
    if (press.dragging) this.placed = [press.startData, data];
    else this.placed.push(data);
    this.cursor = data;
    const needed = this.tool.points as number;
    if (this.placed.length >= needed) {
      const points = this.placed.slice(0, needed);
      this.placed = [];
      this.cursor = null;
      this.commit(points);
    }
    return true;
  }

  /** The browser took the pointer (a scroll, a lost capture): drop that gesture, keep placed points. */
  pointerCancel(e: DrawingPointerEvent): boolean {
    this.down.delete(e.pointerId);
    const mine = this.stroke?.pointerId === e.pointerId || this.press?.pointerId === e.pointerId;
    if (this.stroke?.pointerId === e.pointerId) this.stroke = null;
    if (this.press?.pointerId === e.pointerId) this.press = null;
    return mine;
  }

  preview(): DrawingPreview {
    if (!this.tool) return null;
    const convert = this.options.converter();
    const toPixels = (points: readonly DataPoint[]): PixelPoint[] =>
      points.map((p) => convert.toPixel(p)).filter((p): p is PixelPoint => p !== null);
    if (this.stroke) return { kind: 'stroke', path: smoothPath(toPixels(this.stroke.points)) };
    const draft = this.draft;
    if (!draft) return null;
    return { kind: 'points', ...polylineWithDots(toPixels(draft.points)) };
  }

  private simplify(points: DataPoint[]): DataPoint[] {
    const convert = this.options.converter();
    const pixels = points.map((p) => convert.toPixel(p));
    if (pixels.some((p) => p === null)) return points;
    const kept = simplifyStroke(pixels as PixelPoint[], { epsilon: this.options.simplifyEpsilon, maxPoints: this.options.maxStrokePoints });
    return kept.map((i) => points[i]);
  }

  private commit(points: DataPoint[]): void {
    if (!this.tool) return;
    this.options.onCommit({ tool: this.tool.id, points });
  }
}
