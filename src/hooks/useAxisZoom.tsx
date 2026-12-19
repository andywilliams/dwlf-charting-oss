import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PaneComputedScale } from '../charting/types';
import {
  AXIS_DRAG_THRESHOLD_PX,
  axisStrips,
  isDoubleTap,
  priceDragDomain,
  timeDragWindow,
  type AxisStrip,
  type Domain,
  type StripLayoutPane,
  type Tap,
} from '../utils/axisZoom';

/** Which parts of axis drag zoom are on. `true` turns them all on. */
export interface AxisZoomOptions {
  /**
   * Drag the price axis (right edge of each pane) to stretch or squeeze prices; double-click it to return to auto.
   * A list of pane ids limits it to those panes, e.g. to keep a 0–100 oscillator pinned.
   */
  price?: boolean | readonly string[];
  /** Drag the time axis (foot of the chart) to zoom time, the latest bar staying put; double-click it to reset. */
  time?: boolean;
  /** The corner buttons: A (auto price) and ⟲ (reset the whole view, shown when the view has changed). */
  controls?: boolean;
  /**
   * A plot pan may drag the latest bar most of the way across, leaving blank dated space on the right (TradingView);
   * hovering there shows no values for series that have ended. Off, a pan stops at `extraRightSlots` as without
   * axis zoom.
   */
  futurePan?: boolean;
}

export interface ResolvedAxisZoom {
  price: boolean | readonly string[];
  time: boolean;
  controls: boolean;
  futurePan: boolean;
}

/** The prop as the chart uses it: null when off. */
export function resolveAxisZoom(prop: boolean | AxisZoomOptions | undefined): ResolvedAxisZoom | null {
  if (!prop) return null;
  const options = prop === true ? {} : prop;
  const resolved: ResolvedAxisZoom = {
    price: options.price ?? true,
    time: options.time ?? true,
    controls: options.controls ?? true,
    futurePan: options.futurePan ?? true,
  };
  const anyPrice = Array.isArray(resolved.price) ? resolved.price.length > 0 : Boolean(resolved.price);
  // futurePan rides along with the axis parts; with all of those off, axis zoom is off (as before futurePan).
  return anyPrice || resolved.time || resolved.controls ? resolved : null;
}

/**
 * What `onAxisZoomChange` reports: each pane on a manual price scale with its domain `[min, max]` (a pane on auto is
 * absent), and whether time shows its default window.
 */
export interface AxisZoomState {
  priceDomains: Record<string, [number, number]>;
  timeDefault: boolean;
}

export type ManualDomains = Record<string, Domain>;

type Drag =
  | { kind: 'price'; pointerId: number; paneId: string; start: number; moved: boolean; domain0: Domain; autoDomain: Domain; type: 'linear' | 'log'; paneHeight: number }
  | { kind: 'time'; pointerId: number; start: number; moved: boolean; window0: { start: number; end: number }; plotWidth: number; maxCount: number };

export interface UseAxisZoomInput {
  options: ResolvedAxisZoom | null;
  width: number;
  height: number;
  panes: StripLayoutPane[];
  paneScales: Record<string, PaneComputedScale>;
  /** The pane's auto-scaled domain over the bars on screen, the reference for how far a drag may stretch. */
  autoDomain: (paneId: string) => Domain | null;
  manualDomains: ManualDomains;
  setManualDomains: React.Dispatch<React.SetStateAction<ManualDomains>>;
  timeWindow: { start: number; end: number };
  /** The widest the time window can be: bars plus the default blank slots. */
  maxTimeCount: number;
  timeDefault: boolean;
  setTimeWindow: (start: number, end: number) => void;
  resetTime: () => void;
  /** Time and every pane's prices back to default (⟲). */
  resetView: () => void;
  /** The pointer is over an axis or the controls with no button down: the chart drops its crosshair there. */
  onHoverAxis?: () => void;
  colors: { axis: string; background: string; border: string; accent: string };
}

const isCoarsePointer = () => (
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
);

// A press handled here never reaches the svg: no pan, no drawing, no crosshair click or series click.
const stop = (event: React.SyntheticEvent) => event.stopPropagation();

/**
 * TradingView-style axis drag zoom (DWLF-1090). Owns the gestures on the axis strips and the corner controls; the
 * manual price domains live in the chart, which feeds them to `buildPaneScales`.
 */
