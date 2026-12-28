import { cutLineNoteStart } from "@t3tools/shared/diffCutLines";

// Follows cutLineNotes.ts and pullRequestCodeTab.css in apps/web/src/components/pullRequest.

const HIGHLIGHT_NAME = "t3-cut-line-note";

/** Goes in a diff's shadow roots. A file with cut lines can't show the lines between its hunks. */
export const CUT_LINE_CSS = `
::highlight(${HIGHLIGHT_NAME}) {
  color: var(--color-warning-foreground);
  background-color: color-mix(in srgb, var(--color-warning) 18%, transparent);
}
:host([data-cut-lines]) :is([data-expand-button], [data-expand-all-button]) {
  display: none;
}
`;

let highlight: Highlight | null = null;

/** Sets the notes that end cut lines apart from the code. */
export function markCutLineNotes(container: HTMLElement): void {
  const root = container.shadowRoot;
  if (root === null || typeof Highlight === "undefined" || !CSS.highlights) return;
  if (highlight === null) {
    highlight = new Highlight();
    CSS.highlights.set(HIGHLIGHT_NAME, highlight);
  }
  const marked = new Set<Node>();
  // A range over a removed row collapses onto the row's parent rather than disconnecting.
  for (const range of highlight) {
    if (range.collapsed || !range.startContainer.isConnected) highlight.delete(range);
    else marked.add(range.startContainer);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    if (marked.has(text)) continue;
    const value = text.nodeValue ?? "";
    const start = cutLineNoteStart(value);
    if (start === null) continue;
    const range = new Range();
    range.setStart(text, start);
    range.setEnd(text, value.length);
    highlight.add(range);
    marked.add(text);
  }
}
