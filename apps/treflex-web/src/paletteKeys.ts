/**
 * What a key in the palette's input does beyond typing: step back out of a submenu, or be
 * ignored. Null leaves it to the input and the app's key dispatcher.
 * Follows `onOpenChange` and `handleKeyDown` in apps/web/src/components/CommandPalette.tsx.
 */
export function paletteKey(
  event: Pick<KeyboardEvent, "key" | "repeat" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">,
  view: { InSubmenu: boolean; Query: string },
): "back" | "ignore" | null {
  if (event.key === "Escape") {
    if (event.repeat) return "ignore";
    return view.InSubmenu ? "back" : null;
  }
  if (
    event.key === "Backspace" &&
    view.InSubmenu &&
    view.Query === "" &&
    !event.repeat &&
    !(event.ctrlKey || event.shiftKey || event.altKey || event.metaKey)
  )
    return "back";
  return null;
}