export function useAxisZoom(input: UseAxisZoomInput) {
  const { options, width, height, panes, colors } = input;
  const [coarse] = useState(isCoarsePointer);
  const latest = useRef(input);
  latest.current = input;

  const strips = useMemo<AxisStrip[]>(() => (options ? axisStrips({
    width,
    height,
    panes,
    price: options.price,
    time: options.time,
    controls: options.controls,
    coarse,
  }) : []), [options, width, height, panes, coarse]);

  const dragRef = useRef<Drag | null>(null);
  const lastTapRef = useRef<(Tap & { key: string }) | null>(null);
  const frameRef = useRef<number | null>(null);
  const pendingRef = useRef<(() => void) | null>(null);

  const flush = useCallback(() => {
    frameRef.current = null;
    const apply = pendingRef.current;
    pendingRef.current = null;
    apply?.();
  }, []);

  // One update per animation frame: a fast drag over thousands of bars would otherwise re-render per event.
  const schedule = useCallback((apply: () => void) => {
    pendingRef.current = apply;
    if (frameRef.current !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      frameRef.current = requestAnimationFrame(flush);
    } else {
      flush();
    }
  }, [flush]);

  useEffect(() => () => {
    if (frameRef.current !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameRef.current);
  }, []);

  const setPriceAuto = useCallback((paneId?: string) => {
    latest.current.setManualDomains((current) => {
      if (paneId === undefined) return Object.keys(current).length ? {} : current;
      if (!(paneId in current)) return current;
      const { [paneId]: _dropped, ...rest } = current;
      return rest;
    });
  }, []);

  const resetAll = useCallback(() => latest.current.resetView(), []);

  const resetStrip = useCallback((strip: AxisStrip) => {
    if (strip.kind === 'price') setPriceAuto(strip.paneId);
    else if (strip.kind === 'time') latest.current.resetTime();
  }, [setPriceAuto]);

  const onPointerDown = useCallback((strip: AxisStrip, event: React.PointerEvent<SVGElement>) => {
    event.stopPropagation();
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // No mouse events follow, so the chart's pan never starts under an axis drag.
    event.preventDefault();
    const key = strip.kind === 'price' ? `price:${strip.paneId}` : strip.kind;
    const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY, key };
    const previous = lastTapRef.current;
    if (previous && previous.key === key && isDoubleTap(previous, tap)) {
      lastTapRef.current = null;
      dragRef.current = null;
      resetStrip(strip);
      return;
    }
    lastTapRef.current = tap;

    const current = latest.current;
    let drag: Drag | null = null;
    if (strip.kind === 'price') {
      const scale = current.paneScales[strip.paneId];
      const autoDomain = current.autoDomain(strip.paneId);
      const pane = current.panes.find((p) => p.id === strip.paneId);
      if (scale && autoDomain && pane) {
        drag = {
          kind: 'price',
          pointerId: event.pointerId,
          paneId: strip.paneId,
          start: event.clientY,
          moved: false,
          domain0: [scale.domain[0], scale.domain[1]],
          autoDomain,
          type: scale.type === 'log' ? 'log' : 'linear',
          paneHeight: pane.height,
        };
      }
    } else if (strip.kind === 'time') {
      drag = {
        kind: 'time',
        pointerId: event.pointerId,
        start: event.clientX,
        moved: false,
        window0: { ...current.timeWindow },
        plotWidth: current.width,
        maxCount: current.maxTimeCount,
      };
    }
    dragRef.current = drag;
    if (!drag) return;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A pointer the browser no longer counts as active (a synthetic event): drag without capture.
    }
  }, [resetStrip]);

  const onPointerMove = useCallback((event: React.PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const travel = drag.kind === 'price' ? event.clientY - drag.start : event.clientX - drag.start;
    if (!drag.moved) {
      if (Math.abs(travel) < AXIS_DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      // A drag is not the first press of a double-click.
      lastTapRef.current = null;
    }
    if (drag.kind === 'price') {
      const domain = priceDragDomain({ domain0: drag.domain0, autoDomain: drag.autoDomain, type: drag.type, dy: travel, paneHeight: drag.paneHeight });
      schedule(() => latest.current.setManualDomains((current) => ({ ...current, [drag.paneId]: domain })));
    } else {
      const next = timeDragWindow({ window0: drag.window0, dx: travel, plotWidth: drag.plotWidth, maxCount: drag.maxCount });
      schedule(() => latest.current.setTimeWindow(next.start, next.end));
    }
  }, [schedule]);

  const onPointerEnd = useCallback((event: React.PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    if (frameRef.current !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameRef.current);
    flush();
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Already released.
    }
  }, [flush]);

  // Hovering an axis hides the crosshair (its labels would sit over the controls). A plot pan that strays over an
  // axis (a button down) still reaches the chart, so the pan carries on.
  const onMouseMove = (event: React.MouseEvent<SVGElement>) => {
    if (event.buttons !== 0) return;
    event.stopPropagation();
    latest.current.onHoverAxis?.();
  };

  const stripProps = (strip: AxisStrip) => ({
    onMouseMove,
    onPointerDown: (event: React.PointerEvent<SVGElement>) => onPointerDown(strip, event),
    onPointerMove,
    onPointerUp: onPointerEnd,
    onPointerCancel: onPointerEnd,
    // No mouseup stop: a press that starts here suppresses its own mouse events, so any mouseup seen here ends a plot
    // pan released over the axis, which the chart must hear or the pan sticks.
    onMouseDown: stop,
    onClick: stop,
    onDoubleClick: stop,
  });

  /** The strips that sit in one pane, in that pane's coordinates (the chart draws them under its annotations). */
  const renderPaneStrips = (paneId: string, paneY: number, lastPane: boolean) => strips
    .filter((strip) => (strip.kind === 'price' ? strip.paneId === paneId : strip.kind === 'time' && lastPane))
    .map((strip) => (
      <rect
        key={strip.kind === 'price' ? `axis-zoom-price-${strip.paneId}` : 'axis-zoom-time'}
        className={`dwlf-axis-zoom-strip dwlf-axis-zoom-strip--${strip.kind}`}
        data-axis={strip.kind}
        x={strip.x}
        y={strip.y - paneY}
        width={strip.width}
        height={strip.height}
        fill="transparent"
        pointerEvents="all"
        style={{ cursor: strip.kind === 'price' ? 'ns-resize' : 'ew-resize', touchAction: 'none' }}
        {...stripProps(strip)}
      />
    ));

  const anyManual = Object.keys(input.manualDomains).length > 0;
  const corner = strips.find((strip) => strip.kind === 'corner');

  const button = (key: string, x: number, label: string, title: string, lit: boolean, onPress: () => void) => (
    <g
      key={key}
      className={`dwlf-axis-zoom-button dwlf-axis-zoom-button--${key}`}
      data-active={lit ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      aria-label={title}
      aria-pressed={key === 'auto' ? lit : undefined}
      style={{ cursor: 'pointer' }}
      onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); }}
      onMouseDown={stop}
      onMouseMove={onMouseMove}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
      onDoubleClick={stop}
      onClick={(event) => { event.stopPropagation(); onPress(); }}
    >
      <title>{title}</title>
      <rect x={x} y={corner!.y + 2} width={22} height={corner!.height - 4} rx={4} ry={4}
        fill={lit ? colors.accent : colors.background} stroke={lit ? colors.accent : colors.border} strokeWidth={1} />
      <text x={x + 11} y={corner!.y + corner!.height / 2 + 0.5} fontSize={label === 'A' ? 11 : 14} fontWeight={600} textAnchor="middle"
        dominantBaseline="middle" fill={lit ? '#ffffff' : colors.axis} pointerEvents="none">
        {label}
      </text>
    </g>
  );

  const controls = options?.controls && corner ? (
    <g className="dwlf-axis-zoom-controls">
      <rect x={corner.x} y={corner.y} width={corner.width} height={corner.height} fill="transparent" pointerEvents="all"
        onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); }} onMouseDown={stop} onMouseMove={onMouseMove} onClick={stop} onDoubleClick={stop} />
      {(Array.isArray(options.price) ? options.price.length > 0 : options.price) && button('auto', corner.x + corner.width - 50, 'A', anyManual ? 'Auto-scale prices' : 'Prices auto-scale', anyManual, () => setPriceAuto())}
      {(anyManual || !input.timeDefault) && button('reset', corner.x + corner.width - 26, '⟲', 'Reset chart view', false, resetAll)}
    </g>
  ) : null;

  return {
    renderPaneStrips,
    controls,
    setPriceAuto,
  };
}
