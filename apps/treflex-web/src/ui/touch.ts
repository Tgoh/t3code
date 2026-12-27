import { COARSE_POINTER_QUERY } from "../viewport";

let lastPointerType = "";
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (event) => (lastPointerType = event.pointerType), true);
  document.addEventListener("keydown", () => (lastPointerType = ""), true);
}

export const lastPressWasTouch = (): boolean => lastPointerType === "touch";

/** Whether focusing a text field would raise an on-screen keyboard. */
export const raisesKeyboard = (): boolean =>
  lastPressWasTouch() || window.matchMedia(COARSE_POINTER_QUERY).matches;
