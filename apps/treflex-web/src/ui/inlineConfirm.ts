import { createSignal, onCleanup } from "solid-js";

// Follows apps/web/src/components/pullRequest/useInlineActionConfirm.ts.

const ARMED_MS = 3000;
const PRESS_GUARD_MS = 500;

/**
 * Makes a button ask before it acts: the first press arms it, and a second one confirms, unless
 * it's the rest of a double-click or a held key. It disarms after a moment, on Escape, or as the
 * person turns to anything else. Each button needs its own.
 */
export function useInlineConfirm() {
  const [armed, setArmed] = createSignal(false);
  let arming: AbortController | null = null;
  let armedAt = 0;
  const disarm = () => {
    if (arming === null) return;
    arming.abort();
    arming = null;
    setArmed(false);
  };
  const arm = (button: HTMLElement) => {
    arming = new AbortController();
    armedAt = performance.now();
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
        // A held key clicks again at each repeat, and that click doesn't say it's one.
        const held = event.repeat && (event.key === "Enter" || event.key === " ");
        if (event.key !== "Escape" && !held) return;
        event.preventDefault();
        event.stopPropagation();
        if (!held) disarm();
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
      if (event.detail > 1 || performance.now() - armedAt < PRESS_GUARD_MS) return;
      disarm();
      confirm();
    },
  };
}
