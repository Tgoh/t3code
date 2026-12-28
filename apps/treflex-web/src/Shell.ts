import { hasQueuedTurnStart } from "@t3tools/client-runtime/state/thread-settled";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import {
  resolveThreadActivityTimestamp,
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import { isListedThreadLineage, isProviderNativeSubagentThread } from "@t3tools/contracts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
  type ThreadListStatus,
  type ThreadListStatusInput,
} from "@t3tools/client-runtime/state/thread-status";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import {
  attempt,
  getData,
  type ActionGenerator,
  type Entity,
  type OpenGenerator,
  type SelectorGenerator,
  isEnded,
  open,
  openResource,
  publishToNearest,
  resource,
  type ResourceStatus,
  select,
  handOff,
  startTimer,
  stopTimer,
  transientKind,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  type IThreadCommand,
  olderSettledEffect,
  sendThreadCommand,
} from "./Infrastructure/commandEffects";
import {
  countPart,
  cursorAfter,
  type IOlderRows,
  type IOlderSettled,
  type ISettledScope,
  olderSettledOf,
} from "./olderSettled";
import type { IShownNotification } from "./Infrastructure/notifications";
import { clockNowEffect } from "./Infrastructure/preferences";
import {
  dropShellCopyEffect,
  type IShellCopy,
  type IShellItem,
  type IShellOrigin,
  type IShellRows,
  isRows,
  keepShellEffect,
} from "./Infrastructure/shellCopy";
import { dropThreadCopyEffect } from "./Infrastructure/threadCopy";
import {
  emptyNotifyGate,
  type INotifyGate,
  type IThreadNotification,
  nextRelease,
  notificationStatus,
  notificationTitle,
  observeNotifications,
  observeVisits,
  pauseNotifications,
  releaseNotifications,
  threadNotificationTag,
} from "./threadNotifications";
import type { ISelection } from "./ThreadSession";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import {
  type ITitleBatch,
  type ITitleRequest,
  settleTitleBatches,
  titleRegenerationToast,
} from "./titleRegeneration";
import {
  expireInbox,
  type IInbox,
  type IInboxFacts,
  inboxDeadline,
  isWorkingIn,
  observeInbox,
} from "./inbox";
import { faviconKey, faviconTarget, type IProjectFaviconTarget } from "./projectIcon";
import type { IWireProject, IWireShellItem, IWireThreadShell } from "./Infrastructure/wire";
import { threadStarted, visibleThreadId } from "./checkout";
import { byId, put, reconcile } from "./rows";
import { liveScope } from "./threadSearch";

declare module "treflex" {
  interface ResourceRegistry {
    "Shell/Stream": { type: "shellStream" };
    "Project/Favicons": { type: "projectFavicons" };
  }
  interface MessageRegistry {
    /** Thread status changes that Thread notifications announce, for the environment to show. */
    "Shell/Notify": { Notes: IShownNotification[] };
    /** Threads visited here or on another client since the last change, whose notifications close. */
    "Shell/Visited": { ThreadIds: string[] };
    /** Thread rows left the shell, so an open thread's lineage may need their titles looked up. */
    "Shell/ThreadsDropped": {};
    /** Thread rows arrived, or a held one started, which a side chat or a new thread's draft may be waiting for. */
    "Shell/ThreadsArrived": {};
    /** Any thread row came, went or changed. */
    "Shell/ThreadsChanged": {};
    /** A subagent or side chat began or stopped asking for approval. */
    "Shell/ChildApprovalsChanged": {};
    "Shell/ProjectsChanged": {};
    /** The shell caught up with the server, so rows it left out can be read. */
    "Shell/Synchronized": {};
    /** Fewer settled threads are held or counted, so the open Settled shelf may need another page. */
    "Shell/SettledChanged": {};
    /** A search found settled threads the shell left out. */
    "Shell/OlderFound": { Rows: IOlderRows };
  }
}

const REOPEN_MS = 1_000;
/** As COUNT_REREAD_DELAY in packages/client-runtime/src/state/olderSettledThreads.ts. */
const RECOUNT_MS = 500;

export interface IShell extends Entity<IShell> {
  EnvironmentId: string;
  LastSequence: number;
  Projects: Record<string, IWireProject>;
  Threads: Record<string, IWireThreadShell>;
  /** What the last snapshot left out of `Threads`, or null when it left out no settled thread. */
  OlderSettled: IOlderSettled | null;
  /** The server snapshot the rows descend from, or null when its server's config wasn't known. */
  Origin: IShellOrigin | null;
}

export function getDefaultShell(environmentId: string): Omit<IShell, "$Id"> {
  return {
    EnvironmentId: environmentId,
    LastSequence: 0,
    Projects: {},
    Threads: {},
    OlderSettled: null,
    Origin: null,
  };
}

const streamState = transientKind("Shell/StreamState", {
  Synchronized: false,
  /** The rows are the device's copy, and the server hasn't caught them up yet. */
  FromCopy: false,
  /** The device's copy was dropped because the stream ended on it, so the stream reopened without. */
  CopyDropped: false,
  /** A `Keep` is waiting to run. */
  KeepDue: false,
  Kept: false,
});

// Follows runCachePersistence in packages/client-runtime/src/state/cachePersistence.ts.
const FIRST_KEEP_MS = 500;
const KEEP_EVERY_MS = 10_000;

export function* openShellStream(draft: IShell): ActionGenerator {
  yield* openResource(draft, "Shell/Stream", {
    type: "shellStream",
    action: Stream,
    params: { EnvironmentId: draft.EnvironmentId },
    resumeFrom: "LastSequence",
  });
}

function retainRepositoryIdentity(
  held: IWireProject | undefined,
  next: IWireProject,
): IWireProject {
  return next.repositoryIdentity == null &&
    held?.repositoryIdentity != null &&
    held.workspaceRoot === next.workspaceRoot
    ? { ...next, repositoryIdentity: held.repositoryIdentity }
    : next;
}

// An enrichment carries only repository identities: its other fields can be older than what is held.
function applyEnrichment(draft: IShell, projects: IWireProject[], roots: string[]): void {
  for (const candidate of projects) {
    const held = draft.Projects[candidate.id];
    if (held === undefined || held.workspaceRoot !== candidate.workspaceRoot) continue;
    if (roots.includes(held.workspaceRoot) || held.repositoryIdentity == null) {
      if (candidate.repositoryIdentity === undefined) delete held.repositoryIdentity;
      else held.repositoryIdentity = candidate.repositoryIdentity;
    }
  }
}

// A row the snapshot leaves out only leaves the list: the shell trims idle subagents and older
// settled threads, so nothing about the thread itself follows from its absence here.
function applySnapshot(draft: IShell, snapshot: IShellRows): void {
  draft.LastSequence = snapshot.snapshotSequence;
  draft.OlderSettled = olderSettledOf(snapshot);
  reconcile(
    draft.Projects,
    byId(snapshot.projects.map((p) => retainRepositoryIdentity(draft.Projects[p.id], p))),
  );
  reconcile(
    draft.Threads,
    byId(
      snapshot.threads.map((thread) => {
        const links = draft.Threads[thread.id]?.pullRequests;
        return thread.pullRequests === undefined && links !== undefined
          ? { ...thread, pullRequests: links }
          : thread;
      }),
    ),
  );
}

// Announces nothing, so nothing acts on rows that may be old: `synchronized` does it instead.
function* showCopy(draft: IShell, copy: IShellCopy): ActionGenerator {
  if (draft.LastSequence > 0) return;
  applySnapshot(draft, copy.Snapshot);
  draft.Origin = copy.Origin;
  (yield* streamState(draft)).FromCopy = true;
  const favicons = newFavicons(draft, {});
  if (favicons.length > 0) yield* handOff(requestFavicons(draft, favicons));
}

