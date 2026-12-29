// Follows apps/web/src/hooks/useBroadcastMode.ts.
import themeProofCss from "./broadcastMask.css?inline";
import { broadcastCss } from "./stockFiles";

const TEXT_BLOCK = "p, .line, [data-line], li, td, th, h1, h2, h3, h4, h5, h6, blockquote";

const SENSITIVE = new RegExp(
  [
    /[\w.+%-]{1,64}@[\w.-]+\.[a-z]{2,}/,
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
    /(?:[\da-f]{0,4}:){3,7}[\da-f]{0,4}|[\da-f]{0,4}::[\da-f]{1,4}\b/,
    /\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|AKIA|npm_|hf_)[\w-]{8,}/,
    /\b(?:bearer\s+|[\w-]{0,64}(?:api[_-]?key|token|password|secret)\b["']?\s*[:=]\s*["']?)[\w.+/%=~-]{6,}/,
    /(?:US\$|[$€£])\s?\d[\d,.\u00a0\u202f]*|\b\d[\d,.\u00a0\u202f]{0,32}\s?(?:US\$|\$US\b|[$€£]|USD\b)/,
    // The rest aren't in stock: details still being streamed or typed, at the end of the text.
    /[\w.+%-]{1,64}@[\w.-]*$/,
    /\b(?:\d{1,3}\.){3}$/,
    /\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|AKIA|npm_|hf_)[\w-]{0,7}$/,
    /\b(?:bearer\s+|[\w-]{0,64}(?:api[_-]?key|token|password|secret)\b["']?\s*[:=]\s*["']?)[\w.+/%=~-]{1,5}$/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "gi",
);

interface ITextPart {
  Node: Node;
  Start: number;
  End: number;
}

interface IMaskedRange {
  Range: StaticRange;
  Owner: Element | null;
}

/** A block's text in one string, since rich text can split one credential across inline spans. */
function inlineText(root: Node): { Text: string; Parts: ITextPart[] } {
  const block = root instanceof Element && root.matches(TEXT_BLOCK);
  const parts: ITextPart[] = [];
  let text = "";
  const collect = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const start = text.length;
      text += node.nodeValue;
      parts.push({ Node: node, Start: start, End: text.length });
    } else if (node !== root && node instanceof Element && (!block || node.matches(TEXT_BLOCK))) {
      // Outside rich text, join only adjacent text siblings. Nested blocks own their ranges.
      text += "\n";
    } else {
      for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
    }
  };
  collect(root);
  return { Text: text, Parts: parts };
}

/**
 * ProseMirror redraws a node inside its editor when an attribute on it changes. The mask would mark
 * the redrawn node again, and the two would loop until the page froze, so only the editor's own
 * element may be marked.
 */
const editorOf = (node: Element | null): HTMLElement | null =>
  node instanceof HTMLElement && node.isContentEditable
    ? node.closest<HTMLElement>("[contenteditable=true]")
    : null;

const isSensitive = (text: string) => text.search(SENSITIVE) >= 0;

const spansIn = (text: string, offset = 0) =>
  Array.from(text.matchAll(SENSITIVE), (match) => ({
    Start: offset + match.index,
    End: offset + match.index + match[0].length,
  }));

/**
 * Matches each part alone as well as the joined text: "192.0.2.7" in a row beside a time of "11m"
 * joins into "192.0.2.711m", which is no address.
 */
function sensitiveSpans(text: string, parts: ITextPart[]): Array<{ Start: number; End: number }> {
  const found = spansIn(text);
  if (parts.length > 1)
    for (const part of parts) found.push(...spansIn(text.slice(part.Start, part.End), part.Start));
  const spans: typeof found = [];
  for (const span of found.sort((left, right) => left.Start - right.Start)) {
    const last = spans.at(-1);
    if (last !== undefined && span.Start < last.End) last.End = Math.max(last.End, span.End);
    else spans.push(span);
  }
  return spans;
}

/** Hides sensitive text on the page, shadow roots included, until the returned function is called. */
export function maskBroadcastText(): () => void {
  // Undefined in browsers without the CSS Highlight API, where whole blocks are hidden instead.
  const registry = CSS.highlights as HighlightRegistry | undefined;
  const mask = registry && new Highlight();
  if (mask) {
    mask.priority = 2147483647;
    registry.set("broadcast", mask);
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(broadcastCss + themeProofCss);
  const observers = new Map<Document | ShadowRoot, MutationObserver>();
  const ranges = new Map<Node, IMaskedRange[]>();
  const dirty = new Set<Node>();

  const queue = (container: Node | null) => {
    if (!container) return;
    const block = container instanceof Element && container.closest(TEXT_BLOCK);
    dirty.add(block || container);
  };

  const clearRanges = (root: Node) => {
    for (const { Range, Owner } of ranges.get(root) ?? []) {
      mask?.delete(Range);
      Owner?.removeAttribute("data-broadcast-highlight");
    }
    ranges.delete(root);
  };

  const paint = (root: Node, highlight: Highlight) => {
    const { Text, Parts } = inlineText(root);
    const painted: IMaskedRange[] = [];
    let index = 0;
    for (const { Start: start, End: end } of sensitiveSpans(Text, Parts)) {
      while (index < Parts.length) {
        const part = Parts[index]!;
        if (part.Start >= end) break;
        if (part.End > start && part.End > part.Start) {
          const range = new StaticRange({
            startContainer: part.Node,
            startOffset: Math.max(0, start - part.Start),
            endContainer: part.Node,
            endOffset: Math.min(part.End, end) - part.Start,
          });
          highlight.add(range);
          const parent = part.Node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
          const owner = editorOf(parent) ? null : parent;
          owner?.toggleAttribute("data-broadcast-highlight", true);
          painted.push({ Range: range, Owner: owner });
        }
        if (part.End >= end) break;
        index += 1;
      }
    }
    if (painted.length > 0) ranges.set(root, painted);
  };

  const flush = () => {
    for (const root of dirty) clearRanges(root);
    for (const root of dirty) {
      if (!root.isConnected) continue;
      if (mask) paint(root, mask);
      else if (root instanceof Element && !root.matches("input, textarea")) {
        const editor = editorOf(root);
        const { Text, Parts } = inlineText(root);
        (editor ?? root).toggleAttribute(
          "data-broadcast-mask",
          editor ? isSensitive(editor.innerText) : sensitiveSpans(Text, Parts).length > 0,
        );
      }
    }
    dirty.clear();
  };

  const scanField = (node: EventTarget | null) => {
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
      node.toggleAttribute("data-broadcast-mask", isSensitive(node.value));
  };

  const visit = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node: Node | null = root; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) queue(node.parentNode);
      else if (node instanceof Element) {
        if (ranges.has(node)) dirty.add(node);
        scanField(node);
        const shadow = node.shadowRoot;
        if (shadow && node.isConnected && !observers.has(shadow)) observe(shadow);
        if (shadow && !node.isConnected && observers.has(shadow)) {
          disconnect(shadow);
          visit(shadow);
        }
      }
    }
  };

  const onInput = (event: Event) => scanField(event.target);

  const onChanges = (changes: MutationRecord[]) => {
    for (const change of changes) {
      if (change.type === "characterData") queue(change.target.parentNode);
      else if (change.type === "attributes") scanField(change.target);
      else {
        queue(change.target);
        change.removedNodes.forEach(visit);
        change.addedNodes.forEach(visit);
        scanField(change.target);
      }
    }
    flush();
  };

  function observe(root: Document | ShadowRoot) {
    const observer = new MutationObserver(onChanges);
    observers.set(root, observer);
    root.adoptedStyleSheets.push(sheet);
    const container = root instanceof Document ? root.body : root;
    visit(container);
    observer.observe(container, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ["value", "type"],
    });
    root.addEventListener("input", onInput, true);
    // A blur handler may restore a field's value without an input event.
    root.addEventListener("focusout", onInput);
  }

  function disconnect(root: Document | ShadowRoot) {
    observers.get(root)?.disconnect();
    observers.delete(root);
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter((held) => held !== sheet);
    root.removeEventListener("input", onInput, true);
    root.removeEventListener("focusout", onInput);
    for (const field of root.querySelectorAll("[data-broadcast-mask]"))
      field.removeAttribute("data-broadcast-mask");
  }

  observe(document);
  flush();
  return () => {
    for (const root of observers.keys()) disconnect(root);
    for (const root of ranges.keys()) clearRanges(root);
    registry?.delete("broadcast");
  };
}

let unmask: (() => void) | null = null;

/** Held by the page rather than a component, so a view that crashes stays masked. */
export function setBroadcastMask(on: boolean): void {
  if (on === (unmask !== null)) return;
  unmask?.();
  unmask = on ? maskBroadcastText() : null;
}

/** Text for outside the page, such as a desktop notification, where the mask can't cover it. */
export const broadcastText = (text: string): string =>
  unmask === null ? text : text.replace(SENSITIVE, "•••");
