import { withinBounds } from "./floating";

const TRIGGER = 'button[aria-haspopup="menu"]';
const ITEM =
  '[role="menuitem"]:not([aria-haspopup]),[role="menuitemcheckbox"],[role="menuitemradio"]';
const POSITIONER = '[data-slot="menu-positioner"]';
/** Base UI's: a release sooner than this is the click that opened the menu, not a drag. */
const RELEASE_SELECT_MS = 200;

const closers = new WeakMap<Element, () => void>();
let pressed: Element | null = null;

/** Registers how the menu a trigger opens is closed, for a press on it or a release off it. */
export function onMenuPressClose(trigger: Element, close: () => void): void {
  closers.set(trigger, close);
}

/** Whether the mouse is held down on this trigger, so its menu opens with nothing highlighted. */
export const isMenuPressed = (trigger: Element | null) => trigger !== null && trigger === pressed;

const closest = (target: EventTarget | null, selector: string) =>
  target instanceof Element ? target.closest<HTMLElement>(selector) : null;

/**
 * Base UI's mouse handling for menu triggers: a press opens or closes the menu, and dragging onto
 * an item and releasing picks it. Covers every `aria-haspopup="menu"` button, whose `onClick`
 * opens its menu, by running that `onClick` on the press and dropping the click that follows.
 */
export function installMenuPress(): () => void {
  let pointerType = "";
  let handled: Element | null = null;
  let stopRelease = () => {};

  const release = (trigger: Element, pressedAt: number, opening: boolean) => {
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 0) return;
      stopRelease();
      const onTrigger = event.target instanceof Node && trigger.contains(event.target);
      if (!onTrigger) handled = null;
      if (!opening || onTrigger || trigger.getAttribute("aria-expanded") !== "true") return;
      if (closest(event.target, POSITIONER) === null) {
        if (!withinBounds(event, trigger)) closers.get(trigger)?.();
        return;
      }
      const item = closest(event.target, ITEM);
      if (item === null || event.timeStamp - pressedAt < RELEASE_SELECT_MS) return;
      item.dispatchEvent(
        new PointerEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
          detail: 1,
          pointerType: "mouse",
          clientX: event.clientX,
          clientY: event.clientY,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        }),
      );
    };
    document.addEventListener("mouseup", onMouseUp, true);
    stopRelease = () => {
      document.removeEventListener("mouseup", onMouseUp, true);
      pressed = null;
      stopRelease = () => {};
    };
  };

  const onPointerDown = (event: PointerEvent) => {
    pointerType = event.pointerType;
  };
  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    stopRelease();
    handled = null;
    // A tap's compatibility mousedown is left to its click.
    if (pointerType !== "mouse") return;
    const trigger = closest(event.target, TRIGGER);
    if (trigger === null || trigger.matches(':disabled,[aria-disabled="true"]')) return;
    // Otherwise the browser focuses the trigger after the menu has taken focus.
    event.preventDefault();
    const close = closers.get(trigger);
    const opening = trigger.getAttribute("aria-expanded") !== "true";
    pressed = trigger;
    release(trigger, event.timeStamp, opening);
    if (opening || close === undefined) {
      trigger.dispatchEvent(
        new PointerEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
          detail: 1,
          pointerType: "mouse",
        }),
      );
    } else {
      close();
    }
    handled = trigger;
  };
  const onClick = (event: MouseEvent) => {
    if (handled === null || event.detail === 0) return;
    if (!(event.target instanceof Node) || !handled.contains(event.target)) return;
    handled = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("click", onClick, true);
  return () => {
    stopRelease();
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("mousedown", onMouseDown, true);
    document.removeEventListener("click", onClick, true);
  };
}