/** The snapshot the server would send for the rows held now, or null when it couldn't be resumed. */
function copyOf(draft: IShell): IShellCopy | null {
  if (draft.Origin === null) return null;
  const older = draft.OlderSettled;
  const before = older === null ? null : Date.parse(older.Before);
  return {
    Origin: draft.Origin,
    Snapshot: {
      snapshotSequence: draft.LastSequence,
      projects: Object.values(draft.Projects),
      threads: Object.values(draft.Threads).filter(
        (thread) =>
          before === null ||
          thread.settledOverride !== "settled" ||
          thread.settledAt == null ||
          Date.parse(thread.settledAt) >= before,
      ),
      ...(older === null
        ? {}
        : {
            olderSettled: {
              before: older.Before,
              asOfSequence: older.AsOfSequence,
              counts: Object.entries(older.Counts).map(([projectId, count]) => ({
                projectId: projectId as IWireProject["id"],
                count,
              })),
            },
          }),
    },
  };
}

export const Keep = action(function* runKeep(draft: IShell): ActionGenerator {
  yield* stopTimer(Keep, draft);
  const stream = yield* streamState(draft);
  stream.KeepDue = false;
  const copy = stream.Synchronized ? copyOf(draft) : null;
  if (copy === null) return;
  stream.Kept = true;
  yield* keepShellEffect({ EnvironmentId: draft.EnvironmentId, Copy: copy });
});

/** Keeps the rows soon after the first change, and then at most every `KEEP_EVERY_MS`. */
function* keepLater(draft: IShell): ActionGenerator {
  const stream = yield* streamState(draft);
  if (stream.KeepDue || !stream.Synchronized || draft.Origin === null) return;
  stream.KeepDue = true;
  yield* startTimer(Keep, draft, { afterMs: stream.Kept ? KEEP_EVERY_MS : FIRST_KEEP_MS });
}

function applyItem(draft: IShell, item: Exclude<IShellItem, { kind: "synchronized" }>): void {
  if (item.kind === "snapshot") {
    if (item.resolvedRepositoryIdentityRoots !== undefined)
      applyEnrichment(draft, item.snapshot.projects, item.resolvedRepositoryIdentityRoots);
    else {
      applySnapshot(draft, item.snapshot);
      draft.Origin = item.Origin ?? null;
    }
    return;
  }
  // Sent only to subscribers that pass httpSnapshotFallback, which shellStream.ts doesn't.
  if (item.kind === "snapshot-required") return;
  if (item.sequence <= draft.LastSequence) return;
  draft.LastSequence = item.sequence;
  switch (item.kind) {
    case "project.updated":
      put(draft.Projects, retainRepositoryIdentity(draft.Projects[item.project.id], item.project));
      break;
    case "project.removed":
      delete draft.Projects[item.projectId];
      break;
    case "thread.updated":
      if (item.location === "active") put(draft.Threads, item.thread);
      else delete draft.Threads[item.thread.id];
      break;
    case "thread.removed":
      delete draft.Threads[item.threadId];
      break;
    // Sent only to subscribers that pass acceptShellDeltas, which shellStream.ts doesn't.
    case "cursor":
    case "thread.patched":
      break;
    default:
      item satisfies never;
  }
}

/** When each thread left the shell since its last snapshot, so a read from before then can't bring it back. */
const removalsOf = transientKind("Shell/Removals", { At: {} as Record<string, number> });

// Follows threadFamilyRowsMissingFromShell in packages/client-runtime/src/state/threadFamilies.ts:
// a held row is at least as new as any read of it.
/** Holds the listed threads of a read the shell doesn't have. False when a newer snapshot outdated it. */
export const holdOlderRows = action(function* holdOlderRows(
  draft: IShell,
  read: IOlderRows,
): ActionGenerator<boolean> {
  if (draft.OlderSettled === null || read.SnapshotSequence < draft.OlderSettled.AsOfSequence)
    return false;
  const removals = yield* removalsOf(draft);
  for (const thread of read.Threads) {
    if (!isListedThreadLineage(thread.lineage as never) || draft.Threads[thread.id] !== undefined)
      continue;
    if ((removals.At[thread.id] ?? -1) > read.SnapshotSequence) continue;
    draft.Threads[thread.id] = thread;
  }
  return true;
});

/** The shell's threads, then those of `read` it left out, idle subagents included. */
export function* threadsWithRead(
  draft: IShell,
  read: IOlderRows | null,
): SelectorGenerator<IWireThreadShell[]> {
  const held = Object.values(draft.Threads);
  if (read === null) return held;
  const { At } = yield* removalsOf(draft);
  return [
    ...held,
    ...read.Threads.filter(
      (thread) =>
        draft.Threads[thread.id] === undefined && (At[thread.id] ?? -1) <= read.SnapshotSequence,
    ),
  ];
}

// The read can beat the stream item that changed the thread, which then looks like no change to
// `followItem`, so the counts are read again here.
/** Holds the rows read for the open thread. False when a newer snapshot outdated them. */
export const holdOpenedRows = action(function* holdOpenedRows(
  draft: IShell,
  read: IOlderRows,
): ActionGenerator<boolean> {
  if (!(yield* holdOlderRows(draft, read))) return false;
  yield* startTimer(Recount, draft, { everyMs: RECOUNT_MS });
  return true;
});

/** Holds a page of older settled threads, and records how far down `scope` now reaches. */
export const holdOlderPage = action(function* holdOlderPage(
  draft: IShell,
  scope: ISettledScope,
  read: IOlderRows,
): ActionGenerator {
  if (!(yield* holdOlderRows(draft, read)) || draft.OlderSettled === null) return;
  draft.OlderSettled.Frontiers[scope.Key] = cursorAfter(read.Threads);
});

export const Recount = action(function* runRecount(draft: IShell): ActionGenerator {
  yield* stopTimer(Recount, draft);
  yield* handOff(countOlder(draft));
});

const countOlder = action(
  function* countOlder(draft: IShell): OpenGenerator {
    const before = draft.OlderSettled?.Before;
    if (before === undefined) return;
    const [failure, read] = yield* attempt(
      open(
        olderSettledEffect({
          EnvironmentId: draft.EnvironmentId,
          Before: { settledAt: before },
          ProjectIds: null,
          Limit: 0,
        }),
      ),
      ServerError,
    );
    const older = draft.OlderSettled;
    if (failure || older === null || read.SnapshotSequence < older.AsOfSequence) return;
    if (older.Before !== before) return;
    older.Counts = read.Counts;
    yield* publishToNearest(draft, "Shell/SettledChanged");
  },
  { whileRunning: "restart" },
);

/** Applies a stream item, noting what it changes about the settled threads the shell left out. */
function* followItem(
  draft: IShell,
  item: Exclude<IShellItem, { kind: "synchronized" }>,
): ActionGenerator {
  const id =
    item.kind === "thread.updated"
      ? item.thread.id
      : item.kind === "thread.removed"
        ? item.threadId
        : null;
  const before = draft.OlderSettled?.Before;
  const held = id === null ? undefined : draft.Threads[id];
  const part = before === undefined ? null : countPart(held, before);
  const settled = held?.settledOverride === "settled";
  const last = draft.LastSequence;
  applyItem(draft, item);
  if (item.kind === "snapshot") {
    if (item.resolvedRepositoryIdentityRoots === undefined) (yield* removalsOf(draft)).At = {};
    return;
  }
  if (id === null || draft.LastSequence === last) return;
  const next = draft.Threads[id];
  if (next === undefined) (yield* removalsOf(draft)).At[id] = draft.LastSequence;
  if (settled && next?.settledOverride !== "settled")
    yield* publishToNearest(draft, "Shell/SettledChanged");
  // A thread that left may be one of the older ones without having been held here.
  if (before !== undefined && (next === undefined || countPart(next, before) !== part))
    yield* startTimer(Recount, draft, { everyMs: RECOUNT_MS });
}

