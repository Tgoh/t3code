import { type Accessor, createEffect, createSignal, onSettled } from "solid-js";

import { isEditable } from "./keybindings";

/** Shift alone, as the Pull requests page's quick actions need it. */
export const isShiftOnly = (
  event: Pick<MouseEvent, "shiftKey" | "metaKey" | "ctrlKey" | "altKey">,
): boolean => event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;

// Follows apps/web/src/shortcutModifierState.ts, for Shift and away from text fields.
/** Whether Shift alone is held, outside a text field. */
export function createShiftHeld(): Accessor<boolean> {
  const [held, setHeld] = createSignal(false);
  const release = () => {
    setHeld(false);
  };
  const onKey = (event: KeyboardEvent) => {
    setHeld(!isEditable(event.target) && isShiftOnly(event));
  };
  const onFocus = (event: FocusEvent) => {
    if (isEditable(event.target)) release();
  };
  onSettled(() => {
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("focusin", onFocus);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("focusin", onFocus);
      window.removeEventListener("blur", release);
    };
  });
  // Another program can take the key's release, which would leave the actions showing.
  const onPointer = (event: PointerEvent) => {
    if (!event.shiftKey) release();
  };
  createEffect(held, (on) => {
    if (!on) return undefined;
    window.addEventListener("pointermove", onPointer, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("pointermove", onPointer, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  });
  return held;
}
