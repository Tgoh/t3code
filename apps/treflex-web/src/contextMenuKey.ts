// Follows openContextMenuFromKeyboard in apps/web/src/contextMenuSource.ts.

/**
 * Chromium on macOS turns neither Shift+F10 nor the ContextMenu key into a `contextmenu` event,
 * so the key dispatches one under the element. Preventing the key keeps other platforms from
 * opening the menu a second time.
 */
export function openContextMenuFromKeyboard(
  event: KeyboardEvent & { readonly currentTarget: Element },
): void {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const bounds = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left,
      clientY: bounds.bottom,
    }),
  );
}
