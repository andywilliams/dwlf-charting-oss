/**
 * The chart's surface colours: what a host can set per mode (`palette`), and the defaults. One resolver, read by the
 * chart and by the drawing palette and toolbar (DWLF-1001), so the two never disagree about a default.
 */

/**
 * Surface colours a host app can set per mode, e.g. to match its own theme. Unset or empty keys keep
 * the defaults. `background`: the plot surface. `grid`: grid lines, pane guides without their own colour, and the hover tooltip border.
 * `text`: pane titles, tooltip text and the crosshair price label (axis ticks use `axisColors`).
 * `tooltipBackground`: the hover tooltip and the crosshair price-label box.
 * The drawing palette and floating toolbar (DWLF-1001) take the same keys: `tooltipBackground` (the floating toolbar),
 * `background` (the docked toolbar), `text` (their text and icons) and `grid` (their borders).
 */
export interface ChartSurfaceColors {
  background?: string;
  grid?: string;
  text?: string;
  tooltipBackground?: string;
}

export interface ChartPaletteConfig {
  light?: ChartSurfaceColors;
  dark?: ChartSurfaceColors;
}

export interface ResolvedSurfaceColors {
  background: string;
  grid: string;
  text: string;
  tooltipBackground: string;
}

/** The surface colours for a mode: the host's `palette` where it sets a key, the defaults otherwise. */
export const resolveSurfaceColors = (darkMode: boolean, palette?: ChartPaletteConfig): ResolvedSurfaceColors => {
  const surface = (darkMode ? palette?.dark : palette?.light) ?? {};
  return {
    background: surface.background || (darkMode ? '#0f172a' : '#ffffff'),
    grid: surface.grid || (darkMode ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.08)'),
    text: surface.text || (darkMode ? '#e2e8f0' : '#1f2937'),
    tooltipBackground: surface.tooltipBackground || (darkMode ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255,255,255,0.95)'),
  };
};
