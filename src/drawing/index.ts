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
