// Follows apps/web/src/homeDraft.ts, routes/_chat.index.tsx, hooks/useScratchProject.ts and
// lib/moveDraftToProject.ts.
import { getLatestThreadForProject } from "@t3tools/client-runtime/state/thread-sort";
import {
  action,
  type ActionGenerator,
  attempt,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
  transientKind,
} from "treflex";

import { shownPlace } from "./checkout";
import { dictationBusy, recording } from "./Dictation";
import { hasContent, newThreadDraft } from "./Drafts";
import { getDefaultDraftWorkspace } from "./draftWorkspace";
import {
  activeProjects,
  freshDraft,
  type IEnvironment,
  leaveThread,
  newThread,
  seedModel,
  selectThread,
  showThread,
} from "./Environment";
import { minute } from "./Infrastructure/clock";
import { scratchProjectEffect } from "./Infrastructure/commandEffects";
import { focusLandedComposerEffect } from "./Infrastructure/composerRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import { openPromptLink } from "./linkedPrompt";
import { settleWorkspace } from "./newThreadWorkspace";
import { orderProjects, toSortableThread } from "./projectOrder";
import { openView, syncAddress } from "./Settings";
import { isSnoozed, projectsKnown, sidebarThreads, subagentRequests, visitShown } from "./Shell";
import { followCheckout, send } from "./ThreadSession";

const deletes = transientKind("Home/Deletes", {
  /** The threads this client has asked the server to delete, until it answers. */
  ThreadIds: [] as string[],
  /** The projects it has deleted since the page loaded. */
  ProjectIds: [] as string[],
});

/** The project a new thread opens in when nothing says which: the one last written to. */
function* homeProjectId(draft: IEnvironment): SelectorGenerator<string | null> {
  const { ProjectIds: deleted } = yield* deletes(draft);
  const recent = orderProjects(
    (yield* activeProjects(draft)).filter((project) => !deleted.includes(project.id)),
    "updated_at",
    [],
    Object.values(draft.Replica.Shell.Threads),
  );
  return recent[0]?.id ?? null;
}

function* serverKnown(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Replica.Config !== null && (yield* projectsKnown(draft.Replica.Shell));
}

/** Opens a new thread in place of an empty main view, whose address it replaces. */
export function* fillHome(draft: IEnvironment): ActionGenerator {
  const { SelectedThreadId, View } = draft.Local;
  if (SelectedThreadId !== null || View !== null || !(yield* select(serverKnown, draft))) return;
  const projectId = yield* select(homeProjectId, draft);
  if (projectId === null) return;
  yield* showThread(draft, yield* freshDraft(draft, projectId));
  yield* syncAddress(draft, false);
  yield* focusLandedComposerEffect();
}

/** `fillHome`, unless a prompt link is still opening, which fills the view itself. */
export const land = action(function* land(draft: IEnvironment): ActionGenerator {
  if (!(yield* inFlight(openPromptLink, draft))) yield* fillHome(draft);
});

/** `land`, once the server has taken the project's deletion, whose row the shell may still hold. */
export function* landElsewhere(draft: IEnvironment, projectId: string): ActionGenerator {
  (yield* deletes(draft)).ProjectIds.push(projectId);
  yield* land(draft);
}

// Follows getFallbackThreadIdAfterDelete in apps/web/src/components/Sidebar.logic.ts.
/** The newest listed thread left in the project once `deleting` go, unless it's settled or snoozed. */
const fallbackAfterDelete = (threadId: string, deleting: readonly string[]) =>
  function* fallback(draft: IEnvironment): SelectorGenerator<string | null> {
    const { Shell: shell } = draft.Replica;
    const projectId = shell.Threads[threadId]?.projectId;
    if (projectId === undefined) return null;
    const now = yield* minute();
    const requests = yield* subagentRequests(shell);
    const kept = (yield* sidebarThreads(shell)).filter(
      (thread) =>
        thread.id !== threadId &&
        !deleting.includes(thread.id) &&
        thread.settledOverride !== "settled" &&
        !isSnoozed(thread, now, requests[thread.id]),
    );
    const sort = draft.Local.ClientSettings?.sidebarThreadSortOrder ?? "updated_at";
    return getLatestThreadForProject(kept.map(toSortableThread), projectId, sort)?.id ?? null;
  };

/** Call before asking the server to delete a thread; `afterDelete` takes what it hands back. */
export function* beforeDelete(
  draft: IEnvironment,
  threadId: string,
  deleting: readonly string[],
): ActionGenerator<string | null> {
  (yield* deletes(draft)).ThreadIds.push(threadId);
  return draft.Local.SelectedThreadId === threadId
    ? yield* select(fallbackAfterDelete(threadId, deleting), draft)
    : null;
}

