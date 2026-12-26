import React, { useCallback, useEffect, useRef } from 'react';
import type { BosLineAnnotation, PaneComputedScale, XScale } from '../../charting/types';
import { LINE_STYLE_MAP, findClosestIndex } from './annotationUtils';
import { formatPriceLabel } from '../../utils/priceText';
import { type PixelRect } from './zoneRects';
import { bosGeometry, labelLayout, placementFor, type BosLabelPlacement } from './bosLabels';
import useAnnotationDrag from './useAnnotationDrag';
import { DRAG_HANDLE_SIZE, HANDLE_EDGE_OFFSET } from './annotationConstants';
import { DragHandle, LineHitArea, SelectionGlow } from './primitives';

export interface BosLineAnnotationViewProps {
  annotation: BosLineAnnotation;
  xScale: XScale;
  yScale: PaneComputedScale;
  chartWidth: number;
  paneHeight: number;
  darkMode?: boolean;
  selected?: boolean;
  onSelect?: (id: string | null) => void;
  onDoubleClick?: (id: string) => void;
  onMove?: (id: string, newPrice: number) => void;
  /** Convert raw timestamp to index when compressGaps is enabled */
  timeToIndex?: (time: number) => number | undefined;
  /** Number of data points */
  dataLength?: number;
  /** Pre-computed compressed times array */
  compressedTimes?: number[];
  /** The zone boxes drawn on the pane, in pixels: an `auto` label is placed clear of them. */
  avoidRects?: PixelRect[];
  /**
   * An `auto` label's placement already worked out by the layer, clear of the zones and of the other
   * BOS lines and their labels (`resolveBosLabels`). Without it the view resolves `auto` itself
   * against `avoidRects`.
   */
  resolvedPlacement?: BosLabelPlacement;
}

/** Default colors based on direction */
const DIRECTION_COLORS = {
  bullish: '#22c55e',
  bearish: '#ef4444',
};

/** Get color based on direction or use provided color */
const getColor = (annotation: BosLineAnnotation): string => {
  return annotation.color || DIRECTION_COLORS[annotation.direction];
};

/** Get line style based on BOS type */
const getLineStyle = (annotation: BosLineAnnotation): string | undefined => {
  if (annotation.bosType === 'ChoCH') return LINE_STYLE_MAP.dashed;
  return LINE_STYLE_MAP[annotation.lineStyle];
};

