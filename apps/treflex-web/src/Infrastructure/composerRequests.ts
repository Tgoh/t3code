import { defineEffect, type Effect, implementation } from "treflex";

import { FOCUS_OPEN_COMPOSER_EVENT } from "../composerFocus";

interface IFocusComposer extends Effect {
  $Type: "focusComposer";
}

/** Puts the caret in the message box of the thread an action just opened. */
export const focusComposerEffect = defineEffect<IFocusComposer, void>("focusComposer", {
  settles: "sync",
});

export const focusComposerImpl = implementation(focusComposerEffect, () => {
  window.dispatchEvent(new CustomEvent(FOCUS_OPEN_COMPOSER_EVENT));
});