function* selectedThreadId(draft: IShell): SelectorGenerator<string | null> {
  return (yield* getData(draft, "Selection"))?.SelectedThreadId ?? null;
}

const lastVisit = transientKind("Shell/Visit", {
  ThreadId: null as string | null,
  Completion: null as string | null,
  /** A visit sent that neither succeeded, nor was refused, nor shows in the thread's row. */
  Unconfirmed: null as { ThreadId: string; VisitedAt: string } | null,
});

export interface IVisitOptions {
  /** Skips the once-per-completion dedupe. */
  Again?: boolean;
  /** Resends an unconfirmed visit to the shown thread, if it's still due. */
  Retry?: boolean;
  /** The user opened the thread, which counts toward search ranking even when it's already read. */
  Opened?: boolean;
  /** The palette query that picked the thread. */
  SearchQuery?: string;
}

/**
 * Marks the thread the person can see visited, once per completion unless `Again`: a thread marked
 * unread while it's shown stays unread until its next completion. A call with nothing to visit
 * still records the completion, which keeps a later mark-unread sticky.
 */
export const visitShown = action(function* visitShown(
  draft: IShell,
  options: IVisitOptions = {},
): OpenGenerator {
  const threadId = yield* select(visibleThreadId, draft);
  const row = threadId === null ? undefined : draft.Threads[threadId];
  if (threadId === null || row === undefined) return;
  if (!(yield* viewingOf(draft)).Viewed) return;
  const visit = yield* lastVisit(draft);
  if (options.Retry === true && visit.Unconfirmed?.ThreadId !== threadId) return;
  const completion = row.latestRunCompletedAt ?? null;
  const repeat = visit.ThreadId === threadId && visit.Completion === completion;
  const forced = options.Again === true || options.Opened === true || options.Retry === true;
  if (repeat && !forced) return;
  visit.ThreadId = threadId;
  visit.Completion = completion;
  if (!needsVisit(row) && options.Opened !== true) return;
  const visitedAt = row.updatedAt;
  const command: IThreadCommand = {
    Kind: "visit",
    VisitedAt: visitedAt,
    ...(options.Opened === true ? { Opened: true } : {}),
    ...(options.SearchQuery ? { SearchQuery: options.SearchQuery.slice(0, 200) } : {}),
  };
  visit.Unconfirmed = { ThreadId: threadId, VisitedAt: visitedAt };
  // A visit is bookkeeping the user didn't ask for, so its failure isn't shown.
  const [failure] = yield* attempt(
    open(sendThreadCommand(draft.EnvironmentId, threadId, command)),
    ServerError,
  );
  // A refusal and a dropped socket both arrive as a ServerError; only the second is worth a retry.
  if (failure && !(yield* streamState(draft)).Synchronized) return;
  const held = yield* lastVisit(draft);
  if (held.Unconfirmed?.ThreadId === threadId && held.Unconfirmed.VisitedAt === visitedAt)
    held.Unconfirmed = null;
});

// Follows viewingAtom in apps/web/src/components/chat/ThreadVisitWatermark.tsx: a hidden or
// unfocused tab isn't looking at the thread. Viewed until the device first reports.
const viewingOf = transientKind("Shell/Viewing", { Viewed: true });

/** The device's visibility or focus changed; a look at the shown thread visits it. */
export const followViewing = action(function* followViewing(
  draft: IShell,
  viewed: boolean,
): ActionGenerator {
  const viewing = yield* viewingOf(draft);
  if (viewing.Viewed === viewed) return;
  viewing.Viewed = viewed;
  if (viewed) yield* handOff(visitShown(draft));
});

// Starts the visit only when the item left the shown thread due, so streaming updates stay cheap.
function* visitIfDue(draft: IShell): ActionGenerator {
  const visit = yield* lastVisit(draft);
  const sent = visit.Unconfirmed;
  const echoed = sent === null ? undefined : draft.Threads[sent.ThreadId]?.lastVisitedAt;
  // The server applied the visit even if its answer was lost, so a later mark-unread stays.
  if (sent !== null && echoed != null && Date.parse(echoed) >= Date.parse(sent.VisitedAt))
    visit.Unconfirmed = null;
  const shown = yield* select(visibleThreadId, draft);
  const row = shown === null ? undefined : draft.Threads[shown];
  if (row !== undefined && needsVisit(row)) yield* handOff(visitShown(draft));
}

const titleBatchesOf = transientKind("Shell/TitleRegeneration", { Batches: [] as ITitleBatch[] });

/** Waits for the rows to report the Regenerate title requests sent together, then toasts once. */
export const trackTitleRegenerations = action(function* trackTitleRegenerations(
  draft: IShell,
  requests: ITitleRequest[],
): ActionGenerator {
  (yield* titleBatchesOf(draft)).Batches.push({ Requests: requests });
  yield* settleTitles(draft);
});

function* settleTitles(draft: IShell): ActionGenerator {
  const held = yield* titleBatchesOf(draft);
  if (held.Batches.length === 0) return;
  for (const outcomes of settleTitleBatches(held.Batches, draft.Threads)) {
    const request = titleRegenerationToast(outcomes);
    if (request !== null) yield* toast(request);
  }
}

function* reopenLater(draft: IShell): ActionGenerator {
  yield* startTimer(Reopen, draft, { everyMs: REOPEN_MS });
}

const changesProjects = (item: Exclude<IWireShellItem, { kind: "synchronized" }>) =>
  (item.kind === "snapshot" && item.resolvedRepositoryIdentityRoots === undefined) ||
  item.kind === "project.updated";

const dropsThreads = (item: Exclude<IWireShellItem, { kind: "synchronized" }>) =>
  (item.kind === "snapshot" && item.resolvedRepositoryIdentityRoots === undefined) ||
  item.kind === "thread.removed" ||
  (item.kind === "thread.updated" && item.location !== "active");

function faviconKeys(draft: IShell): Record<string, string | null> {
  const keys: Record<string, string | null> = {};
  for (const project of Object.values(draft.Projects)) {
    const target = faviconTarget(draft.EnvironmentId, project);
    keys[project.id] = target === null ? null : faviconKey(target);
  }
  return keys;
}

/** The favicon of each project that arrived or whose favicon source changed. */
function newFavicons(draft: IShell, previous: Record<string, string | null>) {
  return Object.values(draft.Projects).flatMap((project) => {
    const target = faviconTarget(draft.EnvironmentId, project);
    return target === null || previous[project.id] === faviconKey(target) ? [] : [target];
  });
}

export const requestFavicons = action(function* requestFavicons(
  draft: IShell,
  targets: IProjectFaviconTarget[],
): ActionGenerator {
  for (const target of targets) yield* resource(draft, "Project/Favicons").request(target);
});

const PROJECT_ITEMS = new Set<IWireShellItem["kind"]>([
  "snapshot",
  "project.updated",
  "project.removed",
]);

const THREAD_ITEMS = new Set<IWireShellItem["kind"]>([
  "snapshot",
  "thread.updated",
  "thread.removed",
]);

