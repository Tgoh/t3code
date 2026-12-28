import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";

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
