// The host-facing drawing API. `DrawingController`, `useDrawingMode` and the stroke geometry are internal to the chart.
export {
  DRAWING_TOOLS,
  EXTRA_DRAWING_TOOLS,
  ALL_DRAWING_TOOLS,
  DRAWING_TOOL_GROUPS,
  resolveDrawingTools,
  groupDrawingTools,
} from './registry';
export type { DrawingTool, DrawingToolGroup, DrawingPointCount, ResolveDrawingToolsOptions } from './registry';
export type { DataPoint, DrawingDraft } from './DrawingController';
export { annotationFromDraft } from './drafts';
export type { AnnotationFromDraftContext } from './drafts';
// The tool palette and floating favourites toolbar (DWLF-1001): presentational, controlled.
export { DrawingToolPalette } from './ui/DrawingToolPalette';
export type { DrawingToolPaletteProps } from './ui/DrawingToolPalette';
export { FloatingDrawingToolbar } from './ui/FloatingDrawingToolbar';
export type { FloatingDrawingToolbarProps } from './ui/FloatingDrawingToolbar';
export { toggleFavourite, clampToolbarPosition, DEFAULT_TOOLBAR_POSITION } from './ui/toolbarState';
export type { ToolbarPosition } from './ui/toolbarState';
