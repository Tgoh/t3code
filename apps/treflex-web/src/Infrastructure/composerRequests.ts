import { defineEffect, type Effect, implementation } from "treflex";

import {
  COMPOSER_CARET_EVENT,
  FOCUS_OPEN_COMPOSER_EVENT,
  type IComposerCaret,
  type IComposerCaretRequest,
} from "../composerFocus";
import { isEditable } from "../keybindings";
import { ON_SCREEN_KEYBOARD_QUERY } from "../viewport";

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

interface IFocusLandedComposer extends Effect {
  $Type: "focusLandedComposer";
}

/** Puts the caret in the box of a new thread nobody asked for, unless it's in use or raises a keyboard. */
export const focusLandedComposerEffect = defineEffect<IFocusLandedComposer, void>(
  "focusLandedComposer",
  { settles: "sync" },
);

export const focusLandedComposerImpl = implementation(focusLandedComposerEffect, () => {
  if (isEditable(document.activeElement)) return;
  if (window.matchMedia(ON_SCREEN_KEYBOARD_QUERY).matches) return;
  window.dispatchEvent(new CustomEvent(FOCUS_OPEN_COMPOSER_EVENT));
});
