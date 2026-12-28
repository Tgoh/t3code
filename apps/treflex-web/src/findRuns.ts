import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";
import { findThreadSearchOccurrences } from "@t3tools/shared/threadSearch";

// Follows collectFindRuns, findRunRange and revealFolded in
// apps/web/src/components/chat/threadFindHighlights.ts, reading whitespace as file find does.

interface IRunNode {
  Node: Node;
  Start: number;
  End: number;
  /** The DOM offset of each character of the node's shown text, when the two differ in length. */
  DomOffsets: readonly number[] | null;
}

/** A stretch of shown text that a phrase can match inside, with the text nodes that hold it. */
export interface IFindRun {
  Text: string;
  Nodes: readonly IRunNode[];
}

const COLLAPSIBLE_SPACE = /[ \t\n\r\f]/;

const collapsesSpaces = (element: Element | null) =>
  element !== null && !/^(pre|pre-wrap|break-spaces)$/.test(getComputedStyle(element).whiteSpace);

function shownText(value: string, collapse: boolean, afterSpace: boolean) {
  if (!collapse && !value.includes("\r\n"))
    return { Text: value.replace(/\n/g, " "), DomOffsets: null };
  let text = "";
  const offsets: number[] = [];
  let space = afterSpace;
  for (let index = 0; index < value.length; index++) {
    const offset = index;
    let char = value[index]!;
    if (char === "\r" && value[index + 1] === "\n") {
      index++;
      char = "\n";
    }
    if (collapse && COLLAPSIBLE_SPACE.test(char)) {
      if (space) continue;
      space = true;
      char = " ";
    } else {
      space = false;
      if (char === "\n") char = " ";
    }
    text += char;
    offsets.push(offset);
  }
  offsets.push(value.length);
  return { Text: text, DomOffsets: text.length === value.length ? null : offsets };
}

/** One element's shown text as runs. A phrase can cross inline elements but not blocks. */
export function collectFindRuns(scope: Element): IFindRun[] {
  const runs: IFindRun[] = [];
  let text = "";
  let afterSpace = false;
  let nodes: IRunNode[] = [];
  const flush = () => {
    if (nodes.length > 0) runs.push({ Text: text, Nodes: nodes });
    text = "";
    afterSpace = false;
    nodes = [];
  };
  const visit = (node: Node, inPre: boolean) => {
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? "";
      const start = text.length;
      const collapse =
        !inPre &&
        (/[\t\r\f]|[ \n]{2}/.test(value) ||
          (afterSpace && COLLAPSIBLE_SPACE.test(value[0] ?? ""))) &&
        collapsesSpaces(node.parentElement);
      const shown = inPre
        ? { Text: value, DomOffsets: null }
        : shownText(value, collapse, afterSpace);
      // Checking the accumulated text would make V8 flatten the whole run for each token.
      if (!inPre && shown.Text.length > 0) afterSpace = shown.Text.endsWith(" ");
      text += shown.Text;
      nodes.push({ Node: node, Start: start, End: text.length, DomOffsets: shown.DomOffsets });
      return;
    }
    const element = node.nodeType === 1 ? (node as Element) : null;
    if (element?.matches("svg")) return;
    if (element?.matches('[role="toolbar"], .sr-only, [data-markdown-alert-label]')) {
      flush();
      return;
    }
    const tag = element?.tagName.toLowerCase() ?? "";
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child, inPre || tag === "pre");
    if (block) flush();
  };
  visit(scope, false);
  flush();
  return runs;
}

/** The DOM range of `length` characters at `offset` of a run's text. */
export function findRunRange(run: IFindRun, offset: number, length: number): Range | null {
  const nodeAt = (position: number, from: number, inclusive: boolean) => {
    let low = from;
    let high = run.Nodes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const { End } = run.Nodes[mid]!;
      if (inclusive ? End >= position : End > position) high = mid;
      else low = mid + 1;
    }
    return low;
  };
  const startIndex = nodeAt(offset, 0, false);
  const start = run.Nodes[startIndex];
  const end = run.Nodes[nodeAt(offset + length, startIndex, true)];
  if (start === undefined || end === undefined) return null;
  const domOffset = (entry: IRunNode, position: number) =>
    entry.DomOffsets?.[position - entry.Start] ?? position - entry.Start;
  const range = new Range();
  range.setStart(start.Node, domOffset(start, offset));
  range.setEnd(end.Node, domOffset(end, offset + length));
  return range;
}

const REVEAL_MARGIN_PX = 24;
// Blink rebuilds every registered range on a DOM or style change, so a row with more matches than
// this paints only the active one.
const MAX_PAINTED_PER_ROW = 2000;
const MAX_SCANNED_FOR_VIEW = 64;

