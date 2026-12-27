import {
  action,
  type ActionGenerator,
  handOff,
  named,
  type OpenGenerator,
  startTimer,
  stopTimer,
} from "treflex";

import { loadArchived } from "./ArchivePage";
import { restoreDiscarded } from "./Drafts";
import { forgetSession, type IEnvironment, moveOn, tryThreadCommand } from "./Environment";
import { toastFailure } from "./Infrastructure/toasts";

/** As stock's showThreadUndoNotice. */
const UNDO_VISIBLE_MS = 5_000;

export type IUndoAction = "archive" | "discard";

export interface IUndoEntry {
  Action: IUndoAction;
  ThreadId: string;
  /** The thread shown in its place, or null when it wasn't the open one. */
  Place: string | null;
}

export interface IUndoGroup {
  Action: IUndoAction;
  Count: number;
}

export interface IThreadUndo {
  /** What can still be undone, oldest first. */
  Entries: IUndoEntry[];
  /** Counts the offers, so a view can tell a new one from the last. */
  Offers: number;
  /** What the last undo brought back, for a screen reader to hear. */
  Undone: IUndoGroup | null;
}

export const getDefaultThreadUndo = (): IThreadUndo => ({ Entries: [], Offers: 0, Undone: null });

/** The entries the notice names and one undo brings back: the newest and those alike before it. */
export function undoGroup(undo: IThreadUndo): IUndoEntry[] {
  const action = undo.Entries.at(-1)?.Action;
  return undo.Entries.slice(undo.Entries.findLastIndex((entry) => entry.Action !== action) + 1);
}

export const Expire = action(function* runExpire(draft: IEnvironment): ActionGenerator {
  yield* stopTimer(Expire, draft);
  const lapsed = draft.Local.ThreadUndo.Entries.filter((entry) => entry.Action === "discard").map(
    (entry) => entry.ThreadId,
  );
  draft.Local.ThreadUndo.Entries = [];
  for (const threadId of lapsed) yield* forgetSession(draft, threadId);
});

// Follows showThreadUndoNotice in apps/web/src/hooks/showThreadUndoNotice.ts.
/** Offers to undo an action for five seconds, along with any still on offer. */
export function* offerUndo(draft: IEnvironment, entry: IUndoEntry): ActionGenerator {
  yield* withdrawUndo(draft, entry.ThreadId);
  const undo = draft.Local.ThreadUndo;
  undo.Entries.push(entry);
  undo.Offers += 1;
  undo.Undone = null;
  yield* stopTimer(Expire, draft);
  yield* startTimer(Expire, draft, { everyMs: UNDO_VISIBLE_MS });
}

/** Drops a thread that was deleted or brought back another way. */
export function* withdrawUndo(draft: IEnvironment, threadId: string): ActionGenerator {
  const undo = draft.Local.ThreadUndo;
  if (!undo.Entries.some((entry) => entry.ThreadId === threadId)) return;
  undo.Entries = undo.Entries.filter((entry) => entry.ThreadId !== threadId);
  if (undo.Entries.length === 0) yield* stopTimer(Expire, draft);
}

function* undoOne(draft: IEnvironment, entry: IUndoEntry): OpenGenerator<boolean> {
  if (entry.Action === "discard") return yield* restoreDiscarded(draft, entry.ThreadId);
  const failure = yield* tryThreadCommand(draft, entry.ThreadId, { Kind: "unarchive" });
  if (failure !== null) {
    yield* toastFailure("Failed to undo archive", failure);
    return false;
  }
  if (entry.Place !== null && draft.Local.SelectedThreadId === entry.Place)
    yield* moveOn(draft, entry.ThreadId);
  return true;
}

/** Undoes what the notice names, reopening the thread that was open unless the person moved on. */
export const undoLatest = action(function* undoLatest(draft: IEnvironment): OpenGenerator {
  const undo = draft.Local.ThreadUndo;
  const held = undoGroup(undo).map((entry) => ({ ...entry }));
  const kind = held[0]?.Action;
  if (kind === undefined) return;
  undo.Entries = undo.Entries.slice(0, undo.Entries.length - held.length);
  if (undo.Entries.length === 0) yield* stopTimer(Expire, draft);
  let undone = 0;
  for (const entry of held) if (yield* undoOne(draft, entry)) undone += 1;
  draft.Local.ThreadUndo.Undone = undone === 0 ? null : { Action: kind, Count: undone };
  const page = draft.Local.ArchivePage;
  if (page !== null && kind === "archive" && undone > 0) yield* handOff(loadArchived(page));
});

named("ThreadUndo", { Expire });