export const Stream = action(function* Stream(
  draft: IShell,
  message: ResourceDeliveryOf<"Shell/Stream">,
) {
  const stream = yield* streamState(draft);
  if (isEnded(message)) {
    stream.Synchronized = false;
    yield* pauseNotify(draft);
    const failed = message.$Ended.reason === "action-failed";
    // A copy that fails to apply is rolled back with its `FromCopy`, and would fail on every reload.
    const copyMayFail = stream.FromCopy || (failed && draft.LastSequence === 0);
    const retry = copyMayFail && !stream.CopyDropped;
    if (retry) {
      stream.CopyDropped = true;
      draft.LastSequence = 0;
      yield* dropShellCopyEffect({ EnvironmentId: draft.EnvironmentId });
    }
    // A batch the receiver failed would fail again on every reopen.
    if (retry || !failed) yield* reopenLater(draft);
    return;
  }
  if ("Copy" in message) {
    yield* showCopy(draft, message.Copy);
  } else if (!("Item" in message)) {
    stream.Synchronized = false;
    yield* pauseNotify(draft);
  } else if (message.Item.kind === "synchronized") {
    stream.Synchronized = true;
    const { throughSequence } = message.Item;
    if (throughSequence !== undefined && throughSequence > draft.LastSequence)
      draft.LastSequence = throughSequence;
    if (stream.FromCopy) {
      stream.FromCopy = false;
      yield* publishToNearest(draft, "Shell/ThreadsArrived");
      yield* publishToNearest(draft, "Shell/ChildApprovalsChanged");
      yield* publishToNearest(draft, "Shell/ProjectsChanged");
      yield* publishToNearest(draft, "Shell/ThreadsChanged");
      yield* visitIfDue(draft);
    }
    yield* keepLater(draft);
    yield* followInbox(draft);
    yield* notifyChanges(draft);
    if ((yield* lastVisit(draft)).Unconfirmed !== null)
      yield* handOff(visitShown(draft, { Retry: true }));
    yield* publishToNearest(draft, "Shell/Synchronized");
  } else {
    const projects = changesProjects(message.Item) ? faviconKeys(draft) : null;
    const threads = dropsThreads(message.Item) ? Object.keys(draft.Threads) : null;
    const item = message.Item;
    const arrives =
      item.kind === "snapshot"
        ? item.resolvedRepositoryIdentityRoots === undefined
        : item.kind === "thread.updated" &&
          item.location === "active" &&
          (draft.Threads[item.thread.id] === undefined ||
            (threadStarted(item.thread) && !threadStarted(draft.Threads[item.thread.id])));
    const updatedId =
      item.kind === "thread.updated"
        ? item.thread.id
        : item.kind === "thread.removed"
          ? item.threadId
          : null;
    const askedBefore = updatedId !== null && asksApproval(draft.Threads[updatedId]);
    if (isRows(item)) {
      stream.FromCopy = false;
      // A server restored from a backup is behind the copy, which `keepCopy` would hold on to.
      if (item.snapshot.snapshotSequence < draft.LastSequence)
        yield* dropShellCopyEffect({ EnvironmentId: draft.EnvironmentId });
    }
    // An archived thread arrives the same way as a deleted one, whose copy has to go.
    if (item.kind === "thread.removed")
      yield* dropThreadCopyEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: item.threadId });
    yield* followItem(draft, message.Item);
    yield* keepLater(draft);
    if (arrives) yield* publishToNearest(draft, "Shell/ThreadsArrived");
    if (
      item.kind === "snapshot" ||
      (updatedId !== null && asksApproval(draft.Threads[updatedId]) !== askedBefore)
    )
      yield* publishToNearest(draft, "Shell/ChildApprovalsChanged");
    const favicons = projects === null ? [] : newFavicons(draft, projects);
    if (favicons.length > 0) yield* handOff(requestFavicons(draft, favicons));
    if (threads?.some((id) => draft.Threads[id] === undefined))
      yield* publishToNearest(draft, "Shell/ThreadsDropped");
    if (PROJECT_ITEMS.has(message.Item.kind))
      yield* publishToNearest(draft, "Shell/ProjectsChanged");
    if (THREAD_ITEMS.has(message.Item.kind)) {
      yield* followInbox(draft);
      yield* notifyChanges(draft);
      yield* settleTitles(draft);
      yield* publishToNearest(draft, "Shell/ThreadsChanged");
    }
    yield* visitIfDue(draft);
  }
});

export const Reopen = action(function* runReopen(draft: IShell): ActionGenerator {
  yield* stopTimer(Reopen, draft);
  yield* openShellStream(draft);
});

export const NotifyRelease = action(function* NotifyRelease(draft: IShell) {
  const now = yield* clockNowEffect();
  const gate = yield* notifyGateOf(draft);
  yield* announce(draft, releaseNotifications(gate, now));
  yield* scheduleNotify(draft, gate, now);
});

export const InboxGrace = action(function* InboxGrace(draft: IShell) {
  const now = yield* clockNowEffect();
  const inbox = yield* inboxOf(draft);
  expireInbox(inbox, now);
  yield* scheduleInbox(draft, inbox, now);
});

named("Shell", { Stream, Reopen, Keep, NotifyRelease, InboxGrace, Recount });

export function* shellSynchronized(draft: IShell): SelectorGenerator<boolean> {
  return (yield* streamState(draft)).Synchronized;
}

export type IThreadStatus = "running" | "waiting" | "failed" | "completed" | "stopped" | "idle";

export function runStatus(status: IWireThreadShell["status"]): IThreadStatus {
  switch (status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "failed":
      return "failed";
    case "completed":
      return "completed";
    case "interrupted":
    case "cancelled":
      return "stopped";
    case "rolled_back":
    case "idle":
      return "idle";
  }
}

/** Whether the server has thread groups on in Labs. */
export function* threadGroupsOn(draft: IShell): SelectorGenerator<boolean> {
  return (yield* getData(draft, "Replica"))?.Config?.settings.threadGroupsEnabled === true;
}

// Kept by shell, as a new object for an unchanged thread would draw its row again.
const ungroupedThreads = new WeakMap<IWireThreadShell, IWireThreadShell>();

function withoutGroup(thread: IWireThreadShell): IWireThreadShell {
  if (thread.group == null) return thread;
  let held = ungroupedThreads.get(thread);
  if (held === undefined) {
    held = { ...thread, group: null };
    ungroupedThreads.set(thread, held);
  }
  return held;
}

// Follows usePromotingDraftThreadKeys in apps/web/src/composerDraftStore.ts, asLaunchingThread in
// packages/client-runtime/src/state/threadInbox.ts, and threadShell.ts beside it for the groups.
/**
 * The shell's rows, where a thread this client is launching reads as preparing until its first run
 * lands. The server keeps sending a thread's group while Thread groups is off, so it's dropped here.
 */
function* listedThreads(draft: IShell): SelectorGenerator<IWireThreadShell[]> {
  const sessions = (yield* getData(draft, "Selection"))?.ThreadSessions;
  const grouped = yield* threadGroupsOn(draft);
  const launching = (id: string) =>
    sessions?.[id]?.Launched === true || sessions?.[id]?.UnansweredSend?.Launch === true;
  return Object.values(draft.Threads).map((held) => {
    const thread = grouped ? held : withoutGroup(held);
    return runtimeStatus(thread) === null && launching(thread.id)
      ? { ...thread, activityRunStatus: "preparing" }
      : thread;
  });
}

export function* sidebarThreads(draft: IShell): SelectorGenerator<IWireThreadShell[]> {
  return sortActiveThreadsByOrderKey(
    (yield* listedThreads(draft)).filter((thread) =>
      isListedThreadLineage(thread.lineage as never),
    ),
  );
}

