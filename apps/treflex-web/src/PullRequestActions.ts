// Follows PullRequestDetailPanel.tsx, PullRequestDetailActions.tsx and PullRequestActionsMenu.tsx in
// apps/web/src/components/pullRequest. Everything here changes the pull request on its host.
import type { PullRequestMergeMethod } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  CallCancelled,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
} from "treflex";

import {
  actOnPullRequestEffect,
  forgetPullRequestEffect,
  reviewPullRequestEffect,
  updatePullRequestEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import {
  type IPullRequestPanel,
  loadActivity,
  loadPullRequest,
  loadStack,
  pullRequestTarget,
  refreshPullRequest,
} from "./PullRequest";
import { changeRequestTerms } from "./pullRequestLook";
import {
  actionFailure,
  afterAction,
  type IActing,
  needsRead,
  readableFailure,
  withReply,
} from "./pullRequestRules";

/** The commit a merge or review applies to: the one the person was first shown. */
export const shownHead = (panel: IPullRequestPanel): string | null =>
  panel.SeenHead ?? panel.Detail?.headSha ?? null;

export const headPin = (panel: IPullRequestPanel) => {
  const head = shownHead(panel);
  return head === null ? {} : { expectedHeadSha: head };
};

export function* readAgain(draft: IPullRequestPanel): ActionGenerator {
  yield* handOff(loadPullRequest(draft));
  yield* handOff(loadActivity(draft));
}

/** Merges, closes or otherwise acts on the pull request, one action at a time. */
export const actOnPullRequest = action(function* actOnPullRequest(
  draft: IPullRequestPanel,
  acting: IActing,
): OpenGenerator {
  if (draft.Acting !== null || draft.Detail === null) return;
  const { Action, MergeMethod, UpdateMethod } = acting;
  const merges = Action === "merge" || Action === "enable-auto-merge";
  draft.Acting = { ...acting };
  const [failure, reply] = yield* attempt(
    open(
      actOnPullRequestEffect({
        ...pullRequestTarget(draft),
        Input: {
          action: Action,
          ...(merges ? headPin(draft) : {}),
          ...(MergeMethod === undefined ? {} : { mergeMethod: MergeMethod }),
          ...(UpdateMethod === undefined ? {} : { updateMethod: UpdateMethod }),
        },
      }),
    ),
    ServerError,
  );
  const term = changeRequestTerms(draft.Detail?.url).singular;
  if (failure) {
    draft.Acting = null;
    const { Title, Hint } = actionFailure(acting, term);
    yield* toast({
      Kind: "error",
      Title,
      Description: readableFailure(failure.message, Hint),
    });
    // A refused merge usually means new commits, so show what the host has now.
    if (merges) yield* readAgain(draft);
    return;
  }
  if (Action === "revert") yield* toast({ Kind: "success", Title: `Revert ${term} opened` });
  if (Action === "delete-branch") yield* toast({ Kind: "success", Title: "Branch deleted" });
  if (Action === "approve-workflows") {
    // Offering the approval again until the checks say it was given would invite a second one.
    yield* attempt(open(loadPullRequest(draft)), CallCancelled.about(loadPullRequest, draft));
    draft.Acting = null;
    yield* handOff(loadActivity(draft));
    return;
  }
  draft.Acting = null;
  const detail = draft.Detail;
  if (Action === "update-branch" || detail === null) {
    yield* handOff(refreshPullRequest(draft));
    return;
  }
  // A read sent before the action would put back what it changed.
  const reads =
    reply === undefined || needsRead(detail, reply) || (yield* inFlight(loadPullRequest, draft));
  draft.Detail = reply === undefined ? afterAction(detail, Action) : withReply(detail, reply);
  if (reads) {
    yield* readAgain(draft);
    return;
  }
  yield* handOff(loadActivity(draft));
  if (draft.StackRead !== "pending") yield* handOff(loadStack(draft));
});

/** Approves the commit shown, with no comment. */
export const approvePullRequest = action(function* approvePullRequest(
  draft: IPullRequestPanel,
): OpenGenerator {
  if (draft.Approving) return;
  draft.Approving = true;
  const [failure] = yield* attempt(
    open(
      reviewPullRequestEffect({
        ...pullRequestTarget(draft),
        Input: { ...headPin(draft), verdict: "approve", body: "", comments: [] },
      }),
    ),
    ServerError,
  );
  draft.Approving = false;
  if (failure)
    yield* toast({
      Kind: "error",
      Title: "The review could not be submitted",
      Description: readableFailure(failure.message, "Something went wrong. Try again."),
    });
  else {
    draft.Approved = true;
    yield* toast({ Kind: "success", Title: "Review submitted" });
  }
  yield* readAgain(draft);
});

/** Moves on to the commits pushed since the pull request was first shown. */
export const loadNewCommits = action(
  function* loadNewCommits(draft: IPullRequestPanel): OpenGenerator {
    const head = draft.Detail?.headSha ?? null;
    yield* attempt(open(forgetPullRequestEffect(pullRequestTarget(draft))), ServerError);
    draft.SeenHead = head;
    draft.Approved = false;
    yield* readAgain(draft);
  },
  { whileRunning: "ignore" },
);

export const allowMaintainerEdits = action(function* allowMaintainerEdits(
  draft: IPullRequestPanel,
  allow: boolean,
): OpenGenerator {
  const before = draft.MaintainerEdits;
  if (before?.Saving) return;
  const kept = before && { ...before };
  draft.MaintainerEdits = { Value: allow, Saving: true };
  const [failure] = yield* attempt(
    open(
      updatePullRequestEffect({
        ...pullRequestTarget(draft),
        Input: { maintainerCanModify: allow },
      }),
    ),
    ServerError,
  );
  if (failure) {
    draft.MaintainerEdits = kept;
    yield* toast({
      Kind: "error",
      Title: "Could not save maintainer access",
      Description: readableFailure(failure.message, "Try again."),
    });
    return;
  }
  draft.MaintainerEdits = { Value: allow, Saving: false };
  yield* readAgain(draft);
});

export const pickMergeMethod = action(function* pickMergeMethod(
  draft: IPullRequestPanel,
  method: PullRequestMergeMethod,
): ActionGenerator {
  draft.MergeMethod = method;
});
