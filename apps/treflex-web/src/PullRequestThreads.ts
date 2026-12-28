// Follows startHandoff, startAsk and startFixFindings in
// apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx, for a pull request that no thread
// is showing: the work goes to a new thread's draft.
import { action, type ActionGenerator, attempt, open, type OpenGenerator, select } from "treflex";

import { checkout } from "./checkout";
import type { IEnvMode } from "./draftWorkspace";
import { freshDraft, type IEnvironment, selectThread } from "./Environment";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { dismissToastEffect, toast } from "./Infrastructure/toasts";
import { placePullRequest } from "./LinkedPullRequests";
import { checkoutPullRequest } from "./newThreadWorkspace";
import type { IPullRequestPanel } from "./PullRequest";
import type { IPullRequestTask } from "./pullRequestHandoffs";
import { changeRequestTerms } from "./pullRequestLook";
import { readableFailure } from "./pullRequestRules";
import { appendTask, readFindings, TASK_ADDED } from "./PullRequestTasks";
import { pullRequestsOf, shownSurface } from "./RightPanel";
import { type IThreadSession, panelChanged } from "./ThreadSession";

const RETRY = "Try again from the project, or open a thread first.";

function panelOf(draft: IEnvironment, panelId: string): IPullRequestPanel | undefined {
  const { PullRequestsPage, WorkflowsPage } = draft.Local;
  return [
    ...(PullRequestsPage === null ? [] : pullRequestsOf(PullRequestsPage.Panel)),
    ...(WorkflowsPage?.PullRequest ? [WorkflowsPage.PullRequest] : []),
  ].find((panel) => panel.$Id === panelId);
}

function* openDraft(
  draft: IEnvironment,
  projectId: string,
): ActionGenerator<IThreadSession | null> {
  if (draft.Replica.Shell.Projects[projectId] === undefined) return null;
  const threadId = yield* freshDraft(draft, projectId);
  yield* selectThread(draft, threadId);
  return draft.Local.ThreadSessions[threadId] ?? null;
}

/**
 * Asks about a pull request in a new thread, without checking it out. `guide` is one whose review
 * guide to keep open beside it.
 */
export const askInThread = action(function* askInThread(
  draft: IEnvironment,
  projectId: string,
  task: IPullRequestTask,
  said: string,
  guide: { Reference: IPullRequestReference; Url: string } | null = null,
): ActionGenerator {
  const session = yield* openDraft(draft, projectId);
  if (session === null) {
    yield* toast({ Kind: "error", Title: "Could not open a thread", Description: RETRY });
    return;
  }
  yield* appendTask(session, task);
  if (guide !== null) {
    yield* placePullRequest(session, guide.Reference, null, false);
    const front = shownSurface(session.Panels.Right);
    if (front?.Kind === "pullRequest") {
      front.Panel.Url ??= guide.Url;
      front.Panel.Tab = "guide";
    }
    yield* panelChanged(session);
  }
  yield* toast({ Kind: "success", Title: "Asked in a thread", Description: said });
});

const checkedOut = (mode: IEnvMode, term: string) =>
  mode === "local"
    ? {
        Title: "Checked out here",
        Description: `This repository is on the ${term}'s branch, with a thread open on it.`,
      }
    : {
        Title: "Checked out",
        Description: `The ${term} is in its own worktree, with a thread open on it.`,
      };

export function* checkOutInThread(
  draft: IEnvironment,
  { url, projectId }: { url: string; projectId: string },
  mode: IEnvMode,
  task: IPullRequestTask | null,
): OpenGenerator {
  const term = changeRequestTerms(url).singular;
  const session = yield* openDraft(draft, projectId);
  if (session === null || (yield* select(checkout, session)) === null) {
    yield* toast({
      Kind: "error",
      Title: "Could not open a thread for the checkout",
      Description: RETRY,
    });
    return;
  }
  const { ThreadId } = session;
  const preparing = `checkout:${ThreadId}`;
  yield* toast({
    Kind: "info",
    Title: `Preparing the ${term} checkout...`,
    Id: preparing,
    Sticky: true,
  });
  const said =
    task === null ? checkedOut(mode, term) : { Title: "Checkout ready", Description: TASK_ADDED };
  const [failure, refused] = yield* attempt(
    open(checkoutPullRequest(session, url, mode, term, said)),
    ServerError,
  );
  yield* dismissToastEffect({ Id: preparing });
  const reason = failure ? failure.message : refused;
  if (reason !== null) {
    yield* toast({
      Kind: "error",
      Title: `Could not prepare the ${term} checkout`,
      Description: readableFailure(
        reason,
        "Check that the branch still exists and is not checked out elsewhere, then try again.",
      ),
    });
    return;
  }
  const now = draft.Local.ThreadSessions[ThreadId];
  if (task !== null && now !== undefined) yield* appendTask(now, task);
}

/**
 * Checks a pull request out for a new thread, and gives the thread `task`, `"findings"` being all
 * that's left to fix. `kind` names the control that started it, which says it's running.
 */
export const startHandoff = action(function* startHandoff(
  draft: IEnvironment,
  panelId: string,
  kind: string,
  mode: IEnvMode,
  task: IPullRequestTask | "findings" | null,
): OpenGenerator {
  const panel = panelOf(draft, panelId);
  if (!panel?.Detail || panel.Handoff !== null) return;
  panel.Handoff = kind;
  const work =
    task === "findings" ? yield* readFindings(() => panelOf(draft, panelId), true) : task;
  const held = panelOf(draft, panelId);
  if (held?.Detail && (task === null || work !== null))
    yield* checkOutInThread(draft, held.Detail, mode, work);
  const now = panelOf(draft, panelId);
  if (now !== undefined) now.Handoff = null;
});
