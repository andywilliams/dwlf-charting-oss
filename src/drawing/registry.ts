/**
 * The drawing-tool registry (DWLF-996): one typed list of the tools a host can arm on the chart.
 *
 * The chart uses it to know how many points a tool takes (`activeTool`, DWLF-997); a host renders
 * its menu, palette or toolbar from it, so every product works from one list instead of its own copy.
 * Hosts add their own tools (an alert line, an anchored VWAP), hide ones they do not offer, or
 * override any field (a label, an icon) with `resolveDrawingTools`.
 *
 * Tool ids are a stable contract: hosts save them (favourites, DWLF-1001; the library's ids are also the annotation
 * types they make). An id is never renamed or reused, whatever its casing (`fibRetracement` and `fib_extension` both
 * stay); a retired tool keeps its entry, or an alias here, so a saved list still resolves.
 */

/** How a tool is placed: 1–3 clicks (or press-drag-release for the first two points), or a freehand stroke. */
export type DrawingPointCount = 1 | 2 | 3 | 'freehand';

export interface DrawingTool {
  /** The tool id; for the library's own tools, the `Annotation['type']` it makes. */
  id: string;
  label: string;
  /** A `DrawingToolGroup` id. */
  group: string;
  /**
   * SVG path data for a 16×16 viewBox, meant to be stroked in `currentColor` (no fill), so it takes
   * the host's theme. A host with its own artwork overrides it, or ignores it.
   */
  icon: string;
  points: DrawingPointCount;
  /** The default single-key shortcut (lower case). The library does not bind keys; hosts do. */
  shortcut?: string;
}

export interface DrawingToolGroup {
  id: string;
  label: string;
}

/** The groups, in menu order. Groups a host adds go after these, in the order its tools name them. */
export const DRAWING_TOOL_GROUPS: readonly DrawingToolGroup[] = [
  { id: 'lines', label: 'Lines' },
  { id: 'zones', label: 'Zones' },
  { id: 'fibonacci', label: 'Fibonacci' },
  { id: 'measure', label: 'Measure' },
  { id: 'position', label: 'Position' },
  { id: 'markers', label: 'Markers' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'drawing', label: 'Drawing' },
];

/** The tools every host gets, in menu order. */
export const DRAWING_TOOLS: readonly DrawingTool[] = [
  { id: 'hline', label: 'Horizontal Line', group: 'lines', points: 1, shortcut: 'h', icon: 'M1 8H15' },
  { id: 'vline', label: 'Vertical Line', group: 'lines', points: 1, shortcut: 'v', icon: 'M8 1V15' },
  { id: 'crossline', label: 'Cross Line', group: 'lines', points: 1, shortcut: 'x', icon: 'M1 8H15M8 1V15' },
  { id: 'trendline', label: 'Trend Line', group: 'lines', points: 2, shortcut: 't', icon: 'M2 14L14 2' },
  { id: 'ray', label: 'Ray', group: 'lines', points: 2, shortcut: 'r', icon: 'M2 13L14 5M11 4L14 5L13 8' },
  { id: 'rectangle', label: 'Price Range', group: 'zones', points: 2, shortcut: 'b', icon: 'M2 3H14V13H2Z' },
  { id: 'timerange', label: 'Time Range', group: 'zones', points: 2, icon: 'M5 1V15M11 1V15M5 8H11' },
  { id: 'channel', label: 'Parallel Channel', group: 'zones', points: 2, shortcut: 'c', icon: 'M1 11L15 4M1 15L15 8' },
  { id: 'fibRetracement', label: 'Fib Retracement', group: 'fibonacci', points: 2, shortcut: 'f', icon: 'M1 2H15M1 6H15M1 9H15M1 14H15' },
  { id: 'pitchfork', label: 'Pitchfork', group: 'fibonacci', points: 3, shortcut: 'p', icon: 'M1 9L15 6M5 3L15 2M5 14L15 10' },
  { id: 'measure', label: 'Measure', group: 'measure', points: 2, shortcut: 'm', icon: 'M2 14L14 2M2 14V2H14' },
  { id: 'text', label: 'Text', group: 'markers', points: 1, shortcut: 'n', icon: 'M3 3H13M8 3V14' },
  { id: 'emoji', label: 'Emoji', group: 'markers', points: 1, icon: 'M5 6V7M11 6V7M4.5 10.5C6.5 13 9.5 13 11.5 10.5' },
  { id: 'arrow', label: 'Arrow/Callout', group: 'markers', points: 2, icon: 'M2 13L13 3M8 3H13V8' },
  { id: 'brush', label: 'Freehand Draw', group: 'drawing', points: 'freehand', shortcut: 'd', icon: 'M2 14C4 10 6 4 8 6S10 12 14 2' },
];

