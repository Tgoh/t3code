// Follows apps/web/src/pierre-tree-theme.ts.

/** The row an event landed on, which is inside the tree's shadow root. */
export const rowOf = (event: Event): HTMLElement | null =>
  event
    .composedPath()
    .find(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && node.hasAttribute("data-item-path"),
    ) ?? null;

/** Clipped names can't be scrolled to, so a clipped row gets its full name as its title. */
export function titleClippedRow(event: Event) {
  const row = rowOf(event);
  if (row === null) return;
  const label = row.getAttribute("aria-label");
  const clipped = [...row.querySelectorAll<HTMLElement>("[data-truncate-content='visible']")].some(
    (element) => element.scrollWidth > element.clientWidth,
  );
  if (label !== null && clipped) row.title = label;
  else row.removeAttribute("title");
}

export function styleTree(element: HTMLElement) {
  element.classList.add("min-h-0", "flex-1", "overflow-hidden");
  for (const [name, value] of [
    ["--trees-fg-override", "var(--contrast-foreground)"],
    ["--trees-fg-muted-override", "var(--contrast-muted-foreground)"],
    ["--trees-status-ignored-override", "var(--contrast-muted-foreground)"],
  ] as const)
    element.style.setProperty(name, value);
}
