import {
  isExpiredSnoozeRestoreFailure,
  planThreadUndo,
  type ThreadUndoStep,
} from "@t3tools/client-runtime/state/thread-undo";
import {
  action,
  type ActionGenerator,
  attempt,
  handOff,
  named,
  open,
  type OpenGenerator,
  select,
  startTimer,
  stopTimer,
} from "treflex";

import { loadArchived } from "./ArchivePage";
import { restoreDiscarded } from "./Drafts";
import { forgetSession, type IEnvironment, moveOn, tryThreadCommand } from "./Environment";
import { type IThreadCommand, sendThreadCommand } from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import { isSnoozed, subagentRequests } from "./Shell";

/** As stock's showThreadUndoNotice. */
const UNDO_VISIBLE_MS = 5_000;

type IPlannedUndo = "settle" | "snooze" | "unpin";
export type IUndoAction = "archive" | "discard" | IPlannedUndo;

export interface IUndoEntry {
  Action: IUndoAction;
  ThreadId: string;
  /** The thread shown in its place, or null when it wasn't the open one or stays where it is. */
  Place: string | null;
  /** The commands that put back a settle, snooze or unpin; empty for the others. */
  Steps: ThreadUndoStep[];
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
  yield* withdrawUndo(draft, entry.ThreadId, [entry.Action]);
  const undo = draft.Local.ThreadUndo;
  undo.Entries.push(entry);
  undo.Offers += 1;
  undo.Undone = null;
  yield* stopTimer(Expire, draft);
  yield* startTimer(Expire, draft, { everyMs: UNDO_VISIBLE_MS });
}

/** Drops what's on offer for a thread, or only the undos of `actions`. */
export function* withdrawUndo(
  draft: IEnvironment,
  threadId: string,
  actions?: readonly IUndoAction[],
): ActionGenerator {
  const undo = draft.Local.ThreadUndo;
  const kept = undo.Entries.filter(
    (entry) =>
      entry.ThreadId !== threadId || (actions !== undefined && !actions.includes(entry.Action)),
  );
  if (kept.length === undo.Entries.length) return;
  undo.Entries = kept;
  if (kept.length === 0) yield* stopTimer(Expire, draft);
}

const isPlanned = (kind: IThreadCommand["Kind"]): kind is IPlannedUndo =>
  kind === "settle" || kind === "snooze" || kind === "unpin";

/** What would undo a settle, snooze or unpin. Read it before the command changes the thread's row. */
export function* planUndo(
  draft: IEnvironment,
  threadId: string,
  kind: IThreadCommand["Kind"],
): ActionGenerator<IUndoEntry | null> {
  if (!isPlanned(kind)) return null;
  const shell = draft.Replica.Shell;
  const thread = shell.Threads[threadId];
  const now = yield* clockNowEffect();
  const requests = yield* select(subagentRequests, shell);
  const steps = planThreadUndo(
    kind,
    thread && {
      pinnedAt: thread.pinnedAt ?? null,
      pinOrderKey: thread.pinOrderKey ?? null,
      activeOrderKey: thread.activeOrderKey ?? null,
      unsettledAt: thread.unsettledAt ?? null,
      snoozedUntil: isSnoozed(thread, now, requests[threadId])
        ? (thread.snoozedUntil ?? null)
        : null,
    },
    { now: new Date(now).toISOString() },
  );
  return { Action: kind, ThreadId: threadId, Place: null, Steps: [...steps] };
}

// Follows the ThreadUndo.invalidate calls in apps/web/src/hooks/useThreadActions.ts.
/** The earlier undos of a thread that each command overtakes, which would fight it if they ran. */
const OVERTAKEN: Partial<Record<IThreadCommand["Kind"], readonly IUndoAction[]>> = {
  settle: ["unpin", "snooze"],
  unsettle: ["settle"],
  unsnooze: ["snooze"],
  pin: ["unpin", "settle", "snooze"],
  reorderPin: ["unpin"],
  archive: ["settle", "snooze", "unpin"],
  unarchive: ["archive"],
};

export function* withdrawOvertaken(
  draft: IEnvironment,
  threadId: string,
  kind: IThreadCommand["Kind"],
): ActionGenerator {
  const overtaken = OVERTAKEN[kind];
  if (overtaken !== undefined) yield* withdrawUndo(draft, threadId, overtaken);
}

// Follows runUndoPlan in apps/web/src/hooks/useThreadActions.ts and restoreSnooze in
// packages/client-runtime/src/state/threadUndo.ts.
function* runStep(
  draft: IEnvironment,
  threadId: string,
  step: ThreadUndoStep,
  isFirst: boolean,
): OpenGenerator<ServerError | null> {
  switch (step.action) {
    case "unsettle":
      return yield* tryThreadCommand(draft, threadId, {
        Kind: "unsettle",
        ...(step.restoreUnsettledAt !== undefined && {
          RestoreUnsettledAt: step.restoreUnsettledAt,
        }),
      });
    case "unsnooze":
      return yield* tryThreadCommand(draft, threadId, { Kind: "unsnooze" });
    case "pin":
      return yield* tryThreadCommand(draft, threadId, {
        Kind: "pin",
        ...(step.orderKey != null && { OrderKey: step.orderKey }),
      });
    case "reorderActive":
      return yield* tryThreadCommand(draft, threadId, {
        Kind: "reorderActive",
        OrderKey: step.orderKey,
      });
    case "snooze": {
      const until = step.snoozedUntil;
      // Sent past tryThreadCommand, which would offer to undo the undo.
      const [failure] = yield* attempt(
        open(sendThreadCommand(draft.EnvironmentId, threadId, { Kind: "snooze", Until: until })),
        ServerError,
      );
      if (!failure) return null;
      if (!isExpiredSnoozeRestoreFailure(failure, until)) return failure;
      return isFirst ? yield* tryThreadCommand(draft, threadId, { Kind: "unsnooze" }) : null;
    }
  }
}

function failureTitle({ Action: action, Steps: steps }: IUndoEntry): string {
  if (action === "snooze" && steps[0]?.action !== "snooze") return "Failed to wake thread";
  return `Failed to undo ${action}`;
}

function* undoOne(draft: IEnvironment, entry: IUndoEntry): OpenGenerator<boolean> {
  if (entry.Action === "discard") return yield* restoreDiscarded(draft, entry.ThreadId);
  let failure: ServerError | null = null;
  if (entry.Action === "archive")
    failure = yield* tryThreadCommand(draft, entry.ThreadId, { Kind: "unarchive" });
  for (const [index, step] of entry.Steps.entries()) {
    failure = yield* runStep(draft, entry.ThreadId, step, index === 0);
    if (failure !== null) break;
  }
  if (failure !== null) {
    yield* toastFailure(failureTitle(entry), failure);
    return false;
  }
  if (entry.Place !== null && draft.Local.SelectedThreadId === entry.Place)
    yield* moveOn(draft, entry.ThreadId);
  return true;
}

/** Undoes what the notice names, reopening an archived thread that was open unless the person moved on. */
export const undoLatest = action(function* undoLatest(draft: IEnvironment): OpenGenerator {
  const undo = draft.Local.ThreadUndo;
  const held = undoGroup(undo).map((entry) => ({
    ...entry,
    Steps: entry.Steps.map((step) => ({ ...step })),
  }));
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
