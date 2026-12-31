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

/** Each label at the start of its line, or as far right of it as it takes to clear the labels of earlier starts and the title. */
const slideRight = (groups: Group[], title: Omit<Box, 'group'> | null): Box[] => {
  const boxes: Box[] = [];
  for (const group of groups) {
    const box = { x: group.anchor.x + INSET_PX, width: widthOf(textOf(group)), baseline: leadOf(group).y - GUIDE_LABEL_RISE_PX, group };
    const near = [...(title ? [title] : []), ...boxes].filter(other => areNear(other, box));
    const touched = () => near.find(other => box.x < other.x + other.width + GAP_PX && other.x < box.x + box.width + GAP_PX);
    for (let other = touched(); other; other = touched()) box.x = other.x + other.width + GAP_PX;
    boxes.push(box);
  }
  return boxes;
};

/** Moves what would run past `right` back, and what it then reaches with it. Returns two groups to join where that is too much. */
const slideLeft = (boxes: Box[], right: number): [Group, Group] | null => {
  const done: Box[] = [];
  for (const box of [...boxes].sort((a, b) => b.x - a.x)) {
    const next = done.filter(other => areNear(other, box)).sort((a, b) => a.x - b.x)[0];
    const room = Math.min(right, next ? next.x - GAP_PX : right) - box.width;
    // Beyond rounding only: a label with room enough must stay exactly where it is.
    if (box.x - room > 0.01) box.x = room;
    if (box.x < 0) {
      if (next) return [box.group, next.group];
      box.x = 0;
    }
    done.push(box);
  }
  return null;
};

/**
 * Where each guide's label goes, by guide index. A guide that is missing from the answer shares another's label.
 *
 * A label that touches nothing stays 12 px inside the start of its line. Labels that would touch are joined when their
 * lines start together. Otherwise the label of the later start slides right along its own line, past the earlier one. A
 * label that would run past `right` slides left, and pushes the one beside it. Sliding is smooth while the chart is
 * dragged. Only labels that do not fit side by side across the whole pane are joined although their lines start apart.
 */
export const placeGuideLabels = (
  { lines, right, paneHeight, title }: { lines: LabelledLine[]; right: number; paneHeight: number; title?: { text: string; x: number; baseline: number; fontPx: number } },
): Map<number, PlacedLabel> => {
  const isInPane = ({ y }: LabelledLine) => y >= 0 && y <= paneHeight;
  const placed = new Map<number, PlacedLabel>(
    lines.filter(line => !isInPane(line)).map(line => [line.index, { x: line.x + INSET_PX, text: line.label }]),
  );
  const titleBox = title ? { x: title.x, width: widthOf(title.text, title.fontPx), baseline: title.baseline } : null;

  let groups = groupByStart(lines.filter(isInPane));
  let boxes = slideRight(groups, titleBox);
  for (let tooMany = slideLeft(boxes, right); tooMany; tooMany = slideLeft(boxes, right)) {
    const [a, b] = tooMany;
    groups = [...groups.filter(group => group !== a && group !== b), merge(a, b)].sort((one, other) => byStart(one.anchor, other.anchor));
    boxes = slideRight(groups, titleBox);
  }
  for (const { x, group } of boxes) placed.set(leadOf(group).index, { x, text: textOf(group) });
  return placed;
};
