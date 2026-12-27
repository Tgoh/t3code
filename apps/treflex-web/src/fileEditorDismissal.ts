// Follows apps/web/src/components/files/fileEditorDismissal.ts, without its line comments.

const shadowRootOf = (root: HTMLElement): ShadowRoot | null =>
  root.querySelector("diffs-container")?.shadowRoot ?? null;

function clearNativeSelection(root: HTMLElement): void {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const shadowRoot = shadowRootOf(root);
  let node: Node | null = selection.anchorNode;
  try {
    if (shadowRoot)
      node = selection.getComposedRanges({ shadowRoots: [shadowRoot] })[0]?.startContainer ?? null;
  } catch {
    // Browsers without composed ranges report the host, which `contains` accepts too.
  }
  if (node && (root.contains(node) || shadowRoot?.contains(node))) selection.removeAllRanges();
}

/**
 * Escape, and a press outside the editor in `root`, take its caret and selection away. Returns that
 * as a function too, and what stops it listening.
 */
export function installFileEditorDismissal(
  root: HTMLElement,
  clearSelections: () => void,
  /** True for an event to leave alone. */
  ignores: (event: Event) => boolean,
) {
  const dismiss = () => {
    clearSelections();
    const focused = shadowRootOf(root)?.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
    // Pierre moves its own caret on Shift+Arrow, so a stale native one would swallow the next click.
    clearNativeSelection(root);
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!event.composedPath().includes(root) && !ignores(event)) dismiss();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || ignores(event)) return;
    if (!shadowRootOf(root)?.activeElement?.hasAttribute("data-content")) return;
    event.stopImmediatePropagation();
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    dismiss();
  };
  const doc = root.ownerDocument;
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown, true);
  const stop = () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown, true);
  };
  return { dismiss, stop };
}