const BosLineAnnotationView: React.FC<BosLineAnnotationViewProps> = ({
  annotation,
  xScale,
  yScale,
  chartWidth,
  paneHeight,
  darkMode = false,
  selected = false,
  onSelect,
  onDoubleClick,
  onMove,
  timeToIndex,
  dataLength = 0,
  compressedTimes,
  avoidRects = [],
  resolvedPlacement,
}) => {
  const dragStartY = useRef<number>(0);
  const dragStartPrice = useRef<number>(0);
  const yScaleRef = useRef(yScale);

  useEffect(() => {
    yScaleRef.current = yScale;
  }, [yScale]);

  // All hooks must be called before any conditional returns (Rules of Hooks)
  const handleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect?.(annotation.id);
  }, [annotation.id, onSelect]);

  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onDoubleClick?.(annotation.id);
  }, [annotation.id, onDoubleClick]);

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    dragStartY.current = e.clientY;
    dragStartPrice.current = annotation.price;
  }, [annotation.price]);

  const handleDragMove = useCallback((moveEvent: MouseEvent) => {
    const deltaY = moveEvent.clientY - dragStartY.current;
    const scale = yScaleRef.current;
    const newPrice = scale.invert(scale.scale(dragStartPrice.current) + deltaY);
    if (Number.isFinite(newPrice)) {
      onMove?.(annotation.id, newPrice);
    }
  }, [annotation.id, onMove]);

  const { isDragging, handleMouseDown } = useAnnotationDrag({
    onDragStart: handleDragStart,
    onDragMove: handleDragMove,
  });

  const y = yScale.scale(annotation.price);

  // Don't render if y is not a valid finite number or outside visible area
  if (!Number.isFinite(y) || y < -20 || y > paneHeight + 20) return null;

  const color = getColor(annotation);
  const strokeDasharray = getLineStyle(annotation);
  const geometry = bosGeometry(annotation, { xScale, yScale, chartWidth, timeToIndex, compressedTimes });
  const { lineStartX, lineEndX, hasSegment, priceBadge, besideEndGap } = geometry;
  const priceLabelText = formatPriceLabel(annotation.price);
  const placement = resolvedPlacement ?? placementFor(annotation, geometry, avoidRects, { width: chartWidth, height: paneHeight });
  const label = labelLayout(placement, geometry.text, y, lineStartX, lineEndX, besideEndGap);
  const typeLabelText = geometry.text;

  // For unconfirmed BOS, use dashed style to indicate pending
  const lineStyle = annotation.confirmed ? strokeDasharray : LINE_STYLE_MAP.dashed;
  // For unconfirmed, reduce opacity
  const lineOpacity = annotation.strokeOpacity ?? (annotation.confirmed ? 1 : 0.5);
  // The price badge fades only when the host fades the line; a pending line's badge stays as it always was.
  const badgeOpacity = annotation.strokeOpacity ?? 1;

  return (
    <g 
      className="bos-line-annotation"
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      style={{ cursor: isDragging ? 'grabbing' : 'pointer' }}
    >
      {selected && (
        <SelectionGlow
          x1={lineStartX}
          x2={lineEndX}
          y1={y}
          y2={y}
          lineWidth={annotation.lineWidth}
          darkMode={darkMode}
        />
      )}

      <LineHitArea x1={lineStartX} x2={lineEndX} y1={y} y2={y} />

      {/* Main line */}
      <line
        x1={lineStartX}
        x2={lineEndX}
        y1={y}
        y2={y}
        stroke={color}
        strokeWidth={annotation.lineWidth}
        strokeDasharray={lineStyle}
        strokeLinecap="round"
        opacity={lineOpacity}
      />

      {/* Type label (BOS/ChoCH) — subtle line-coloured text beside the line, at the
          placement asked for (default: above it, at the break end of a segment). */}
      {annotation.showLabel && (
        <text
          x={label.x}
          y={label.y}
          dominantBaseline={label.baseline}
          textAnchor={label.anchor}
          fontSize={10}
          fill={color}
          fontWeight={600}
          // With a halo, only the text dims on a pending break: the halo stays whole, or what is behind shows through it.
          {...(annotation.labelHalo
            ? { fillOpacity: lineOpacity, stroke: annotation.labelHalo, strokeWidth: 3, strokeLinejoin: 'round' as const, paintOrder: 'stroke' }
            : { opacity: lineOpacity })}
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          {typeLabelText}
        </text>
      )}

      {/* Price label badge — sits at the segment end when bounded, else the
          chart's right edge (legacy full-width line). */}
      {annotation.showPrice && (
        <g>
          <rect
            x={priceBadge.left}
            y={priceBadge.top}
            width={priceBadge.right - priceBadge.left}
            height={priceBadge.bottom - priceBadge.top}
            fill={color}
            fillOpacity={0.9 * badgeOpacity}
            rx={4}
          />
          <text
            x={(priceBadge.left + priceBadge.right) / 2}
            y={y}
            dy="0.35em"
            textAnchor="middle"
            fontSize={11}
            fill="white"
            fillOpacity={badgeOpacity}
            fontWeight={500}
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {priceLabelText}
          </text>
        </g>
      )}

      {selected && (
        <DragHandle
          cx={lineStartX + HANDLE_EDGE_OFFSET + DRAG_HANDLE_SIZE / 2}
          cy={y}
          axis="horizontal"
          accentColor={color}
          darkMode={darkMode}
          onMouseDown={handleMouseDown}
        />
      )}
    </g>
  );
};

export default BosLineAnnotationView;