/** The row that stands for the selected thread: a subagent, side chat or delegated task has none. */
export function* sidebarRowThreadId(draft: IShell): SelectorGenerator<string | null> {
  const selected = yield* selectedThreadId(draft);
  if (selected === null) return null;
  const environmentId = draft.EnvironmentId;
  const rows: Array<Pick<IWireThreadShell, "id" | "lineage" | "delegatedFrom" | "archivedAt">> =
    Object.values(draft.Threads);
  // The shell omits idle subagents, so an open one is known only from its own thread.
  if (draft.Threads[selected] === undefined) {
    const open = (yield* getData(draft, "Replica"))?.OpenThreads[selected]?.Thread;
    if (open != null) rows.push(open);
  }
  const threads = rows.map((thread) => ({
    id: thread.id,
    environmentId,
    lineage: thread.lineage,
    delegatedFrom: thread.delegatedFrom,
    archivedAt: thread.archivedAt,
  }));
  return resolveListedAncestorThreadRef(
    { environmentId, threadId: selected } as never,
    threads as never,
  ).threadId;
}

export type ISubagentRequest = "approval" | "user_input";

const isChildRunLive = (thread: IWireThreadShell) =>
  thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : thread.status === "preparing" ||
      thread.status === "starting" ||
      thread.status === "running" ||
      thread.status === "waiting";

function requestOf(thread: IWireThreadShell): ISubagentRequest | null {
  const kind = thread.pendingRuntimeRequest?.kind;
  if (kind === undefined || kind === "auth_refresh") return null;
  return kind === "user_input" ? "user_input" : "approval";
}

const NO_SUBAGENT_REQUESTS: Record<string, ISubagentRequest> = Object.freeze({});

// Follows subagentRequest in packages/client-runtime/src/state/threadShell.ts.
export function childRequest(thread: IWireThreadShell): ISubagentRequest | null {
  if (
    (thread.lineage.relationshipToParent !== "subagent" && thread.delegatedFrom == null) ||
    isProviderNativeSubagentThread(thread)
  )
    return null;
  // A link card still asks the user after the run that posted it ends.
  return (
    (isChildRunLive(thread) || thread.pendingRuntimeRequest?.userOnly === true
      ? requestOf(thread)
      : null) ?? (waitsOnUser(thread) ? "user_input" : null)
  );
}

function sideChatRequest(thread: IWireThreadShell): ISubagentRequest | null {
  if (thread.lineage.sideChat !== true) return null;
  return requestOf(thread) ?? (waitsOnUser(thread) ? "user_input" : null);
}

export interface IChildInput {
  ThreadId: string;
  Title: string;
  SideChat: boolean;
  Request: ISubagentRequest;
}

export const asksUser = (thread: IWireThreadShell): boolean =>
  requestOf(thread) !== null || waitsOnUser(thread);

const askedOfParent = (thread: IWireThreadShell): ISubagentRequest | null =>
  (childRequest(thread) ?? sideChatRequest(thread)) === null
    ? null
    : (requestOf(thread) ?? "user_input");

const asksApproval = (thread: IWireThreadShell | undefined): boolean =>
  thread !== undefined && askedOfParent(thread) === "approval";

// Follows childThreadInputsAtomFamily in packages/client-runtime/src/state/threadShell.ts, without
// tasks delegated to linked environments.
/** The subagents and side chats below a thread that wait on the user, the nearest first. */
export function childInputs(threads: IShell["Threads"], threadId: string): IChildInput[] {
  const asking = new Map<string, IChildInput>();
  const children = new Map<string, string[]>();
  for (const thread of Object.values(threads)) {
    const { parentThreadId, relationshipToParent, sideChat } = thread.lineage;
    if (parentThreadId === null || (relationshipToParent !== "subagent" && sideChat !== true))
      continue;
    const siblings = children.get(parentThreadId);
    if (siblings === undefined) children.set(parentThreadId, [thread.id]);
    else siblings.push(thread.id);
    const request = askedOfParent(thread);
    if (request === null) continue;
    asking.set(thread.id, {
      ThreadId: thread.id,
      Title: thread.title,
      SideChat: sideChat === true,
      Request: request,
    });
  }
  if (asking.size === 0) return [];
  const seen = new Set([threadId]);
  for (const parent of seen) for (const child of children.get(parent) ?? []) seen.add(child);
  return [...seen].flatMap((id) => (id === threadId ? [] : (asking.get(id) ?? [])));
}

/** A user-only card or wait keeps its mark through roll-ups; rows see it as user_input. */
type IRolledUpRequest = ISubagentRequest | "user_only_input";

const REQUEST_RANK = { user_input: 0, user_only_input: 1, approval: 2 } as const;

const stronger = (held: IRolledUpRequest | undefined, next: IRolledUpRequest) =>
  held === undefined || REQUEST_RANK[next] > REQUEST_RANK[held] ? next : held;

const atOrAfter = (at: string | null | undefined, since: string) =>
  at != null && Date.parse(at) >= Date.parse(since);

// The server wakes an idle parent for its child's question in a later commit, and again when a
// blocking wait on the child ends, unless the user stopped it. Until a run requested after the
// question ends, or a stop after it, the coordinator is still about to answer.
const wakeIsPending = (parent: IWireThreadShell, askedAt: string) =>
  parent.status === "queued" ||
  !(
    atOrAfter(parent.latestRunRequestedAt, askedAt) ||
    ((parent.status === "interrupted" || parent.status === "cancelled") &&
      atOrAfter(parent.latestRunCompletedAt, askedAt))
  );

// Follows pendingSubagentRequestsByThread in packages/client-runtime/src/state/threadShell.ts,
// without tasks delegated to linked environments.
export function* subagentRequests(
  draft: IShell,
): SelectorGenerator<Record<string, ISubagentRequest>> {
  const threads = draft.Threads;
  const requests: Record<string, IRolledUpRequest> = {};
  const flag = (firstParentId: string | null, request: IRolledUpRequest, seen: Set<string>) => {
    let parentId = firstParentId;
    while (parentId !== null && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = threads[parentId];
      // A live coordinator can answer child questions; an idle one needs the user.
      if (request === "user_input" && (parent === undefined || isChildRunLive(parent))) return;
      requests[parentId] = stronger(requests[parentId], request);
      parentId =
        parent?.lineage.relationshipToParent === "subagent" || parent?.lineage.sideChat === true
          ? parent.lineage.parentThreadId
          : null;
    }
  };
  for (const child of Object.values(threads)) {
    const parentId = child.lineage.parentThreadId;
    if (child.lineage.sideChat === true) {
      const request = sideChatRequest(child);
      if (parentId !== null && request !== null)
        requests[parentId] = stronger(requests[parentId], request);
      continue;
    }
    if (child.lineage.relationshipToParent !== "subagent") continue;
    const own = childRequest(child);
    const request =
      own === "user_input" && (child.pendingRuntimeRequest?.userOnly === true || waitsOnUser(child))
        ? "user_only_input"
        : own;
    if (request === null) continue;
    const parent = parentId === null ? undefined : threads[parentId];
    const askedAt = child.pendingRuntimeRequest?.createdAt;
    if (
      request === "user_input" &&
      parent !== undefined &&
      askedAt !== undefined &&
      wakeIsPending(parent, askedAt)
    )
      continue;
    flag(parentId, request, new Set([child.id]));
  }
  const ids = Object.keys(requests);
  if (ids.length === 0) return NO_SUBAGENT_REQUESTS;
  const shown: Record<string, ISubagentRequest> = {};
  for (const id of ids) {
    const request = requests[id]!;
    shown[id] = request === "user_only_input" ? "user_input" : request;
  }
  return shown;
}

export function runCompletedAt(thread: IWireThreadShell): string | null {
  if (thread.latestRunCompletedAt !== undefined) return thread.latestRunCompletedAt;
  const status = thread.status;
  return status === "idle" ||
    status === "completed" ||
    status === "interrupted" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "rolled_back"
    ? thread.updatedAt
    : null;
}