/**
 * Tools the library draws but leaves to the host to offer, because they need the host behind them
 * (alerts that arm on the server, positions tied to an account) or are rarely wanted.
 */
export const EXTRA_DRAWING_TOOLS: readonly DrawingTool[] = [
  { id: 'fib_extension', label: 'Fib Extension', group: 'fibonacci', points: 3, icon: 'M1 2H15M1 7H15M1 14H15M3 14L8 2L12 7' },
  { id: 'long_position', label: 'Long Position', group: 'position', points: 2, icon: 'M1 2H15V8H1ZM1 8V14H15V8' },
  { id: 'short_position', label: 'Short Position', group: 'position', points: 2, icon: 'M1 8V2H15V8M1 8H15V14H1Z' },
  { id: 'alert_line', label: 'Alert Line', group: 'alerts', points: 1, icon: 'M1 12H15M5 9C5 4 11 4 11 9M7 12V14H9V12' },
];

export interface ResolveDrawingToolsOptions {
  /** Tools to add after the defaults; one with a default's id replaces it in place. */
  add?: readonly DrawingTool[];
  /** Ids to leave out. */
  hide?: readonly string[];
  /** Field overrides by id (a host's label or icon). */
  override?: Readonly<Record<string, Partial<Omit<DrawingTool, 'id'>>>>;
  /** The list to start from (default `DRAWING_TOOLS`). */
  base?: readonly DrawingTool[];
}

/** The host's tool list: the defaults with its additions, hidden ids left out and overrides applied. */
export const resolveDrawingTools = ({ add = [], hide = [], override = {}, base = DRAWING_TOOLS }: ResolveDrawingToolsOptions = {}): DrawingTool[] => {
  const tools = base.map((tool) => add.find((extra) => extra.id === tool.id) ?? tool);
  for (const extra of add) {
    if (!tools.some((tool) => tool.id === extra.id)) tools.push(extra);
  }
  const hidden = new Set(hide);
  return tools
    .filter((tool) => !hidden.has(tool.id))
    .map((tool) => (override[tool.id] ? { ...tool, ...override[tool.id], id: tool.id } : tool));
};

/**
 * The tools by group, for a menu: groups in `groups` order, then any other group the tools name
 * (labelled by its id unless `groups` names it), and no empty group.
 */
export const groupDrawingTools = (
  tools: readonly DrawingTool[],
  groups: readonly DrawingToolGroup[] = DRAWING_TOOL_GROUPS,
): Array<DrawingToolGroup & { tools: DrawingTool[] }> => {
  const order = [...groups.map((group) => group.id)];
  for (const tool of tools) {
    if (!order.includes(tool.group)) order.push(tool.group);
  }
  return order
    .map((id) => ({ id, label: groups.find((group) => group.id === id)?.label ?? id, tools: tools.filter((tool) => tool.group === id) }))
    .filter((group) => group.tools.length > 0);
};

/** Every tool the library can place, the defaults and the extras: what the chart looks ids up in by default. */
export const ALL_DRAWING_TOOLS: readonly DrawingTool[] = [...DRAWING_TOOLS, ...EXTRA_DRAWING_TOOLS];
