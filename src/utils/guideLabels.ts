/** The label text, as the chart draws it. */
export const GUIDE_LABEL_FONT_PX = 11;
/** A label's baseline sits this far above its line. */
export const GUIDE_LABEL_RISE_PX = 4;
const INSET_PX = 12;
/** Between two labels on nearly the same height. */
const GAP_PX = 6;
/** Room a label needs above its baseline, so the top of the pane does not cut it. */
const CAP_PX = 9;
const MAX_NAMES = 3;

/**
 * Text is sized by its length, not measured: the same answer on a server, in a test and on every frame of a zoom.
 * The width per character is that of a monospaced font, the widest a host is likely to use.
 */
const widthOf = (text: string, fontPx = GUIDE_LABEL_FONT_PX) => text.length * fontPx * 0.61;

export interface LabelledLine {
  index: number;
  label: string;
  /** Where the line starts in time. Lines that share it belong together, such as the levels of one Fibonacci leg. */
  startTime?: number;
  /** Where the line starts on screen. */
  x: number;
  y: number;
}

export interface PlacedLabel {
  x: number;
  text: string;
}

interface Group {
  /** Top first. */
  lines: LabelledLine[];
  /** The line whose start the label sits at. */
  anchor: LabelledLine;
}

interface Box {
  x: number;
  width: number;
  baseline: number;
  /** Null for the pane's title, which nothing can join. */
  group: Group | null;
}

const startOf = ({ startTime }: LabelledLine) => (Number.isFinite(startTime) ? (startTime as number) : -Infinity);
const byStart = (a: LabelledLine, b: LabelledLine) => {
  const [first, second] = [startOf(a), startOf(b)];
  if (first !== second) return first < second ? -1 : 1;
  return a.y - b.y || a.index - b.index;
};

/** "W 61.8%" and "W 65%" become "W 61.8% / 65%": the words they all begin with are said once. */
export const joinLabels = (labels: string[]): string => {
  const names = [...new Set(labels)].map(label => label.split(' '));
  if (names.length === 1) return names[0].join(' ');
  let shared = 0;
  while (names.every(words => words.length > shared + 1 && words[shared] === names[0][shared])) shared += 1;
  const own = names.map(words => words.slice(shared).join(' '));
  const listed = own.slice(0, MAX_NAMES).join(' / ');
  const more = own.length > MAX_NAMES ? ` +${own.length - MAX_NAMES}` : '';
  return [...names[0].slice(0, shared), listed].join(' ') + more;
};

/** Lines from one start whose labels would touch share one, on the top line. Every group's top is a text height from the last. */
const groupByStart = (lines: LabelledLine[]): Group[] => {
  const groups: Group[] = [];
  for (const line of [...lines].sort(byStart)) {
    const last = groups[groups.length - 1];
    const joins = last && startOf(last.anchor) === startOf(line) && line.y - last.anchor.y < GUIDE_LABEL_FONT_PX;
    if (joins) last.lines.push(line);
    else groups.push({ lines: [line], anchor: line });
  }
  return groups;
};

const merge = (a: Group, b: Group): Group => ({
  lines: [...a.lines, ...b.lines].sort((one, other) => one.y - other.y || one.index - other.index),
  anchor: [a.anchor, b.anchor].sort(byStart)[0],
});

/** The line a joined label sits on: the top one, or the first below it where the pane's edge does not cut the text. */
const leadOf = ({ lines }: Group) => (
  lines.find(({ y }) => y - GUIDE_LABEL_RISE_PX >= CAP_PX) ?? lines[lines.length - 1]
);

const textOf = ({ lines }: Group) => joinLabels(lines.map(({ label }) => label));

/**
 * Where each guide's label goes, by guide index. A guide that is missing from the answer shares another's label.
 *
 * A label that touches nothing stays 12 px inside the start of its line. Labels that would touch are joined when their
 * lines start together. Otherwise the label of the later start slides right along its own line, past the earlier one:
 * that moves it smoothly while the chart is dragged. Where there is no room to slide, the two are joined. A label that
 * would run past `right` slides left until it fits.
 */
export const placeGuideLabels = (
  { lines, right, paneHeight, title }: { lines: LabelledLine[]; right: number; paneHeight: number; title?: { text: string; x: number; baseline: number; fontPx: number } },
): Map<number, PlacedLabel> => {
  const isInPane = ({ y }: LabelledLine) => y >= 0 && y <= paneHeight;
  const placed = new Map<number, PlacedLabel>(
    lines.filter(line => !isInPane(line)).map(line => [line.index, { x: line.x + INSET_PX, text: line.label }]),
  );
  const titleBox: Box[] = title
    ? [{ x: title.x, width: widthOf(title.text, title.fontPx), baseline: title.baseline, group: null }]
    : [];

  /** The boxes of all groups, or the two that have to be joined first. */
  const layOut = (groups: Group[]): { boxes: Box[] } | { join: [Group, Group] } => {
    const boxes: Box[] = [];
    for (const group of groups) {
      const width = widthOf(textOf(group));
      const baseline = leadOf(group).y - GUIDE_LABEL_RISE_PX;
      const own = Math.max(0, Math.min(group.anchor.x + INSET_PX, right - width));
      const near = [...titleBox, ...boxes].filter(box => Math.abs(box.baseline - baseline) < GUIDE_LABEL_FONT_PX);
      const touchedAt = (x: number) => near.find(box => x < box.x + box.width + GAP_PX && box.x < x + width + GAP_PX);
      let x = own;
      let touched = touchedAt(x);
      while (touched) {
        x = touched.x + touched.width + GAP_PX;
        if (x + width > right) {
          if (touched.group) return { join: [touched.group, group] };
          x = own;
          break;
        }
        touched = touchedAt(x);
      }
      boxes.push({ x, width, baseline, group });
    }
    return { boxes };
  };

  let groups = groupByStart(lines.filter(isInPane));
  let result = layOut(groups);
  while ('join' in result) {
    const [a, b] = result.join;
    groups = [...groups.filter(group => group !== a && group !== b), merge(a, b)]
      .sort((one, other) => byStart(one.anchor, other.anchor));
    result = layOut(groups);
  }
  for (const { x, group } of result.boxes) {
    if (group) placed.set(leadOf(group).index, { x, text: textOf(group) });
  }
  return placed;
};