// Follows shellRuntime in packages/client-runtime/src/state/models.ts.
export function runtimeStatus(thread: IWireThreadShell): IWireThreadShell["status"] | null {
  const parkAtIdle =
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) &&
    thread.status !== "failed";
  if (thread.latestRunId === null && !parkAtIdle && thread.activityRunStatus == null) return null;
  return parkAtIdle ? "idle" : (thread.activityRunStatus ?? thread.status);
}

// Follows threadRuntimeCanArchive in packages/client-runtime/src/state/models.ts.
/** The server refuses to archive a thread with an attached provider. */
export function canArchive(thread: IWireThreadShell): boolean {
  const status = runtimeStatus(thread);
  if (status === "queued") return (thread.activeRunId ?? null) === null;
  return status !== "preparing" && status !== "starting" && status !== "running";
}

// Follows canMarkLatestRunUnread in apps/web/src/components/threadActionMenu.logic.ts, with the
// running check its menus add: the server marks unread against the latest run's completion.
export function canMarkUnread(thread: IWireThreadShell): boolean {
  return (
    thread.latestRunId !== null &&
    runCompletedAt(thread) != null &&
    thread.status !== "interrupted" &&
    thread.status !== "cancelled" &&
    thread.latestRunQuiet !== true &&
    canArchive(thread)
  );
}

// Follows the thread.toggleRead handler in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** What marks the thread read when its latest reply is unread, and unread when it isn't. */
export function toggleReadCommand(thread: IWireThreadShell): IThreadCommand | null {
  if (!canMarkUnread(thread)) return null;
  if (!needsVisit(thread)) return { Kind: "markUnread" };
  const completedAt = thread.latestRunCompletedAt ?? thread.updatedAt;
  return {
    Kind: "visit",
    VisitedAt:
      Date.parse(thread.updatedAt) > Date.parse(completedAt) ? thread.updatedAt : completedAt,
  };
}

/** A ready row whose latest run finished since the last visit shows Done. */
export type ISidebarStatus = ThreadListStatus | "done";

export const listStatus = (status: ISidebarStatus): ThreadListStatus =>
  status === "done" ? "ready" : status;

export const isBusy = (status: ISidebarStatus): boolean =>
  status === "working" || status === "preparing";

/** The agent waits on work only the user can finish, such as a sign-in link. */
export const waitsOnUser = (thread: IWireThreadShell): boolean =>
  backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? []);

/** The shell stream's status, as the connection phase a busy row shows. */
export type IRowConnection = ThreadListStatusInput["connectionPhase"];

const ROW_CONNECTION: Record<string, IRowConnection> = {
  connected: "connected",
  connecting: "reconnecting",
  backoff: "reconnecting",
  offline: "offline",
  blocked: "error",
  available: "available",
};

export const rowConnection = (status: ResourceStatus) =>
  status.state === "live" ? ROW_CONNECTION[status.detail ?? "connected"] : undefined;

// Follows presentThreadShell and shellRuntime in packages/client-runtime/src/state/models.ts, for
// the fields the thread-status functions read.
export function statusInput(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
  connection?: IRowConnection,
): ThreadListRowStatusInput {
  const request = thread.pendingRuntimeRequest;
  const runtime = runtimeStatus(thread);
  const input = {
    hasPendingApprovals:
      request !== null && request.kind !== "user_input" && request.kind !== "auth_refresh",
    hasPendingUserInput: request?.kind === "user_input" || waitsOnUser(thread),
    pendingSubagentRequest: subagent ?? null,
    pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
    runtime:
      runtime === null
        ? null
        : {
            status: runtime,
            activeRunId: thread.activeRunId ?? null,
            lastErrorClass: thread.lastErrorClass ?? null,
          },
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
    connectionPhase: connection,
    pendingBackgroundTasks: thread.pendingBackgroundTasks ?? [],
    source: { pendingRuntimeRequest: request, latestRunQuiet: thread.latestRunQuiet },
    latestRun:
      thread.latestRunId === null
        ? null
        : {
            runId: thread.latestRunId,
            status: thread.status === "idle" ? "completed" : thread.status,
            requestedAt: thread.latestRunRequestedAt ?? null,
            startedAt: thread.latestRunStartedAt ?? null,
            completedAt: runCompletedAt(thread),
          },
    lastVisitedAt: thread.lastVisitedAt,
  };
  return input as unknown as ThreadListRowStatusInput;
}

// Follows resolveSidebarThreadStatus in apps/web/src/components/sidebar/SidebarThreadRow.tsx,
// without its woke state. A finished plan or an unread reply is ready or done here even while
// background work runs, where stock shows that work: `threadWorking` counts it as the user's.
// `working` is the thread's entry in `backgroundRows`, which a sidebar row must pass if it has one.
export function sidebarStatus(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
  connection?: IRowConnection,
  working = threadWorking(thread, subagent),
): ISidebarStatus {
  const input = statusInput(thread, subagent, connection);
  const status = resolveThreadListRowStatus(input);
  if (status !== "ready" && (working || !isAgentsTurn(status))) return status;
  return hasUnseenCompletion(input) ? "done" : "ready";
}

/** The statuses of a row whose next step is the agent's; a connection shows only on those. */
const AGENTS_TURN = new Set<ISidebarStatus>([
  "preparing",
  "working",
  "waiting",
  "connecting",
  "reconnecting",
  "offline",
]);

export const isAgentsTurn = (status: ISidebarStatus): boolean => AGENTS_TURN.has(status);

export interface ISidebarSections {
  Pinned: IWireThreadShell[];
  Active: IWireThreadShell[];
  /** Filled only while the Working section is on. */
  Working: IWireThreadShell[];
  Snoozed: IWireThreadShell[];
  Settled: IWireThreadShell[];
}

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** The thread's turn has ended, and only background work keeps it from being finished. */
export const onlyBackgroundRuns = (thread: IWireThreadShell): boolean =>
  thread.latestRunId !== null &&
  !ACTIVE_RUN.has(thread.status) &&
  thread.activeRunId == null &&
  thread.activityRunStatus == null &&
  backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);

// Follows isThreadWorking in packages/client-runtime/src/state/threadInbox.ts, except that a reply
// the user hasn't read is theirs to act on while background work runs.
export function threadWorking(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") return false;
  if (waitsOnUser(thread) || subagent !== undefined) return false;
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return false;
  const runtime = runtimeStatus(thread);
  if (runtime === null || (!ACTIVE_RUN.has(runtime) && runtime !== "idle")) return false;
  if (onlyBackgroundRuns(thread) && hasUnseenCompletion(statusInput(thread, subagent)))
    return false;
  const runSettled =
    thread.latestRunId !== null &&
    !ACTIVE_RUN.has(thread.status) &&
    thread.activeRunId !== thread.latestRunId;
  return !(thread.interactionMode === "plan" && thread.hasActionableProposedPlan && runSettled);
}

