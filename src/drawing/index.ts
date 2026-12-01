export {
  DRAWING_TOOLS,
  EXTRA_DRAWING_TOOLS,
  ALL_DRAWING_TOOLS,
  DRAWING_TOOL_GROUPS,
  resolveDrawingTools,
  groupDrawingTools,
} from './registry';
export type { DrawingTool, DrawingToolGroup, DrawingPointCount, ResolveDrawingToolsOptions } from './registry';
export { DrawingController } from './DrawingController';
export type {
  DataPoint,
  DrawingDraft,
  DrawingPointerEvent,
  DrawingConverter,
  DrawingControllerOptions,
  DrawingPreview,
} from './DrawingController';
export { annotationFromDraft } from './drafts';
export type { AnnotationFromDraftContext } from './drafts';
export { simplifyStroke, simplifyIndices, smoothPath } from './geometry';
export type { PixelPoint, SimplifyStrokeOptions } from './geometry';
