import { isMacPlatform } from "@t3tools/shared/keybindings";

// Follows isTerminalClearShortcut, terminalDeleteShortcutData and terminalNavigationShortcutData in
// apps/web/src/keybindings.ts, and terminalPromptNavigationData in
// apps/web/src/components/ThreadTerminalDrawer.tsx, which also edit the line on a Windows host.

const WORD_BACKWARD = "\u001bb";
const WORD_FORWARD = "\u001bf";
const LINE_START = "\u0001";
const LINE_END = "\u0005";
const DELETE_TO_LINE_START = "\u0015";
const CLEAR = "\u000c";

type IKeyPress = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** What a key that moves, deletes or clears sends to the shell, or null when the emulator decides. */
export function terminalKeyData(
  event: IKeyPress,
  terminal: { Platform: string; WindowsHost: boolean; AlternateScreen: boolean },
): string | null {
  if (event.shiftKey) return null;
  const alt = event.altKey && !event.ctrlKey && !event.metaKey;
  const control = event.ctrlKey && !event.altKey && !event.metaKey;
  const command =
    isMacPlatform(terminal.Platform) && event.metaKey && !event.altKey && !event.ctrlKey;
  const key = event.key.toLowerCase();
  if ((key === "l" && control) || (key === "k" && command)) return CLEAR;
  // PowerShell binds none of the rest: Alt+Left would type a "b", and Cmd+Left select the line.
  if (terminal.WindowsHost) return null;
  if (key === "backspace") return command ? DELETE_TO_LINE_START : null;
  if (terminal.AlternateScreen) return null;
  if (key === "arrowleft") return alt ? WORD_BACKWARD : command ? LINE_START : null;
  if (key === "arrowright") return alt ? WORD_FORWARD : command ? LINE_END : null;
  return null;
}
