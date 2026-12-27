/**
 * Where a menu button's click opens its menu: at the pointer, or under the button's row for a click
 * from the keyboard, whose coordinates are the window's corner.
 */
export function menuPoint(
  event: MouseEvent & { readonly currentTarget: Element },
  row: string,
): { X: number; Y: number } {
  if (event.detail !== 0) return { X: event.clientX, Y: event.clientY };
  const button = event.currentTarget;
  const bounds = (button.closest(row) ?? button).getBoundingClientRect();
  return { X: bounds.left, Y: bounds.bottom };
}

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
