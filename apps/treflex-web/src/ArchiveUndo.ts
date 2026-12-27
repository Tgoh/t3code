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
import { type IEnvironment, moveOn, tryThreadCommand } from "./Environment";
import { toastFailure } from "./Infrastructure/toasts";

/** As stock's showThreadUndoNotice. */
const UNDO_VISIBLE_MS = 5_000;

export interface IArchiveUndo {
  /** The threads the notice can bring back, oldest first. */
  Entries: Array<{
    ThreadId: string;
    /** The thread shown in its place, or null when it wasn't the open one. */
    Place: string | null;
  }>;
  /** Counts the archives offered, so a view can tell a new offer from the last. */
  Offers: number;
  /** How many threads the last undo brought back, for a screen reader to hear. */
  Undone: number;
}

export const getDefaultArchiveUndo = (): IArchiveUndo => ({ Entries: [], Offers: 0, Undone: 0 });

export const Expire = action(function* runExpire(draft: IEnvironment): ActionGenerator {
  yield* stopTimer(Expire, draft);
  draft.Local.ArchiveUndo.Entries = [];
});

// Follows showThreadUndoNotice in apps/web/src/hooks/showThreadUndoNotice.ts.
/** Offers to undo an archive for five seconds, grouped with any still on offer. */
export function* offerUndo(
  draft: IEnvironment,
  threadId: string,
  place: string | null,
): ActionGenerator {
  yield* withdrawUndo(draft, threadId);
  const undo = draft.Local.ArchiveUndo;
  undo.Entries.push({ ThreadId: threadId, Place: place });
  undo.Offers += 1;
  undo.Undone = 0;
  yield* stopTimer(Expire, draft);
  yield* startTimer(Expire, draft, { everyMs: UNDO_VISIBLE_MS });
}

/** Drops a thread that was deleted or unarchived another way. */
export function* withdrawUndo(draft: IEnvironment, threadId: string): ActionGenerator {
  const undo = draft.Local.ArchiveUndo;
  if (!undo.Entries.some((entry) => entry.ThreadId === threadId)) return;
  undo.Entries = undo.Entries.filter((entry) => entry.ThreadId !== threadId);
  if (undo.Entries.length === 0) yield* stopTimer(Expire, draft);
}

/** Brings back the threads on offer, and reopens the one that was open unless the person moved on. */
export const undoArchive = action(function* undoArchive(draft: IEnvironment): OpenGenerator {
  const held = draft.Local.ArchiveUndo.Entries.map((entry) => ({ ...entry }));
  if (held.length === 0) return;
  yield* stopTimer(Expire, draft);
  draft.Local.ArchiveUndo.Entries = [];
  let undone = 0;
  for (const { ThreadId: threadId, Place: place } of held) {
    const failure = yield* tryThreadCommand(draft, threadId, { Kind: "unarchive" });
    if (failure !== null) {
      yield* toastFailure("Failed to undo archive", failure);
      continue;
    }
    undone += 1;
    if (place !== null && draft.Local.SelectedThreadId === place) yield* moveOn(draft, threadId);
  }
  draft.Local.ArchiveUndo.Undone = undone;
  const page = draft.Local.ArchivePage;
  if (page !== null && undone > 0) yield* handOff(loadArchived(page));
});

named("ArchiveUndo", { Expire });
