// Follows startHandoff, startAsk and startFixFindings in
// apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx, and appendHandoff in
// pullRequestDetail.logic.ts beside it.
import { action, type ActionGenerator, attempt, open, type OpenGenerator } from "treflex";

import { isReviewComment, referencedRecords } from "./contextRecords";
import { pullRequestActivityEffect } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { type IPullRequestPanel, pullRequestTarget } from "./PullRequest";
import { isPlainPullRequest } from "./pullRequestContext";
import { fixFindingsTask, type IPullRequestTask } from "./pullRequestHandoffs";
import { changeRequestTerms } from "./pullRequestLook";
import { readableFailure } from "./pullRequestRules";
import { pullRequestsOf } from "./RightPanel";
import { appendContextRecords, type IThreadSession } from "./ThreadSession";

export const TASK_ADDED = "The task is in the composer. Read it over, then send.";
export const QUESTION_ADDED = "The question is in the composer. Read it over, then send.";

/** Adds work on a pull request to the end of the draft, for the person to read and send. */
export function* appendTask(
  draft: IThreadSession,
  { Prompt, Records }: IPullRequestTask,
): ActionGenerator {
  const held = referencedRecords(draft.Draft, draft.Contexts).filter(isReviewComment);
  // A draft that already asks for a change mustn't be told to only answer.
  const records = Records.filter((record) => {
    const known = held.find(({ contextId }) => contextId === record.contextId);
    return known === undefined || !isPlainPullRequest(known) || isPlainPullRequest(record);
  });
  yield* appendContextRecords(draft, records, Prompt);
}

export const addPullRequestTask = action(function* addPullRequestTask(
  draft: IThreadSession,
  task: IPullRequestTask,
  said: string = TASK_ADDED,
): ActionGenerator {
  yield* appendTask(draft, task);
  yield* toast({ Kind: "success", Title: "Added to the composer", Description: said });
});

/** Everything a pull request has left to fix, reading its conversation if it isn't here. */
export function* readFindings(
  find: () => IPullRequestPanel | undefined,
  prepared: boolean,
): OpenGenerator<IPullRequestTask | null> {
  const panel = find();
  if (!panel?.Detail) return null;
  let activity = panel.Activity;
  if (activity === null) {
    const [failure, read] = yield* attempt(
      open(pullRequestActivityEffect(pullRequestTarget(panel))),
      ServerError,
    );
    if (failure) {
      yield* toast({
        Kind: "error",
        Title: `Could not load ${changeRequestTerms(find()?.Detail?.url).singular} activity`,
        Description: readableFailure(failure.message, "Try again."),
      });
      return null;
    }
    activity = read;
  }
  const now = find();
  if (!now?.Detail) return null;
  const checks = now.ChecksError === undefined ? now.Detail.checks : [];
  return fixFindingsTask(now.Detail, activity, checks, prepared);
}

/** Adds everything a pull request has left to fix to the draft. */
export const fixFindings = action(
  function* fixFindings(draft: IThreadSession, panelId: string): OpenGenerator {
    const task = yield* readFindings(
      () => pullRequestsOf(draft.Panels.Right).find((panel) => panel.$Id === panelId),
      false,
    );
    if (task !== null) yield* addPullRequestTask(draft, task);
  },
  { whileRunning: "ignore" },
);