// Follows the `actionable`, `excluded` and `placement` checks of createInboxReturnTracker in
// packages/client-runtime/src/state/threadInbox.ts, except that a pinned thread isn't excluded: its
// row's look takes the grace, though its place doesn't.
function inboxFacts(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
  now: number,
  wasWorking: boolean | undefined,
  isOpen: boolean,
): IInboxFacts {
  const request = thread.pendingRuntimeRequest;
  const ended = runCompletedAt(thread);
  const endedAt = ended === null ? NaN : Date.parse(ended);
  // Opening a thread reads its reply, which must not move the row until the user leaves it.
  const heldOpen = isOpen && wasWorking === false && onlyBackgroundRuns(thread);
  const working = !heldOpen && threadWorking(thread, subagent);
  return {
    Id: thread.id,
    Working: working,
    Actionable:
      (request !== null && request.kind !== "auth_refresh") ||
      waitsOnUser(thread) ||
      subagent !== undefined ||
      (thread.pendingGuestMessageCount ?? 0) > 0 ||
      (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) ||
      thread.lastError != null ||
      (thread.latestRunId !== null && thread.status === "failed"),
    Excluded:
      thread.archivedAt != null ||
      thread.deletedAt != null ||
      thread.settledOverride === "settled" ||
      isSnoozed(thread, now, subagent),
    Placement:
      working || wasWorking
        ? JSON.stringify([
            thread.archivedAt,
            thread.deletedAt,
            thread.pinnedAt,
            thread.settledOverride,
            thread.settledAt,
            thread.snoozedAt,
            thread.snoozedUntil,
            thread.activeOrderKey,
          ])
        : null,
    EndedAt: Number.isFinite(endedAt) ? endedAt : null,
    OrderedAt: thread.activeOrderAt ?? null,
  };
}

/**
 * Project folders always split working threads from the rest; the flat list does while stock's
 * Working section setting is on. The boring sidebar never does.
 */
export const splitsWorking = (selection: ISelection | undefined): boolean =>
  selection !== undefined &&
  selection.ClientSettings?.boringSidebarEnabled !== true &&
  (selection.Preferences.GroupByProject ||
    (selection.ClientSettings?.sidebarWorkingShelfEnabled ?? true));

const inboxOf = transientKind("Shell/Inbox", { Entries: {}, Returns: {} } as IInbox);

const rowHoldOf = transientKind("Shell/RowHold", {
  Working: null as Record<string, boolean> | null,
});

/** Keeps the folders' rows from changing group until released, then moves them all at once. */
export const holdRows = action(function* holdRows(draft: IShell, held: boolean): ActionGenerator {
  const hold = yield* rowHoldOf(draft);
  if (!held) {
    hold.Working = null;
    return;
  }
  if (hold.Working !== null) return;
  const inbox = yield* inboxOf(draft);
  const subagents = yield* select(subagentRequests, draft);
  hold.Working = Object.fromEntries(
    (yield* select(listedThreads, draft)).map((thread) => [
      thread.id,
      isWorkingIn(inbox, thread.id, threadWorking(thread, subagents[thread.id])),
    ]),
  );
});

export function* heldRows(draft: IShell): SelectorGenerator<Record<string, boolean> | null> {
  return (yield* rowHoldOf(draft)).Working;
}

export const followInbox = action(function* followInbox(draft: IShell): ActionGenerator {
  if (!(yield* streamState(draft)).Synchronized) return;
  const inbox = yield* inboxOf(draft);
  const now = yield* clockNowEffect();
  observeInbox(inbox, yield* select(listedFacts(now), draft), now);
  yield* scheduleInbox(draft, inbox, now);
});

const listedFacts = (now: number) =>
  function* listedFacts(draft: IShell): SelectorGenerator<IInboxFacts[]> {
    const { Entries } = yield* inboxOf(draft);
    const subagents = yield* subagentRequests(draft);
    const openId = yield* sidebarRowThreadId(draft);
    return (yield* listedThreads(draft)).map((thread) =>
      inboxFacts(
        thread,
        subagents[thread.id],
        now,
        Entries[thread.id]?.Working,
        thread.id === openId,
      ),
    );
  };

function* scheduleInbox(draft: IShell, inbox: IInbox, now: number): ActionGenerator {
  yield* stopTimer(InboxGrace, draft);
  const deadline = inboxDeadline(inbox);
  if (deadline !== null)
    yield* startTimer(InboxGrace, draft, { everyMs: Math.max(0, deadline - now) });
}

// Follows startThreadNotifications in apps/web/src/components/ThreadNotificationCoordinator.tsx.
// Written out, since `emptyNotifyGate`'s module imports this one and may not have run yet.
const notifyGateOf = transientKind<INotifyGate>("Shell/Notify", {
  Previous: {},
  Handled: {},
  Releases: {},
  Attended: {},
  Visited: {},
});

// Follows syncEnvironments in ThreadNotificationCoordinator.tsx: either setting keeps it watching.
function* notifying(draft: IShell): SelectorGenerator<boolean> {
  const settings = (yield* getData(draft, "Selection"))?.ClientSettings;
  return (
    (settings?.notificationMode ?? "off") !== "off" || settings?.inAppNotificationsEnabled === true
  );
}

export const notifyChanges = action(function* notifyChanges(draft: IShell): ActionGenerator {
  const gate = yield* notifyGateOf(draft);
  if (!(yield* select(notifying, draft))) {
    if (Object.keys(gate.Previous).length > 0) Object.assign(gate, emptyNotifyGate());
    yield* stopTimer(NotifyRelease, draft);
    return;
  }
  if (!(yield* streamState(draft)).Synchronized) return;
  const now = yield* clockNowEffect();
  const subagents = yield* select(subagentRequests, draft);
  const threads = Object.values(draft.Threads);
  const scope = new Set(yield* select(notifyScope, draft));
  yield* announce(draft, observeNotifications(gate, threads, subagents, now, scope));
  const visited = observeVisits(gate, threads);
  if (visited.length > 0) yield* publishToNearest(draft, "Shell/Visited", { ThreadIds: visited });
  yield* scheduleNotify(draft, gate, now);
});

// Follows inProjectScope in ThreadNotificationCoordinator.tsx: the sidebar's live project filter.
export function* notifyScope(draft: IShell): SelectorGenerator<string[]> {
  const preferences = (yield* getData(draft, "Selection"))?.Preferences;
  if (preferences === undefined || preferences.ProjectScope.length === 0) return [];
  const hidden = new Set(preferences.HiddenProjects);
  const shown = new Set(
    Object.values(draft.Projects)
      .filter((project) => project.archivedAt == null && !hidden.has(project.id))
      .map((project) => project.id),
  );
  return [...liveScope(new Set(preferences.ProjectScope), shown)];
}

function* pauseNotify(draft: IShell): ActionGenerator {
  pauseNotifications(yield* notifyGateOf(draft));
  yield* stopTimer(NotifyRelease, draft);
}

function* scheduleNotify(draft: IShell, gate: INotifyGate, now: number): ActionGenerator {
  yield* stopTimer(NotifyRelease, draft);
  const due = nextRelease(gate);
  if (due !== null) yield* startTimer(NotifyRelease, draft, { everyMs: Math.max(0, due - now) });
}

function* announce(draft: IShell, notes: IThreadNotification[]): ActionGenerator {
  if (notes.length === 0) return;
  const subagents = yield* select(subagentRequests, draft);
  const shown = notes.flatMap((note): IShownNotification[] => {
    const thread = draft.Threads[note.ThreadId];
    if (thread === undefined) return [];
    const status = notificationStatus(note.Kind, thread, subagents[thread.id]);
    return [
      {
        ThreadId: thread.id,
        Kind: note.Kind,
        Status: status,
        Title: notificationTitle(status),
        Body: thread.title,
        Tag: threadNotificationTag(draft.EnvironmentId, thread.id),
      },
    ];
  });
  if (shown.length > 0) yield* publishToNearest(draft, "Shell/Notify", { Notes: shown });
}

/** Which threads read as working, with the exit grace stock gives them. */
export function* shellInbox(draft: IShell): SelectorGenerator<IInbox> {
  return yield* inboxOf(draft);
}

const NO_BACKGROUND_ROWS: Record<string, boolean> = {};

