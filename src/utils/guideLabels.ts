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
 * The width per character is that of a monospaced font with some letter spacing, the widest a host is likely to use.
 */
const widthOf = (text: string, fontPx = GUIDE_LABEL_FONT_PX) => text.length * fontPx * 0.66;

export interface LabelledLine {
  index: number;
  label: string;
  /** Where the line starts in time. Lines that share it belong together, such as the levels of one Fibonacci leg. */
  startTime?: number;
  /** Where the line starts on screen, and where it ends. */
  x: number;
  end: number;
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
  group: Group;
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

const areNear = (a: { baseline: number }, b: { baseline: number }) => Math.abs(a.baseline - b.baseline) < GUIDE_LABEL_FONT_PX;

type Title = Omit<Box, 'group'>;
/** Two groups that do not fit beside each other and have to share a label. */
type Crowded = [Group, Group];

const endOf = ({ x, width }: Title) => x + width + GAP_PX;
const lineEndOf = ({ lines }: Group) => Math.max(...lines.map(({ end }) => end));

/**
 * Each label at the start of its line, or as far right of it as it takes to clear the title and the labels of earlier
 * starts. It may stay on the near side of a label that was itself pushed: keeping all of them in start order would
 * chain so many together on a phone that they run out of room.
 */
const slideRight = (groups: Group[], title: Title | null, right: number): Box[] | { crowded: Crowded } => {
  const boxes: Box[] = [];
  for (const group of groups) {
    const box = { x: group.anchor.x + INSET_PX, width: widthOf(textOf(group)), baseline: leadOf(group).y - GUIDE_LABEL_RISE_PX, group };
    const near: (Title & { group?: Group })[] = [...(title ? [title] : []), ...boxes].filter(other => areNear(other, box));
    const touched = () => near.find(other => box.x < endOf(other) && other.x < endOf(box));
    for (let other = touched(); other; other = touched()) {
      box.x = endOf(other);
      // Past the end of its own line it would read as another line's label. A line that reaches `right` has no such end:
      // its label slides back left.
      if (other.group && lineEndOf(group) < right && box.x >= lineEndOf(group)) return { crowded: [other.group, group] };
    }
    boxes.push(box);
  }
  return boxes;
};

/** Moves what would run past `right` back, and what it then reaches with it. */
const slideLeft = (boxes: Box[], title: Title | null, right: number): Box[] | { crowded: Crowded } => {
  const done: Box[] = [];
  for (const box of [...boxes].sort((a, b) => b.x - a.x)) {
    const next = done.filter(other => areNear(other, box)).sort((a, b) => a.x - b.x)[0];
    const room = (next ? next.x - GAP_PX : right) - box.width;
    const leftmost = title && areNear(title, box) ? endOf(title) : 0;
    // Beyond rounding only: a label with room enough must stay exactly where it is.
    const x = box.x - room > 0.01 ? room : box.x;
    if (x < leftmost && next) return { crowded: [box.group, next.group] };
    done.push({ ...box, x: Math.max(0, x) });
  }
  return done;
};

/**
 * Where each guide's label goes, by guide index. A guide that is missing from the answer shares another's label.
 *
 * A label that touches nothing stays 12 px inside the start of its line. Labels that would touch are joined when their
 * lines start together. Otherwise the label of the later start slides right along its own line, past the earlier one. A
 * label that would run past `right` slides left, and pushes the one beside it. Lines that start apart share a label only
 * where there is no room for both: side by side across the pane, or on a line that ends before its label would begin.
 *
 * Dragging sideways moves the labels of two legs no further than the chart. With more labels near one height, one can
 * hop across its neighbour once, where it stops or starts to fit beside it.
 */
export const placeGuideLabels = (
  { lines, right, paneHeight, title }: { lines: LabelledLine[]; right: number; paneHeight: number; title?: { text: string; x: number; baseline: number; fontPx: number } },
): Map<number, PlacedLabel> => {
  const isShown = ({ y }: LabelledLine) => y >= 0 && y - GUIDE_LABEL_RISE_PX - CAP_PX <= paneHeight;
  const placed = new Map<number, PlacedLabel>(
    lines.filter(line => !isShown(line)).map(line => [line.index, { x: line.x + INSET_PX, text: line.label }]),
  );
  const titleBox = title ? { x: title.x, width: widthOf(title.text, title.fontPx), baseline: title.baseline } : null;
  const layOut = (groups: Group[]) => {
    const boxes = slideRight(groups, titleBox, right);
    return 'crowded' in boxes ? boxes : slideLeft(boxes, titleBox, right);
  };

  let groups = groupByStart(lines.filter(isShown));
  let result = layOut(groups);
  while ('crowded' in result) {
    const [a, b] = result.crowded;
    groups = [...groups.filter(group => group !== a && group !== b), merge(a, b)].sort((one, other) => byStart(one.anchor, other.anchor));
    result = layOut(groups);
  }
  for (const { x, group } of result) placed.set(leadOf(group).index, { x, text: textOf(group) });
  return placed;
};
