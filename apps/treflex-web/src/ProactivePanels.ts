// Follows useProactivePanels in apps/web/src/hooks/useProactivePanels.ts, its rules in
// apps/web/src/components/ChatView.logic.ts and openProactive in apps/web/src/rightPanelStore.ts.
import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import { visibleThreadPullRequests } from "@t3tools/client-runtime/thread-pull-requests";
import {
  action,
  type ActionGenerator,
  getData,
  handOff,
  select,
  type SelectorGenerator,
} from "treflex";

import type { IEnvironment } from "./Environment";
import { panelIsSheetEffect } from "./Infrastructure/panelLayout";
import type { IOfferedPanels } from "./Infrastructure/rightPanelMemory";
import {
  type IPlacedPullRequest,
  linkedPullRequest,
  linkOf,
  placePullRequest,
  threadPullRequests,
} from "./LinkedPullRequests";
import { ACTIVE_RUN, checkpointOfRun, newestRun, repositoriesOfRun } from "./OpenThread";
import { pullRequestKey } from "./PullRequest";
import { openSurface, shownSurface, SUBAGENTS_SURFACE, surfaceOf } from "./RightPanel";
import { subagentOffers } from "./subagentsOverview";
import { type IThreadSession, panelFollowed, placeDefaultDiff } from "./ThreadSession";

/** What the thread on screen last had to show, so only something new opens the panel. */
interface IPanelWatch {
  /** The turn running then. Missing until the thread's first look, which offers its last turn. */
  RunId?: string | null;
  PullRequests: string | null;
  Subagents: string | null;
  /** The person's panel choices when `ChoiceRunId` started. A later choice refuses every offer. */
  Choice: number;
  ChoiceRunId: string | null;
}

export interface IPanelOffers {
  /** Counts the panel changes the person made. */
  Choice: number;
  /** Null while the thread is off screen. */
  Watch: IPanelWatch | null;
  /** A finished turn waiting for its checkpoint, with the choice count it would have opened at. */
  Waiting: { RunId: string; Choice: number } | null;
  /** The key of the thread's linked pull request when it was last on screen. */
  Linked: string | null;
  /** The last offers of each kind, opened or refused, which aren't made again. */
  Offered: IOfferedPanels;
}

const idsOf = (key: string | null | undefined): string[] =>
  (key ?? "").split(",").filter((id) => id !== "");

const recordsOf = (key: string | null | undefined): string[] =>
  idsOf(key).flatMap((entry) => entry.split("|"));

/** Whether each subagent was offered before, under any of its records. */
export function subagentsOffered(offered: string | undefined, key: string): boolean {
  const seen = new Set(recordsOf(offered));
  return idsOf(key).every((entry) => entry.split("|").some((id) => seen.has(id)));
}

/** A subagent that starts while the panel is closed opens it again, whatever was chosen since. */
function reopensFor(before: string | null, key: string, activeKey: string | null): boolean {
  if (before === null) return false;
  const known = new Set(idsOf(before));
  const active = new Set(idsOf(activeKey));
  return idsOf(key).some((id) => !known.has(id) && active.has(id));
}

function* offerSubagents(
  draft: IThreadSession,
  key: string,
  activeKey: string | null,
  before: string | null,
  choice: number,
): ActionGenerator {
  const { Offers } = draft;
  const { Right } = draft.Panels;
  const seen = subagentsOffered(Offers.Offered.Subagents, key);
  Offers.Offered.Subagents = [
    ...new Set([...recordsOf(Offers.Offered.Subagents), ...recordsOf(key)]),
  ]
    .sort()
    .join(",");
  const shown = shownSurface(Right);
  const chosen = shown === null && reopensFor(before, key, activeKey) ? Offers.Choice : choice;
  const listed = Right.Open && surfaceOf(Right, SUBAGENTS_SURFACE) !== null;
  if (!seen && !listed && chosen === Offers.Choice) {
    const front = Right.FrontId;
    openSurface(Right, { Kind: "subagents" });
    // Coming forward would take a side thread's message box away while it's typed in.
    if (shown?.Kind === "thread" && !(yield* select(readsOnly(shown.ThreadId), draft)))
      Right.FrontId = front;
  }
  yield* panelFollowed(draft);
}