/** One mounted row's matches, without an object for each: a dense row has too many. */
export interface IRowMatches {
  Runs: readonly IFindRun[];
  /** Each match's offset in the text of its run. */
  Offsets: readonly number[];
  Lengths: readonly number[];
  /** The index of each run's first match. */
  RunStarts: readonly number[];
  Painted: readonly Range[];
}

export function matchRange(matches: Omit<IRowMatches, "Painted">, index: number): Range | null {
  let low = 0;
  let high = matches.Runs.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (matches.RunStarts[mid]! <= index) low = mid;
    else high = mid - 1;
  }
  const run = matches.Runs[low];
  return run === undefined
    ? null
    : findRunRange(run, matches.Offsets[index]!, matches.Lengths[index]!);
}

export function matchRuns(runs: readonly IFindRun[], query: string): IRowMatches {
  const offsets: number[] = [];
  const lengths: number[] = [];
  const runStarts: number[] = [];
  for (const run of runs) {
    runStarts.push(offsets.length);
    for (const offset of findThreadSearchOccurrences(run.Text, query, lengths))
      offsets.push(offset);
  }
  const matches = { Runs: runs, Offsets: offsets, Lengths: lengths, RunStarts: runStarts };
  const painted =
    offsets.length > MAX_PAINTED_PER_ROW
      ? []
      : offsets.flatMap((_, index) => matchRange(matches, index) ?? []);
  return { ...matches, Painted: painted };
}

/** The first match whose bottom is below `top`, or the match count when there is none. */
export function firstMatchBelow(matches: IRowMatches, top: number): number {
  const count = matches.Offsets.length;
  const rectOf = (index: number) => matchRange(matches, index)?.getBoundingClientRect();
  if (count <= MAX_SCANNED_FOR_VIEW) {
    for (let index = 0; index < count; index++)
      if ((rectOf(index)?.bottom ?? 0) > top) return index;
    return count;
  }
  // A hidden match, such as one in a diagram's source, has an empty box out of order.
  const firstShown = (index: number, end: number): [number, DOMRect | null] => {
    for (; index < end; index++) {
      const rect = rectOf(index);
      if (rect?.height) return [index, rect];
    }
    return [end, null];
  };
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const [probe, rect] = firstShown(mid, high);
    if (rect === null || rect.bottom > top) high = mid;
    else low = probe + 1;
  }
  return firstShown(low, count)[0];
}

/** Two views can share a name's highlights, so each removes only its own ranges. */
export function findHighlights(name: "t3-file-find" | "t3-thread-find") {
  if (typeof Highlight === "undefined" || !("highlights" in CSS)) return null;
  const register = (key: string, priority: number) => {
    const held = CSS.highlights.get(key);
    if (held !== undefined) return held;
    const highlight = new Highlight();
    highlight.priority = priority;
    CSS.highlights.set(key, highlight);
    return highlight;
  };
  return { All: register(name, 0), Active: register(`${name}-active`, 1) };
}

/** Scrolls every scroller around a match and inside `surface`, such as a wide code block, to show it. */
export function scrollRangeIntoView(range: Range, surface: HTMLElement) {
  for (
    let element = range.startContainer.parentElement;
    element !== null && element !== surface;
    element = element.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(element);
    const scrollsY = /auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight;
    const scrollsX = /auto|scroll/.test(overflowX) && element.scrollWidth > element.clientWidth;
    if (!scrollsY && !scrollsX) continue;
    const match = range.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (
      scrollsY &&
      (match.top < box.top + REVEAL_MARGIN_PX || match.bottom > box.bottom - REVEAL_MARGIN_PX)
    )
      element.scrollTop += match.top - box.top - box.height / 3;
    if (scrollsX && (match.left < box.left || match.right > box.right))
      element.scrollLeft += match.left - box.left - box.width / 3;
  }
}

/** Opens whatever hides a match; true when something did. */
export function revealFolded(range: Range, container: HTMLElement): boolean {
  let hidden = false;
  for (
    let element = range.startContainer.parentElement;
    element !== null && element !== container;
    element = element.parentElement
  ) {
    if (element.hasAttribute("hidden")) {
      element.dispatchEvent(new Event("beforematch"));
      hidden = true;
    } else if (
      element instanceof HTMLDetailsElement &&
      !element.open &&
      element.querySelector(":scope > summary")?.contains(range.startContainer) !== true
    ) {
      element.open = true;
      hidden = true;
    }
  }
  return hidden;
}
