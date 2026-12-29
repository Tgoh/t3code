import { createSignal, onCleanup, untrack } from "solid-js";

const HOVER_OPEN_MS = 300;
// Long enough to cross the gap between the trigger and the popup.
const HOVER_CLOSE_MS = 150;

/**
 * Base UI's `openOnHover`: a mouse hover opens the popover and leaving closes it, while a press
 * keeps it. Spread `trigger` on what opens it and `popup` on the `PopoverPopup`.
 */
export function createHoverPopover() {
  const [opened, setOpened] = createSignal<"hover" | "press" | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (next: () => void, delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(next, delay);
  };
  const enter = (event: PointerEvent) => {
    if (event.pointerType === "mouse")
      settle(() => setOpened((current) => current ?? "hover"), HOVER_OPEN_MS);
  };
  const leave = (event: PointerEvent) => {
    if (event.pointerType === "mouse")
      settle(() => setOpened((current) => (current === "hover" ? null : current)), HOVER_CLOSE_MS);
  };
  const close = () => {
    clearTimeout(timer);
    setOpened(null);
  };
  onCleanup(() => clearTimeout(timer));
  return {
    isOpen: () => opened() !== null,
    close,
    trigger: {
      onPointerEnter: enter,
      onPointerLeave: leave,
      onClick: () => {
        clearTimeout(timer);
        setOpened((current) => (current === "press" ? null : "press"));
      },
    },
    popup: {
      onPointerEnter: enter,
      onPointerLeave: leave,
      onClose: close,
      // Opened by hover, it leaves focus where it is, such as in a field being typed in.
      initialFocus: () =>
        untrack(opened) === "hover" ? (document.activeElement as HTMLElement | null) : null,
    },
  };
}
