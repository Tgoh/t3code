import {
  workflowReferenceIssue,
  workflowReferenceLabel,
  workflowReferencePullRequest,
  workflowReferenceThreadId,
} from "@t3tools/client-runtime/workflows";
import type { WorkflowRunSubject } from "@t3tools/contracts";

import type { IWorkflowsView } from "./Infrastructure/address";
import type { IIssueReference } from "./Infrastructure/issues";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";

// Follows WorkflowPaneTab in apps/web/src/components/workflows/workflowPane.logic.ts, for the kinds
// this client has a view of.
/**
 * What shows in place of a run: a thread, or a pull request or issue by its key among the run's
 * references.
 */
export type IRunPane = { ThreadId: string } | { PullRequest: string } | { Issue: string };

/** The view of a reference here, or null for one that only opens on the web. */
export function runPaneOf(reference: WorkflowRunSubject): IRunPane | null {
  const threadId = workflowReferenceThreadId(reference);
  if (threadId !== null) return { ThreadId: threadId };
  if (workflowReferencePullRequest(reference) !== null) return { PullRequest: reference.key };
  return workflowReferenceIssue(reference) === null ? null : { Issue: reference.key };
}

export function shownPane(view: IWorkflowsView): IRunPane | null {
  if (view.Pane !== null) return { ThreadId: view.Pane };
  if (view.PullRequest !== null) return { PullRequest: view.PullRequest };
  return view.Issue === null ? null : { Issue: view.Issue };
}

/** What the address holds to show `pane`, and none of the others. */
export const paneView = (
  pane: IRunPane | null,
): Pick<IWorkflowsView, "Pane" | "PullRequest" | "Issue"> => ({
  Pane: pane !== null && "ThreadId" in pane ? pane.ThreadId : null,
  PullRequest: pane !== null && "PullRequest" in pane ? pane.PullRequest : null,
  Issue: pane !== null && "Issue" in pane ? pane.Issue : null,
});

function keyOf(pane: IRunPane): string {
  if ("ThreadId" in pane) return `thread ${pane.ThreadId}`;
  return "PullRequest" in pane ? `pullRequest ${pane.PullRequest}` : `issue ${pane.Issue}`;
}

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

/** What reads a referenced issue from its tracker. */
export function referencedIssue(
  reference: WorkflowRunSubject,
): { Reference: IIssueReference; Url: string | null; DisplayKey: string } | null {
  const held = workflowReferenceIssue(reference);
  return held === null
    ? null
    : {
        Reference: {
          ProjectId: held.projectId,
          Tracker: held.tracker,
          Host: held.host ?? hostOf(reference.url),
          Scope: held.scope,
          Key: held.key,
        },
        Url: reference.url,
        DisplayKey: workflowReferenceLabel(reference),
      };
}
