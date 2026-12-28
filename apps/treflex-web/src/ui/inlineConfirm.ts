import { createSignal, onCleanup } from "solid-js";

// Follows apps/web/src/components/pullRequest/useInlineActionConfirm.ts.

const ARMED_MS = 3000;

/**
 * Makes a button ask before it acts: the first press arms it, and a second one confirms. It
 * disarms after a moment, on Escape, or as the person turns to anything else. Each button needs
 * its own.
 */
export function useInlineConfirm() {
  const [armed, setArmed] = createSignal(false);
  let arming: AbortController | null = null;
  const disarm = () => {
    if (arming === null) return;
    arming.abort();
    arming = null;
    setArmed(false);
  };
  const arm = (button: HTMLElement) => {
    arming = new AbortController();
    const { signal } = arming;
    const view = button.ownerDocument.defaultView ?? window;
    button.ownerDocument.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target instanceof Node && !button.contains(event.target)) disarm();
      },
      { capture: true, signal },
    );
    view.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        disarm();
      },
      { capture: true, signal },
    );
    view.addEventListener("blur", disarm, { signal });
    const timer = setTimeout(disarm, ARMED_MS);
    signal.addEventListener("abort", () => clearTimeout(timer));
    setArmed(true);
  };
  onCleanup(() => arming?.abort());
  return {
    armed,
    disarm,
    press: (event: MouseEvent, confirm: () => void) => {
      if (arming === null) {
        arm(event.currentTarget as HTMLElement);
        return;
      }
      disarm();
      confirm();
    },
  };
}