/** Fills the view a deleted thread left with `next`, or a new thread, unless the person moved on. */
export function* afterDelete(
  draft: IEnvironment,
  threadId: string,
  next: string | null,
): ActionGenerator {
  const held = yield* deletes(draft);
  held.ThreadIds = held.ThreadIds.filter((id) => id !== threadId);
  if (draft.Local.SelectedThreadId !== null || draft.Local.View !== null) return;
  if (next === null || draft.Replica.Shell.Threads[next] === undefined) {
    yield* land(draft);
    return;
  }
  yield* showThread(draft, next);
  yield* syncAddress(draft, false);
  yield* handOff(visitShown(draft.Replica.Shell, { Opened: true }));
}

/** Lands after the server drops a thread, unless this client's own delete is about to fill the view. */
export function* landAfterLoss(draft: IEnvironment, threadId: string): ActionGenerator {
  if (!(yield* deletes(draft)).ThreadIds.includes(threadId)) yield* land(draft);
}

/** What the main view shows with nothing open; null while a new thread is on its way. */
export function* homeState(
  draft: IEnvironment,
): SelectorGenerator<"noProjects" | "notStarted" | null> {
  if (draft.Local.SelectedThreadId !== null || !(yield* serverKnown(draft))) return null;
  if ((yield* homeProjectId(draft)) === null) return "noProjects";
  return (yield* inFlight([land, openPromptLink], draft)) ? null : "notStarted";
}

/** The sidebar's home button: the new thread the app lands on, or nothing when that's already open. */
export const goHome = action(function* goHome(draft: IEnvironment): ActionGenerator {
  const projectId = yield* select(homeProjectId, draft);
  const { SelectedThreadId, ThreadSessions, View } = draft.Local;
  if (projectId === null) {
    if (SelectedThreadId !== null) yield* leaveThread(draft, SelectedThreadId);
    if (View !== null) yield* openView(draft, null);
    return;
  }
  const shown = newThreadDraft(ThreadSessions[SelectedThreadId ?? ""]);
  const isHome = shown?.ProjectId === projectId && shown.GroupId === undefined;
  if (View === null && isHome && !hasContent(shown)) return;
  yield* selectThread(draft, yield* freshDraft(draft, projectId));
});

/**
 * Takes the open new thread to another project. One that holds something moves there; an empty one
 * gives way to the project's own. `holdsMore` is whether it has keys or images still on their way in.
 */
export const pickDraftProject = action(function* pickDraftProject(
  draft: IEnvironment,
  threadId: string,
  projectId: string,
  holdsMore: boolean,
): ActionGenerator {
  const session = draft.Local.ThreadSessions[threadId];
  const held = newThreadDraft(session);
  if (session === undefined || held === null || held.ProjectId === projectId) return;
  if (yield* inFlight(send, session)) return;
  const { Phase, ThreadId: speaker } = yield* select(recording, draft.Local.Dictation);
  const dictating = speaker === threadId && dictationBusy(Phase);
  if (!hasContent(held) && !holdsMore && !dictating) {
    const { Group } = session;
    const group = Group === undefined ? undefined : { ...Group };
    yield* selectThread(draft, yield* freshDraft(draft, projectId, group));
    return;
  }
  session.NewThreadProjectId = projectId;
  const { Mode = null, FromOrigin = null } = session.Workspace ?? {};
  session.Workspace = { ...getDefaultDraftWorkspace(), Mode, FromOrigin };
  if (session.ModelSelection === null) session.SeededModel = null;
  yield* seedModel(draft, session, projectId);
  const { Opened } = draft.Local.Drafts;
  if (Opened?.ThreadId === threadId) Opened.ProjectId = projectId;
  yield* syncAddress(draft, false);
  yield* handOff(followCheckout(session));
  yield* handOff(settleWorkspace(session));
});

/**
 * Starts a thread outside any project, or takes the open new thread there, and answers whether it
 * did. It leaves someone who has moved on since where they are.
 */
export const startWithoutProject = action(
  function* startWithoutProject(
    draft: IEnvironment,
    threadId: string | null,
    holdsMore: boolean,
  ): OpenGenerator<boolean> {
    const place = yield* select(shownPlace, draft);
    const projectOf = () => draft.Local.ThreadSessions[threadId ?? ""]?.NewThreadProjectId;
    const before = projectOf();
    const [failure, projectId] = yield* attempt(
      open(scratchProjectEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not start without a project", failure);
      return false;
    }
    if ((yield* select(shownPlace, draft)) !== place || projectOf() !== before) return false;
    if (threadId === null) yield* newThread(draft, projectId);
    else yield* pickDraftProject(draft, threadId, projectId, holdsMore);
    return true;
  },
  { whileRunning: "restart" },
);
