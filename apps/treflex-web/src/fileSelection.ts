import type { Editor } from "@pierre/diffs/edit";

import type { IFileNote } from "./FilePanel";
import { type ISelectionPlacement, visiblePlacement } from "./SelectionToolbar";
import type { SourceSelection } from "./sourceSelection";

// Follows apps/web/src/components/files/FileSelectionToolbar.tsx, resolveEditorSelection in
// FilePreviewPanel.tsx and resolveQuoteSelection in ReadOnlySourcePreview.tsx.

export type ILineRange = Pick<IFileNote, "Start" | "End">;

export interface ISelectedLines {
  Selected: ILineRange;
  Placement: ISelectionPlacement;
}

type IEditorSelections = NonNullable<
  ReturnType<Editor<"file", unknown, undefined>["getViewState"]>["selections"]
>;

export const lineCountOf = (text: string): number => (text.match(/\r\n|\r|\n/g)?.length ?? 0) + 1;

/** The lines an editor's selections cover, or null when they're all bare carets. */
export function editorLineRange(
  selections: ReadonlyArray<Pick<IEditorSelections[number], "start" | "end">>,
  lineCount: number,
): ILineRange | null {
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const selection of selections) {
    const { start: a, end: b } = selection;
    if (a.line === b.line && a.character === b.character) continue;
    const backward = a.line > b.line || (a.line === b.line && a.character > b.character);
    const [start, end] = backward ? [b, a] : [a, b];
    const startLine = Math.max(1, Math.min(lineCount, start.line + 1));
    // A selection ending before a line's first character doesn't take in that line.
    const endLine = end.line > start.line && end.character === 0 ? end.line : end.line + 1;
    first = Math.min(first, startLine);
    last = Math.max(last, startLine, Math.min(lineCount, endLine));
  }
  return last >= first ? { Start: first, End: last } : null;
}

const shadowOf = (scroller: HTMLElement) =>
  scroller.querySelector("diffs-container")?.shadowRoot ?? null;

function placed(
  scroller: HTMLElement,
  root: ShadowRoot,
  lines: ILineRange,
  rects: DOMRect[],
): ISelectedLines | null {
  const bounds = scroller.getBoundingClientRect();
  const rows = () =>
    [...root.querySelectorAll<HTMLElement>("[data-line]")]
      .filter(
        ({ dataset }) => Number(dataset.line) >= lines.Start && Number(dataset.line) <= lines.End,
      )
      .map((row) => row.getBoundingClientRect());
  const placement = visiblePlacement(bounds, rects) ?? visiblePlacement(bounds, rows());
  return placement && { Selected: lines, Placement: placement };
}

export function editorSelection(
  scroller: HTMLElement,
  selections: IEditorSelections | undefined,
  text: string,
): ISelectedLines | null {
  const root = shadowOf(scroller);
  if (root === null || selections === undefined) return null;
  const lines = editorLineRange(selections, lineCountOf(text));
  if (lines === null) return null;
  const drawn = [...root.querySelectorAll("[data-selection-range]")];
  return placed(
    scroller,
    root,
    lines,
    drawn.map((element) => element.getBoundingClientRect()),
  );
}

function pageSelectionRects(root: ShadowRoot): DOMRect[] {
  try {
    const held = root.ownerDocument.getSelection()?.getComposedRanges({ shadowRoots: [root] })[0];
    if (!held || !root.contains(held.startContainer) || !root.contains(held.endContainer))
      return [];
    const range = root.ownerDocument.createRange();
    range.setStart(held.startContainer, held.startOffset);
    range.setEnd(held.endContainer, held.endOffset);
    return [...range.getClientRects()];
  } catch {
    // Browsers without composed ranges can't say what's selected in a shadow root.
    return [];
  }
}

export function readerSelection(
  scroller: HTMLElement,
  selection: SourceSelection,
  text: string,
): ISelectedLines | null {
  const root = shadowOf(scroller);
  const lines = root && selection.selectedLineRange(root, text);
  if (!root || !lines) return null;
  const { startLine: Start, endLine: End } = lines;
  return placed(scroller, root, { Start, End }, pageSelectionRects(root));
}
