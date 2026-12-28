// Follows startHandoff, startAsk and startFixFindings in
// apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx, and appendHandoff in
// pullRequestDetail.logic.ts beside it.
import { action, type ActionGenerator, attempt, open, type OpenGenerator } from "treflex";

import { isReviewComment, referencedRecords } from "./contextRecords";
import { pullRequestActivityEffect } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { pullRequestTarget } from "./PullRequest";
import { isPlainPullRequest } from "./pullRequestContext";
import { fixFindingsTask, type IPullRequestTask } from "./pullRequestHandoffs";
import { changeRequestTerms } from "./pullRequestLook";
import { readableFailure } from "./pullRequestRules";
import { pullRequestsOf } from "./RightPanel";
import { appendContextRecords, type IThreadSession } from "./ThreadSession";

export const TASK_ADDED = "The task is in the composer. Read it over, then send.";
export const QUESTION_ADDED = "The question is in the composer. Read it over, then send.";

/** Adds work on a pull request to the end of the draft, for the person to read and send. */
export const addPullRequestTask = action(function* addPullRequestTask(
  draft: IThreadSession,
  { Prompt, Records }: IPullRequestTask,
  said: string = TASK_ADDED,
): ActionGenerator {
  const held = referencedRecords(draft.Draft, draft.Contexts).filter(isReviewComment);
  // A draft that already asks for a change mustn't be told to only answer.
  const records = Records.filter((record) => {
    const known = held.find(({ contextId }) => contextId === record.contextId);
    return known === undefined || !isPlainPullRequest(known) || isPlainPullRequest(record);
  });
  yield* appendContextRecords(draft, records, Prompt);
  yield* toast({ Kind: "success", Title: "Added to the composer", Description: said });
});

/** Adds everything a pull request has left to fix, reading its conversation if it isn't here. */
export const fixFindings = action(
  function* fixFindings(draft: IThreadSession, panelId: string): OpenGenerator {
    const find = () => pullRequestsOf(draft.Panels.Right).find((panel) => panel.$Id === panelId);
    const panel = find();
    if (panel === undefined || panel.Detail === null) return;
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
        return;
      }
      activity = read;
    }
    const now = find();
    if (!now?.Detail) return;
    const checks = now.ChecksError === undefined ? now.Detail.checks : [];
    yield* addPullRequestTask(draft, fixFindingsTask(now.Detail, activity, checks));
  },
  { whileRunning: "ignore" },
);
