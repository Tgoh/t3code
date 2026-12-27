import { defineEffect, type Effect, implementation } from "treflex";

import {
  COMPOSER_CARET_EVENT,
  FOCUS_OPEN_COMPOSER_EVENT,
  type IComposerCaret,
  type IComposerCaretRequest,
} from "../composerFocus";

interface IFocusComposer extends Effect {
  $Type: "focusComposer";
}

interface IComposerCaretEffect extends Effect {
  $Type: "composerCaret";
  ThreadId: string;
}

/** Where the thread's message box has its caret; null when it isn't on screen or can't take text. */
export const composerCaretEffect = defineEffect<IComposerCaretEffect, IComposerCaret | null>(
  "composerCaret",
  { settles: "sync" },
);

export const composerCaretImpl = implementation(composerCaretEffect, ({ ThreadId }) => {
  const request: IComposerCaretRequest = { ThreadId, Caret: null };
  window.dispatchEvent(new CustomEvent(COMPOSER_CARET_EVENT, { detail: request }));
  return request.Caret;
});

/** Puts the caret in the message box of the thread an action just opened. */
export const focusComposerEffect = defineEffect<IFocusComposer, void>("focusComposer", {
  settles: "sync",
});

export const focusComposerImpl = implementation(focusComposerEffect, () => {
  window.dispatchEvent(new CustomEvent(FOCUS_OPEN_COMPOSER_EVENT));
});
