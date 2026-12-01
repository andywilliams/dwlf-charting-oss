import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { DrawingController, type DrawingConverter, type DrawingDraft, type DrawingPointerEvent } from './DrawingController';
import type { DrawingTool } from './registry';

export interface UseDrawingModeOptions {
  /** The armed tool, or null. */
  tool: DrawingTool | null;
  /** Pixel ↔ data conversion for the current scales; read at each event, so a pan mid-placement is followed. */
  converter: DrawingConverter;
  svgRef: React.RefObject<SVGSVGElement | null>;
  onCommit?: (draft: DrawingDraft) => void;
  onDraftChange?: (draft: DrawingDraft | null) => void;
  /** Escape with nothing in progress: the host should disarm the tool. */
  onExit?: () => void;
  color: string;
  lineWidth: number;
}

const isEditable = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
};

/**
 * React glue for `DrawingController` (DWLF-997/998): pointer events with capture, Escape, and a
 * preview drawn outside React. During a gesture nothing calls setState: points live in the
 * controller and once per animation frame the preview paths get a new `d`, so neither the chart nor
 * the host re-renders until the commit.
 */
export const useDrawingMode = ({ tool, converter, svgRef, onCommit, onDraftChange, onExit, color, lineWidth }: UseDrawingModeOptions) => {
  const converterRef = useRef(converter);
  converterRef.current = converter;
  const callbacks = useRef({ onCommit, onDraftChange, onExit });
  callbacks.current = { onCommit, onDraftChange, onExit };

  const controller = useMemo(() => new DrawingController({
    converter: () => converterRef.current,
    onCommit: (draft) => callbacks.current.onCommit?.(draft),
  }), []);

  const strokeRef = useRef<SVGPathElement | null>(null);
  const lineRef = useRef<SVGPathElement | null>(null);
  const dotsRef = useRef<SVGPathElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const draftKeyRef = useRef('');
  const rectRef = useRef<DOMRect | null>(null);

  const paint = useCallback(() => {
    frameRef.current = null;
    const preview = controller.preview();
    strokeRef.current?.setAttribute('d', preview?.kind === 'stroke' ? preview.path : '');
    lineRef.current?.setAttribute('d', preview?.kind === 'points' ? preview.line : '');
    dotsRef.current?.setAttribute('d', preview?.kind === 'points' ? preview.dots : '');
    const draft = controller.draft;
    const key = draft ? JSON.stringify(draft) : '';
    if (key !== draftKeyRef.current) {
      draftKeyRef.current = key;
      callbacks.current.onDraftChange?.(draft);
    }
  }, [controller]);

  const schedule = useCallback(() => {
    if (frameRef.current !== null) return;
    if (typeof requestAnimationFrame === 'function') frameRef.current = requestAnimationFrame(paint);
    else paint();
  }, [paint]);

  useEffect(() => {
    controller.setTool(tool);
    schedule();
  }, [controller, tool, schedule]);

  // The scales moved (a wheel zoom mid-placement, new bars): redraw the preview where its data points now sit.
  useEffect(() => { schedule(); }, [converter, schedule]);

  useEffect(() => () => {
    if (frameRef.current !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameRef.current);
  }, []);

  useEffect(() => {
    if (!tool || typeof window === 'undefined') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isEditable(event.target)) return;
      if (controller.escape() === 'cancelled') schedule();
      else callbacks.current.onExit?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, controller, schedule]);

  const toEvent = (e: { pointerId: number; clientX: number; clientY: number; button: number }, rect: DOMRect): DrawingPointerEvent => ({
    pointerId: e.pointerId,
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
    button: e.button,
  });

  const onPointerDown = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    rectRef.current = svgRef.current.getBoundingClientRect();
    // Called with no tool too, so a press that is not a drawing clears the click ownership.
    if (!controller.pointerDown(toEvent(e, rectRef.current))) return;
    // No mouse events follow (so pan never starts) and the stroke keeps coming outside the chart.
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // A pointer the browser no longer counts as active (a synthetic event): draw without capture.
    }
    schedule();
  }, [tool, svgRef, controller, schedule]);

  const onPointerMove = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!tool || !svgRef.current) return;
    const rect = controller.capturing && rectRef.current ? rectRef.current : svgRef.current.getBoundingClientRect();
    const native = e.nativeEvent as PointerEvent;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const samples = (coalesced.length ? coalesced : [native]).map((sample) => toEvent(sample, rect));
    if (controller.pointerMove(toEvent(e, rect), samples)) schedule();
  }, [tool, svgRef, controller, schedule]);

  const onPointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!tool) return;
    const rect = rectRef.current ?? svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (controller.pointerUp(toEvent(e, rect))) schedule();
  }, [tool, svgRef, controller, schedule]);

  const onPointerCancel = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    const rect = rectRef.current ?? svgRef.current?.getBoundingClientRect();
    if (rect && controller.pointerCancel(toEvent(e, rect))) schedule();
  }, [svgRef, controller, schedule]);

  const preview = tool ? (
    <g className="dwlf-drawing-preview" pointerEvents="none">
      <path ref={lineRef} fill="none" stroke={color} strokeWidth={Math.max(1, lineWidth * 0.75)} strokeDasharray="4 3" />
      <path ref={dotsRef} fill={color} stroke="none" />
      <path ref={strokeRef} fill="none" stroke={color} strokeWidth={lineWidth} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  ) : null;

  return {
    armed: tool !== null,
    isCapturing: () => controller.capturing,
    /** True (once) for the click that ends a drawing gesture: the chart drops it. */
    consumeClick: () => controller.consumeClick(),
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
    preview,
  };
};
