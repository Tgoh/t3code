// Follows apps/web/src/speech/useDictationShortcut.ts.
import type { VoiceShortcutMode } from "@t3tools/contracts";

const HOLD_THRESHOLD_MS = 300;

const finishesOnRelease = (mode: VoiceShortcutMode, heldMs: number) =>
  mode === "hold" || (mode === "auto" && heldMs >= HOLD_THRESHOLD_MS);

let endHold: (() => void) | null = null;

/** Follows a press of the dictation shortcut until it's let go, and runs `release` if that ends it. */
export function holdDictation(
  event: KeyboardEvent,
  mode: VoiceShortcutMode,
  release: () => void,
): void {
  endHold?.();
  if (mode === "toggle") return;
  const code = event.code || event.key;
  const modifiers = ["Alt", "Control", "Meta", "Shift"].filter((key) =>
    event.getModifierState(key),
  );
  const pressedAt = performance.now();
  const end = () => {
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", letGo);
    endHold = null;
  };
  const letGo = () => {
    end();
    if (finishesOnRelease(mode, performance.now() - pressedAt)) release();
  };
  const onKeyUp = (up: KeyboardEvent) => {
    // macOS can leave out the letter's keyup while Command is held, so a modifier's ends it too.
    if ((up.code || up.key) === code || modifiers.includes(up.key)) letGo();
  };
  const onKeyDown = (down: KeyboardEvent) => {
    if (down.key === "Escape") end();
  };
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", letGo);
  endHold = end;
}
