import {
  workflowReferencePullRequest,
  workflowReferenceThreadId,
} from "@t3tools/client-runtime/workflows";
import type { WorkflowRunSubject } from "@t3tools/contracts";

import type { IWorkflowsView } from "./Infrastructure/address";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";

// Follows WorkflowPaneTab in apps/web/src/components/workflows/workflowPane.logic.ts, for the kinds
// this client has a view of.
/** What shows in place of a run: a thread, or a pull request by its key among the run's references. */
export type IRunPane = { ThreadId: string } | { PullRequest: string };

/** The view of a reference here, or null for one that only opens on the web. */
export function runPaneOf(reference: WorkflowRunSubject): IRunPane | null {
  const threadId = workflowReferenceThreadId(reference);
  if (threadId !== null) return { ThreadId: threadId };
  return workflowReferencePullRequest(reference) === null ? null : { PullRequest: reference.key };
}

export function shownPane(view: IWorkflowsView): IRunPane | null {
  if (view.Pane !== null) return { ThreadId: view.Pane };
  return view.PullRequest === null ? null : { PullRequest: view.PullRequest };
}

const keyOf = (pane: IRunPane) =>
  "ThreadId" in pane ? `thread ${pane.ThreadId}` : `pullRequest ${pane.PullRequest}`;

export const samePane = (one: IRunPane | null, other: IRunPane | null) =>
  one === null || other === null ? one === other : keyOf(one) === keyOf(other);

const hostOf = (url: string | null) =>
  url !== null && URL.canParse(url) ? new URL(url).hostname : "";

/** What reads a referenced pull request from its host. */
export function referencedPullRequest(
  reference: WorkflowRunSubject,
): { Reference: IPullRequestReference; Url: string | null } | null {
  const held = workflowReferencePullRequest(reference);
  return held === null
    ? null
    : {
        Reference: {
          ProjectId: held.projectId,
          Host: held.host ?? hostOf(reference.url),
          Repository: held.repository,
          Number: held.number,
        },
        Url: reference.url,
      };
}
