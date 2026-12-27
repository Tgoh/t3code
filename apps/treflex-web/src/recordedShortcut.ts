import {
  createKeybindingShortcutMatcher,
  ctrlShiftPunctuationKey,
  duplicateSymbolLetterKey,
  isMacPlatform,
  shortcutKeyFromEvent,
  US_SHIFTED_TO_UNSHIFTED_KEYS,
} from "@t3tools/shared/keybindings";
import { getKeyboardLayoutMap } from "@t3tools/shared/keyboardLayout";

// Follows keybindingFromKeyboardEvent, with layoutCharacter, in
// apps/web/src/components/settings/KeybindingsSettings.logic.ts.

type IPress = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> &
  Partial<Pick<KeyboardEvent, "getModifierState">>;

const NAMED_KEYS: ReadonlySet<string> = new Set([
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "enter",
  "tab",
  "backspace",
  "delete",
  "home",
  "end",
  "insert",
  "pageup",
  "pagedown",
]);

function keyToken(key: string): string | null {
  const normalized = key.toLowerCase();
  if (normalized === " ") return "space";
  if (normalized === "escape") return "esc";
  if (normalized.length === 1 || /^f\d{1,2}$/.test(normalized)) return normalized;
  return NAMED_KEYS.has(normalized) ? normalized : null;
}

function recordedKey(event: IPress, platform: string): string {
  const layout = getKeyboardLayoutMap();
  const letter = duplicateSymbolLetterKey(event, layout);
  if (letter) return letter;
  const mac = isMacPlatform(platform);
  const physical = shortcutKeyFromEvent(event, mac && event.altKey ? layout : undefined);
  const typed = ctrlShiftPunctuationKey(event) ?? event.key.toLowerCase();
  if (typed.length !== 1 || (event.altKey && mac)) return physical;
  // A non-Latin letter stops matching once the person switches to a Latin layout.
  if (/^\p{L}$/u.test(typed) && !/\p{Script=Latin}/u.test(typed))
    return /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : physical;
  if (event.altKey) return physical;
  // Only the US layout's shifted glyphs, at their own keys: another layout can type the same
  // glyph without Shift, or somewhere else.
  const unshifted = event.shiftKey ? US_SHIFTED_TO_UNSHIFTED_KEYS.get(typed) : undefined;
  return unshifted === physical ? physical : typed;
}

/** The pressed chord as a keybinding rule writes it, or null for a modifier alone. */
export function recordedShortcut(event: IPress, platform: string): string | null {
  // AltGr text can look like a plain letter or a Ctrl+Alt chord that will never match this press.
  if (createKeybindingShortcutMatcher(event, platform).keys.size === 0) return null;
  const key = recordedKey(event, platform);
  // Matching resolves a dead letter key (Option+E on a US Mac) to its letter.
  const deadLetter =
    key === "dead" && (event.altKey || event.metaKey || event.ctrlKey)
      ? event.code.match(/^Key([A-Z])$/)?.[1]
      : undefined;
  const token = keyToken(deadLetter ?? key);
  if (token === null) return null;
  const mac = isMacPlatform(platform);
  return [
    ...(mac ? (event.metaKey ? ["mod"] : []) : event.ctrlKey ? ["mod"] : []),
    ...(mac ? (event.ctrlKey ? ["ctrl"] : []) : event.metaKey ? ["meta"] : []),
    ...(event.altKey ? ["alt"] : []),
    ...(event.shiftKey ? ["shift"] : []),
    token,
  ].join("+");
}