const readsOnly = (threadId: string) =>
  function* readsOnly(draft: IThreadSession): SelectorGenerator<boolean> {
    const replica = yield* getData(draft, "Replica");
    const kind = sideThreadKindOf(
      replica?.OpenThreads[threadId]?.Thread ?? replica?.Shell.Threads[threadId],
    );
    return kind !== null && sideThreadComposer(kind) === "read-only";
  };

function* offerPullRequests(
  draft: IThreadSession,
  key: string,
  visible: number,
  choice: number,
): ActionGenerator {
  const { Offers } = draft;
  const { Right } = draft.Panels;
  const linked = yield* select(linkedPullRequest, draft);
  const single = visible > 1 ? null : linked;
  const offer = single === null ? key : pullRequestKey(single.Reference);
  if (Offers.Offered.PullRequests === offer) return;
  Offers.Offered.PullRequests = offer;
  const held = Right.Surfaces.some((surface) =>
    single === null
      ? surface.Kind === "pullRequests"
      : surface.Kind === "pullRequest" && pullRequestKey(surface.Panel.Reference) === offer,
  );
  if (choice === Offers.Choice && !held) {
    if (single === null) openSurface(Right, { Kind: "pullRequests" });
    else yield* placePullRequest(draft, single.Reference, single.Url, false);
  }
  yield* panelFollowed(draft);
}

const DIFF_FILES = 3;
const DIFF_LINES = 50;

/** Whether a finished turn changed enough to show, or null while that isn't known. */
const turnWorthShowing = (runId: string) =>
  function* turnWorthShowing(draft: IThreadSession): SelectorGenerator<boolean | null> {
    const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
    if (thread === undefined) return null;
    const checkpoint = checkpointOfRun(thread, runId);
    const repositories = yield* repositoriesOfRun(thread, runId);
    if (repositories === null) {
      if (checkpoint === undefined || checkpoint.status === "missing") return null;
      const isRepo = draft.Details?.IsRepo ?? null;
      if (isRepo === null) return null;
      if (!isRepo || checkpoint.status !== "ready" || checkpoint.files.length === 0) return false;
    }
    const { totals } = turnChanges({
      files: [],
      ...checkpoint,
      ...(repositories === null ? {} : { repositories }),
    } as Parameters<typeof turnChanges>[0]);
    return totals.count >= DIFF_FILES || totals.additions + totals.deletions >= DIFF_LINES;
  };

function* offerDiff(draft: IThreadSession, runId: string, choice: number): ActionGenerator {
  const { Offers } = draft;
  if (Offers.Offered.Diff === runId) return;
  Offers.Offered.Diff = runId;
  const shown = shownSurface(draft.Panels.Right)?.Kind;
  const covered = shown === "diff" || shown === "pullRequest" || shown === "pullRequests";
  if (choice === Offers.Choice && !covered) yield* placeDefaultDiff(draft);
  yield* panelFollowed(draft);
}

/** Moves the panel from the thread's linked pull request to the one that replaced it. */
function* followLinked(
  draft: IThreadSession,
  linked: IPlacedPullRequest | null,
  choice: number,
): ActionGenerator<boolean> {
  const { Offers } = draft;
  const key = linked === null ? null : pullRequestKey(linked.Reference);
  const before = Offers.Linked;
  if (key === before) return false;
  Offers.Linked = key;
  const shown = shownSurface(draft.Panels.Right);
  if (linked === null || key === null || before === null || shown?.Kind !== "pullRequest")
    return false;
  if (pullRequestKey(shown.Panel.Reference) !== before) return false;
  Offers.Offered.PullRequests = key;
  if (choice === Offers.Choice) yield* placePullRequest(draft, linked.Reference, linked.Url, false);
  yield* panelFollowed(draft);
  return true;
}

