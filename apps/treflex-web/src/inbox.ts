// Follows createInboxReturnTracker in packages/client-runtime/src/state/threadInbox.ts.

/** How long a thread that stopped working keeps reading as working. */
const WORKING_EXIT_GRACE_MS = 2_000;

/** A run that ended this long ago has no continuation about to start, so its thread gets no grace. */
const STALE_EXIT_MS = 60_000;

export interface IInboxEntry {
  Working: boolean;
  Deadline: number | null;
  /** The completion the thread returns at once its grace ends. */
  ReturnAt: number | null;
  /** The sections that would move the thread, while it works or is held. */
  Placement: string | null;
  EndedAt: number | null;
  OrderedAt: string | null;
}

export interface IInbox {
  Entries: Record<string, IInboxEntry>;
  /** When each thread last stopped reading as working, by id. */
  Returns: Record<string, number>;
}

/** One thread as the tracker sees it. */
export interface IInboxFacts {
  Id: string;
  /** `threadWorking`, except while the open row keeps its place. */
  Working: boolean;
  /** It asks for the user: a request, a failure, a guest message or a plan to act on. */
  Actionable: boolean;
  /** Archived, deleted, settled or snoozed. */
  Excluded: boolean;
  Placement: string | null;
  /** When its latest run ended, if it did. */
  EndedAt: number | null;
  /** `activeOrderAt`: when a user last moved it. */
  OrderedAt: string | null;
}

const sameEntry = (left: IInboxEntry, right: IInboxEntry) =>
  left.Working === right.Working &&
  left.Deadline === right.Deadline &&
  left.ReturnAt === right.ReturnAt &&
  left.Placement === right.Placement &&
  left.EndedAt === right.EndedAt &&
  left.OrderedAt === right.OrderedAt;

export function observeInbox(inbox: IInbox, threads: readonly IInboxFacts[], now: number): void {
  const present = new Set<string>();
  for (const thread of threads) {
    present.add(thread.Id);
    const previous = inbox.Entries[thread.Id];
    const placement = thread.Working || previous?.Working ? thread.Placement : null;
    let deadline: number | null = null;
    let returnAt: number | null = null;
    if (!thread.Working && previous?.Working === true) {
      // Background work can return without a new completion, so it keeps the one it had.
      returnAt = thread.EndedAt !== previous.EndedAt ? thread.EndedAt : previous.ReturnAt;
      const moved = previous.Placement !== placement;
      const endedLongAgo =
        thread.EndedAt !== null &&
        thread.EndedAt <= now - STALE_EXIT_MS &&
        thread.EndedAt !== previous.EndedAt;
      if (!thread.Actionable && !moved && !thread.Excluded && !endedLongAgo)
        deadline = previous.Deadline ?? now + WORKING_EXIT_GRACE_MS;
    }
    const working = thread.Working || (deadline !== null && deadline > now);
    if (previous?.Working === true && !working) inbox.Returns[thread.Id] = returnAt ?? now;
    if (previous !== undefined && previous.OrderedAt !== thread.OrderedAt)
      delete inbox.Returns[thread.Id];
    const next: IInboxEntry = {
      Working: working,
      Deadline: working ? deadline : null,
      ReturnAt: working ? returnAt : null,
      Placement: placement,
      EndedAt: thread.EndedAt,
      OrderedAt: thread.OrderedAt,
    };
    if (previous === undefined || !sameEntry(previous, next)) inbox.Entries[thread.Id] = next;
  }
  for (const id of Object.keys(inbox.Entries)) {
    if (present.has(id)) continue;
    delete inbox.Entries[id];
    delete inbox.Returns[id];
  }
}

export function expireInbox(inbox: IInbox, now: number): void {
  for (const [id, entry] of Object.entries(inbox.Entries)) {
    if (entry.Deadline === null || entry.Deadline > now) continue;
    entry.Working = false;
    entry.Deadline = null;
    inbox.Returns[id] = entry.ReturnAt ?? now;
    entry.ReturnAt = null;
  }
}

export function inboxDeadline(inbox: IInbox): number | null {
  let next: number | null = null;
  for (const entry of Object.values(inbox.Entries)) {
    if (entry.Deadline !== null && (next === null || entry.Deadline < next)) next = entry.Deadline;
  }
  return next;
}

/** A thread the tracker hasn't seen yet reads by its own state. */
export const isWorkingIn = (inbox: IInbox, id: string, working: boolean): boolean =>
  inbox.Entries[id]?.Working ?? working;