/** For each thread only background work keeps busy, whether its row reads as working. */
export function* backgroundRows(draft: IShell): SelectorGenerator<Record<string, boolean>> {
  const held = Object.values(draft.Threads).filter(onlyBackgroundRuns);
  if (held.length === 0) return NO_BACKGROUND_ROWS;
  const inbox = yield* inboxOf(draft);
  const subagents = yield* subagentRequests(draft);
  return Object.fromEntries(
    held.map((thread) => [
      thread.id,
      isWorkingIn(inbox, thread.id, threadWorking(thread, subagents[thread.id])),
    ]),
  );
}

function failureEdgeAt(thread: IWireThreadShell): string | null | undefined {
  if (runtimeStatus(thread) !== "failed") return undefined;
  return thread.latestRunId !== null && thread.status === "failed"
    ? runCompletedAt(thread)
    : thread.updatedAt;
}

function blocksSnooze(thread: IWireThreadShell, subagent: ISubagentRequest | undefined): boolean {
  const request = thread.pendingRuntimeRequest;
  return (
    (request !== null && request.kind !== "user_input") ||
    subagent !== undefined ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  );
}

// A question already open when the thread was snoozed waits for the snooze to end.
function raisedHandWhileSnoozed(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
): boolean {
  if (blocksSnooze(thread, subagent)) return true;
  const request = thread.pendingRuntimeRequest;
  if (request?.kind !== "user_input" && !waitsOnUser(thread)) return false;
  const askedAt = pendingQuestionAt(thread);
  const snoozedAt = thread.snoozedAt;
  return snoozedAt == null || askedAt == null || !(Date.parse(askedAt) <= Date.parse(snoozedAt));
}

// Follows pendingUserInputAt in presentThreadShell, packages/client-runtime/src/state/models.ts:
// the newest of an open question and every marked wait, so any fresh ask wakes a snooze.
function pendingQuestionAt(thread: IWireThreadShell): string | null {
  const request = thread.pendingRuntimeRequest;
  let newest = request?.kind === "user_input" ? request.createdAt : null;
  for (const task of thread.pendingBackgroundTasks ?? []) {
    const at = task.needsUserAction === true ? task.needsUserActionAt : undefined;
    if (at !== undefined && (newest === null || Date.parse(at) > Date.parse(newest))) newest = at;
  }
  return newest;
}

// Follows canSnooze in packages/client-runtime/src/state/threadSettled.ts.
export function canSnooze(
  thread: IWireThreadShell,
  subagent: ISubagentRequest | undefined,
  now: number,
): boolean {
  if (blocksSnooze(thread, subagent)) return false;
  const status = runtimeStatus(thread);
  return !hasQueuedTurnStart(
    {
      latestUserMessageAt: thread.latestUserMessageAt,
      runtime: status === null ? null : { status },
      latestRun:
        thread.latestRunId === null
          ? null
          : {
              requestedAt: thread.latestRunRequestedAt ?? null,
              startedAt: thread.latestRunStartedAt ?? null,
              completedAt: runCompletedAt(thread),
            },
    },
    { now: DateTime.formatIso(DateTime.makeUnsafe(now)) },
  );
}

// Follows effectiveSnoozed and threadRaisedHandWhileSnoozed in
// packages/client-runtime/src/state/threadSettled.ts.
export function isSnoozed(
  thread: IWireThreadShell,
  now: number,
  subagent: ISubagentRequest | undefined,
): boolean {
  if (thread.snoozedUntil == null) return false;
  const wakeAt = Date.parse(thread.snoozedUntil);
  if (Number.isNaN(wakeAt) || wakeAt <= now) return false;
  if (raisedHandWhileSnoozed(thread, subagent)) return false;
  const failedAt = failureEdgeAt(thread);
  if (failedAt === undefined) return true;
  const snoozedAt = thread.snoozedAt;
  return snoozedAt != null && (failedAt == null || !(Date.parse(failedAt) > Date.parse(snoozedAt)));
}

const newestFirst = (left: string | null | undefined, right: string | null | undefined): number =>
  Date.parse(right ?? "") - Date.parse(left ?? "");

export interface IProjectFolder {
  ProjectId: string;
  Project: IWireProject | undefined;
  Threads: IWireThreadShell[];
}

/** Leaves out threads of projects hidden on this client, except the selected one. */
export function unhiddenThreads(
  threads: IWireThreadShell[],
  hidden: ReadonlySet<string>,
  selectedId: string | null,
): IWireThreadShell[] {
  if (hidden.size === 0) return threads;
  return threads.filter((thread) => !hidden.has(thread.projectId) || thread.id === selectedId);
}

/** Folds `threads` into a folder per project, keeping their order within each folder. */
export function projectFolders(
  threads: IWireThreadShell[],
  projects: Record<string, IWireProject>,
  hidden: ReadonlySet<string> = new Set(),
): IProjectFolder[] {
  const folders = new Map<string, IProjectFolder>();
  const folderOf = (projectId: string) => {
    let folder = folders.get(projectId);
    if (folder === undefined) {
      folder = { ProjectId: projectId, Project: projects[projectId], Threads: [] };
      folders.set(projectId, folder);
    }
    return folder;
  };
  for (const project of Object.values(projects)) {
    if (project.archivedAt == null && !hidden.has(project.id)) folderOf(project.id);
  }
  for (const thread of threads) folderOf(thread.projectId).Threads.push(thread);
  return [...folders.values()];
}

// `threads` keeps its order within Active, so the inbox stays on the server's order key.
export function sidebarSections(
  threads: IWireThreadShell[],
  now: number,
  subagents: Record<string, ISubagentRequest>,
): ISidebarSections {
  const sections: ISidebarSections = {
    Pinned: [],
    Active: [],
    Working: [],
    Snoozed: [],
    Settled: [],
  };
  for (const thread of threads) {
    if (isSnoozed(thread, now, subagents[thread.id])) sections.Snoozed.push(thread);
    else if (thread.settledOverride === "settled") sections.Settled.push(thread);
    else if (thread.pinnedAt != null) sections.Pinned.push(thread);
    else sections.Active.push(thread);
  }
  sections.Pinned = sortPinnedThreadsByOrderKey(sections.Pinned);
  sections.Snoozed.sort(
    (left, right) => Date.parse(left.snoozedUntil ?? "") - Date.parse(right.snoozedUntil ?? ""),
  );
  sections.Settled.sort((left, right) => newestFirst(left.settledAt, right.settledAt));
  return sections;
}

export function needsVisit(thread: IWireThreadShell): boolean {
  const completed = thread.latestRunCompletedAt;
  if (completed == null) return false;
  const visited = thread.lastVisitedAt;
  return visited == null || Date.parse(completed) > Date.parse(visited);
}

export function activityAt(thread: IWireThreadShell): string | null {
  return resolveThreadActivityTimestamp({
    latestUserMessageAt: thread.latestUserMessageAt ?? null,
    updatedAt: thread.updatedAt,
    latestRun:
      thread.latestRunId === null
        ? null
        : {
            requestedAt: thread.latestRunRequestedAt ?? null,
            startedAt: thread.latestRunStartedAt ?? null,
            completedAt: runCompletedAt(thread),
          },
  } as never);
}

// Follows resolveThreadWorkingStartedAt in packages/client-runtime/src/state/models.ts.
export function workingStartedAt(thread: IWireThreadShell): string | null {
  const valid = (value: string | null | undefined) =>
    value != null && Number.isFinite(Date.parse(value)) ? value : null;
  if (runtimeStatus(thread) === null) return null;
  if (thread.activityRunStartedAt !== undefined) return valid(thread.activityRunStartedAt);
  if (thread.latestRunId === null || thread.latestRunId !== thread.activeRunId) return null;
  if (runCompletedAt(thread) !== null) return null;
  return valid(thread.latestRunStartedAt) ?? valid(thread.latestRunRequestedAt);
}

export default createProvider<IShell>("Shell");