/** The thread's newest turn, or null while the thread or the server's config isn't loaded. */
function* latestTurn(
  draft: IThreadSession,
): SelectorGenerator<{ Latest: { Id: string; Status: string } | null } | null> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  if (replica === undefined || replica.Config === null || thread?.Thread == null) return null;
  const latest = newestRun(thread);
  return { Latest: latest === null ? null : { Id: latest.id, Status: latest.status } };
}

/** Opens the panel on what the thread newly has to show, unless the person chose a tab since. */
const followOffers = action(function* followOffers(
  draft: IThreadSession,
  enabled: boolean,
): ActionGenerator {
  const { Offers } = draft;
  const turn = yield* select(latestTurn, draft);
  if (turn === null) return;

  const { Latest: latest } = turn;
  const running = latest !== null && ACTIVE_RUN.has(latest.Status) ? latest.Id : null;
  Offers.Watch ??= {
    PullRequests: null,
    Subagents: null,
    Choice: Offers.Choice,
    ChoiceRunId: null,
  };
  const watch = Offers.Watch;
  const before = { ...watch };
  if (running !== null && running !== watch.ChoiceRunId) {
    watch.Choice = Offers.Choice;
    watch.ChoiceRunId = running;
  }
  const linked = yield* select(linkedPullRequest, draft);
  const followed = yield* followLinked(draft, linked, watch.Choice);
  if (!enabled) return;

  const links = visibleThreadPullRequests(yield* select(threadPullRequests, draft));
  const pullRequests =
    links.length > 0
      ? links.map(linkOf).sort().join(",")
      : linked === null
        ? null
        : pullRequestKey(linked.Reference);
  const subagents = yield* select(subagentOffers, draft);
  const newLink = pullRequests !== null && pullRequests !== before.PullRequests;
  const newSubagents = subagents.Key !== null && subagents.Key !== before.Subagents;
  watch.PullRequests = pullRequests;
  watch.Subagents = subagents.Key;
  watch.RunId = running;
  // A sheet covers the chat, so nothing opens one, and what came meanwhile isn't offered later.
  if ((yield* panelIsSheetEffect()) && !draft.Panels.Right.Maximized) {
    Offers.Waiting = null;
    return;
  }

  const linkWaits = newLink && subagents.Active;
  if (linkWaits) watch.PullRequests = before.PullRequests;
  if (newSubagents && (subagents.Active || pullRequests === null))
    yield* offerSubagents(
      draft,
      subagents.Key!,
      subagents.ActiveKey,
      before.Subagents,
      watch.Choice,
    );
  else if (newLink && !linkWaits && !followed)
    yield* offerPullRequests(draft, pullRequests, links.length, watch.Choice);

  const seenRun = before.RunId;
  const completed =
    latest?.Status === "completed" && (seenRun === undefined || seenRun === latest.Id)
      ? latest.Id
      : null;
  const diffable = completed !== null && pullRequests === null;
  const worth =
    diffable && !subagents.Active ? yield* select(turnWorthShowing(completed), draft) : false;
  if (worth === null || linkWaits || (diffable && subagents.Active)) {
    if (seenRun === undefined) delete watch.RunId;
    else watch.RunId = seenRun;
  }
  if (completed === null) return;
  const choice = Offers.Waiting?.RunId === completed ? Offers.Waiting.Choice : watch.Choice;
  Offers.Waiting = worth === null ? { RunId: completed, Choice: choice } : null;
  if (worth === true) yield* offerDiff(draft, completed, choice);
});

/** Looks at the thread on screen, and forgets what the others last had to show. */
export const followPanels = action(function* followPanels(draft: IEnvironment): ActionGenerator {
  const { View, SelectedThreadId, ThreadSessions, ClientSettings } = draft.Local;
  for (const session of Object.values(ThreadSessions)) {
    const shown =
      View === null && session.ThreadId === SelectedThreadId && session.NewThreadProjectId === null;
    if (shown)
      yield* handOff(followOffers(session, ClientSettings?.proactivePanelsEnabled === true));
    else if (session.Offers.Watch !== null) session.Offers.Watch = null;
  }
});
