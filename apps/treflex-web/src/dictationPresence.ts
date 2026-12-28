import { createEffect, createSignal, onSettled } from "solid-js";

import { TOGGLE_DICTATION_EVENT } from "./composerFocus";

/** On a field that takes the dictation shortcut from the message box while it has focus. */
export const DICTATES = "[data-dictates]";

const [shown, setShown] = createSignal<readonly string[]>([]);

/** Whether a draft's own dictation controls are on screen; `owner` is from `draftOwner`. */
export const draftShown = (owner: string): boolean => shown().includes(owner);

export function useShowsDraft(owner: () => string | null) {
  createEffect(owner, (key) => {
    if (key === null) return;
    setShown((held) => [...held, key]);
    return () =>
      setShown((held) => {
        const at = held.indexOf(key);
        return held.filter((_, index) => index !== at);
      });
  });
}

export function useDictationKeys(
  toggle: () => void,
  escape: (event: KeyboardEvent, composingIn: EventTarget | null) => void,
) {
  onSettled(() => {
    let composingIn: EventTarget | null = null;
    const onCompositionStart = (event: CompositionEvent) => {
      composingIn = event.target;
    };
    const onCompositionEnd = () => {
      composingIn = null;
    };
    const onKeyDown = (event: KeyboardEvent) => escape(event, composingIn);
    window.addEventListener(TOGGLE_DICTATION_EVENT, toggle);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("compositionstart", onCompositionStart, true);
    window.addEventListener("compositionend", onCompositionEnd, true);
    return () => {
      window.removeEventListener(TOGGLE_DICTATION_EVENT, toggle);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("compositionstart", onCompositionStart, true);
      window.removeEventListener("compositionend", onCompositionEnd, true);
    };
  });
}
