// Follows PullRequestStackMenu.tsx in apps/web/src/components/pullRequest. Everything here changes
// several pull requests on their host at once.
import { pullRequestStackMergeScope } from "@t3tools/client-runtime/pull-request-stack";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestMergeMethod, PullRequestStack } from "@t3tools/contracts";
import { action, attempt, handOff, open, type OpenGenerator } from "treflex";

import { actOnPullRequestEffect } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import {
  type IPullRequestPanel,
  type IStackAction,
  pullRequestTarget,
  refreshPullRequest,
} from "./PullRequest";
import { headPin } from "./PullRequestActions";
import { readableFailure } from "./pullRequestRules";

type ILayer = PullRequestStack["layers"][number];

/** What an action on the stack covers, bottom first, and whether the host could take it. */
export interface IStackScope {
  /** The pull request the host is asked about. */
  Number: number;
  Layers: readonly ILayer[];
  Heads: { number: number; headSha: string }[];
  Ready: boolean;
}

/** The layers merged with this one: it and those below it. */
export function mergeScope(stack: PullRequestStack, number: number): IStackScope {
  const { layers, heads, blocker } = pullRequestStackMergeScope(stack, number);
  return { Number: number, Layers: layers, Heads: heads, Ready: blocker === null };
}

/** The layers rebased: all that aren't merged. */
export function rebaseScope(stack: PullRequestStack): IStackScope {
  const layers = stack.layers.filter((layer) => layer.state !== "merged");
  const heads = layers.flatMap(({ number, headSha }) => (headSha ? [{ number, headSha }] : []));
  const top = stack.layers.at(-1);
  return {
    Number: top?.number ?? 0,
    Layers: layers,
    Heads: heads,
    Ready:
      top?.headSha !== undefined &&
      layers.length > 0 &&
      heads.length === layers.length &&
      layers.every((layer) => layer.state === "open"),
  };
}

const FAILED: Record<IStackAction, { Title: string; Hint: string }> = {
  merge: {
    Title: "Could not merge the stack",
    Hint: "The host refused the merge. Check that you have write access, that the checks it requires have passed, and that the branch is not conflicting.",
  },
  "enable-auto-merge": {
    Title: "Could not enable stack auto-merge",
    Hint: "The host refused the merge. Check that you have write access, that the checks it requires have passed, and that the branch is not conflicting.",
  },
  "disable-auto-merge": {
    Title: "Could not cancel stack auto-merge",
    Hint: "The host refused to cancel auto-merge. Refresh and try again.",
  },
  "update-branch": {
    Title: "Could not rebase the stack",
    Hint: "The host refused the rebase. A rebase stops at the first commit that does not apply cleanly.",
  },
};

function done(acting: IStackAction, host: string, number: number) {
  switch (acting) {
    case "merge":
      return {
        Title: "Stack merge request completed",
        Description: `${host} merged the stack or added it to its merge queue.`,
      };
    case "enable-auto-merge":
      return {
        Title: "Stack auto-merge enabled",
        Description: `${host} merges the stack through #${number} once its requirements are met.`,
      };
    case "update-branch":
      return { Title: "Stack rebased" };
    case "disable-auto-merge":
      return null;
  }
}

/** Merges, rebases or arms the stack, as far as this pull request for a merge. */
export const actOnStack = action(function* actOnStack(
  draft: IPullRequestPanel,
  acting: IStackAction,
  method: PullRequestMergeMethod,
): OpenGenerator {
  const { Stack, Detail } = draft;
  if (draft.StackActing !== null || Stack === null || Detail === null) return;
  const target = pullRequestTarget(draft);
  const own = draft.Reference.Number;
  const cancels = acting === "disable-auto-merge";
  const rebases = acting === "update-branch";
  const scope = rebases ? rebaseScope(Stack) : mergeScope(Stack, own);
  if (!cancels && (!scope.Ready || draft.StackRead !== "read")) return;
  const host = sourceControlClients.get(Detail.provider).label;
  const merges = cancels || rebases ? {} : { ...headPin(draft), mergeMethod: method };
  draft.StackActing = acting;
  const [failure] = yield* attempt(
    open(
      actOnPullRequestEffect({
        ...target,
        Reference: { ...target.Reference, Number: cancels ? own : scope.Number },
        Input: {
          action: acting,
          stackNumber: Stack.number,
          ...(cancels ? {} : { expectedStackHeads: scope.Heads }),
          ...merges,
          ...(rebases ? { updateMethod: "rebase" } : {}),
        },
      }),
    ),
    ServerError,
  );
  draft.StackActing = null;
  yield* handOff(refreshPullRequest(draft));
  if (failure) {
    const { Title, Hint } = FAILED[acting];
    yield* toast({
      Kind: "error",
      Title,
      Description: readableFailure(failure.message, Hint),
    });
    return;
  }
  const said = done(acting, host, own);
  if (said !== null) yield* toast({ Kind: "success", ...said });
});
