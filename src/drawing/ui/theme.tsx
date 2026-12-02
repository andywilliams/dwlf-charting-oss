import React from 'react';
import { resolveSurfaceColors, type ChartPaletteConfig } from '../../charting/surface';

/** The colours the palette and toolbar draw with, from the chart's own `palette` prop and mode. */
export interface ToolsTheme {
  background: string;
  /** The chart's own (opaque) background: a docked toolbar covers the axis, so it must not show it through. */
  solidBackground: string;
  text: string;
  border: string;
  accent: string;
  /** The accent, faint: the armed tool's background. */
  accentSoft: string;
}

export const resolveToolsTheme = (darkMode: boolean, palette?: ChartPaletteConfig, accentColor?: string): ToolsTheme => {
  // The chart's own surface colours (one resolver), so the toolbar matches the chart and its defaults.
  const surface = resolveSurfaceColors(darkMode, palette);
  const accent = accentColor || (darkMode ? '#60a5fa' : '#2563eb');
  return {
    background: surface.tooltipBackground,
    solidBackground: surface.background,
    text: surface.text,
    // The chart's default grid colour is too faint to edge a floating panel: a host's `grid` is used when it sets one.
    border: (darkMode ? palette?.dark?.grid : palette?.light?.grid) || (darkMode ? 'rgba(148, 163, 184, 0.28)' : 'rgba(15, 23, 42, 0.14)'),
    accent,
    accentSoft: `color-mix(in srgb, ${accent} 18%, transparent)`,
  };
};

/** A registry icon: 16×16 path data stroked in currentColor. */
export const ToolIcon = ({ d, size = 16, strokeWidth = 1.5 }: { d: string; size?: number; strokeWidth?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={d} />
  </svg>
);

const STAR = 'M8 1.9l1.85 3.85 4.2.55-3.07 2.93.77 4.17L8 11.37 4.25 13.4l.77-4.17L1.95 6.3l4.2-.55z';

/** The favourite mark: outlined, or filled when starred. */
export const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg width={14} height={14} viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth={1.4} strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={STAR} />
  </svg>
);

/** Small UI glyphs, our own: a chevron (pointing down, rotated as needed), a grip and a bin. */
export const GLYPHS = {
  chevron: 'M4 6l4 4 4-4',
  grip: 'M6 3.5v0M10 3.5v0M6 8v0M10 8v0M6 12.5v0M10 12.5v0',
  bin: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4',
} as const;
