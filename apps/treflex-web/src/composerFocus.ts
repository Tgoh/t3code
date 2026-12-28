import type { IReplyRecord } from "./reply";

export const FOCUS_COMPOSER_EVENT = "treflex:focus-composer";

/** Asks the app to focus whichever message box is open, except on a phone, as New thread does. */
export const FOCUS_OPEN_COMPOSER_EVENT = "treflex:focus-open-composer";

/** The dictation shortcut, for the composer on screen, which alone knows its caret. */
export const TOGGLE_DICTATION_EVENT = "treflex:toggle-dictation";

export const TYPE_INTO_COMPOSER_EVENT = "treflex:type-into-composer";

export interface ITypedText {
  Text: string;
  /** Pasted text, which a long paste folds into an attachment as it would in the prompt. */
  Paste: boolean;
  Bypass: boolean;
  /** The clipboard of a paste, whose files the composer attaches. */
  Data?: DataTransfer;
}

/** Appends text to the composer on screen and focuses it, and says whether one took it. */
export function typeIntoComposer(typed: ITypedText): boolean {
  return !window.dispatchEvent(
    new CustomEvent(TYPE_INTO_COMPOSER_EVENT, { detail: typed, cancelable: true }),
  );
}

/** Asks the thread's composer, if one is on screen, for its caret in the message. */
export const COMPOSER_CARET_EVENT = "treflex:composer-caret";

export interface IComposerCaret {
  Text: string;
  At: number;
}

export interface IComposerCaretRequest {
  ThreadId: string;
  Caret: IComposerCaret | null;
}

/** Asks the thread's composer to read a file and attach it. */
export const ATTACH_TO_COMPOSER_EVENT = "treflex:attach-to-composer";

export interface IAttachToComposer {
  ThreadId: string;
  Read: () => Promise<File>;
  /** What the composer that took it is doing; null while none has. */
  Taken: Promise<boolean> | null;
}

/** Asks the thread's composer to attach what was just recorded. */
export const ATTACH_RECORDING_EVENT = "treflex:attach-recording";

export interface IAttachRecording {
  ThreadId: string;
  File: File;
  /** Whether it was attached; null while no composer has taken it. */
  Taken: Promise<boolean> | null;
}

/** Asks the thread's composer to reply to a response and take the focus. */
export const REPLY_EVENT = "treflex:reply";

export interface IReplyRequest {
  ThreadId: string;
  Record: IReplyRecord;
  /** Set by the composer that took it. */
  Taken: boolean;
}

/** Asks the thread's queue to open with this message's editor focused. */
export const EDIT_QUEUED_EVENT = "treflex:edit-queued";

export interface IEditQueued {
  ThreadId: string;
  RunId: string;
}

/**
 * Asks the thread's composer to expand and put the caret at the end, once the restored text has
 * rendered. An event, because a collapsed phone composer hides its prompt and only it can expand.
 */
export function focusComposerAtEnd(threadId: string): void {
  requestAnimationFrame(() =>
    window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT, { detail: threadId })),
  );
}
