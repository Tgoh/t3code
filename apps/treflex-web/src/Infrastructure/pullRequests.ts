import type {
  PullRequestActionInput,
  PullRequestActivity,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestRef,
  PullRequestStack,
  PullRequestSubmitReviewInput,
  PullRequestSummary,
  PullRequestUpdateInput,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

/** A pull request, and the project whose checkout and account the server reads it with. */
export interface IPullRequestReference {
  ProjectId: string;
  Host: string;
  Repository: string;
  Number: number;
}

interface IPullRequestRead {
  EnvironmentId: string;
  Reference: IPullRequestReference;
}

interface IPullRequestSummaryEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestSummary";
}

interface IPullRequestDetailEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestDetail";
}

interface IPullRequestChecksEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestChecks";
}

interface IPullRequestActivityEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestActivity";
}

interface IForgetPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "forgetPullRequest";
}

interface IPullRequestStackEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestStack";
}

type IAbout<T extends PullRequestRef> = Omit<T, keyof PullRequestRef>;

interface IActOnPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "actOnPullRequest";
  Input: Omit<IAbout<PullRequestActionInput>, "replyWithSummary">;
}

interface IUpdatePullRequestEffect extends Effect, IPullRequestRead {
  $Type: "updatePullRequest";
  Input: IAbout<PullRequestUpdateInput>;
}

interface IReviewPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "reviewPullRequest";
  Input: IAbout<PullRequestSubmitReviewInput>;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    /**
     * Says when to read a pull request again: `all` when the server says it changed or the person
     * comes back to the window, `checks` once a while as they use the app.
     */
    pullRequestChanges: {
      params: IPullRequestRead;
      message: { Read: "all" | "checks" };
    };
  }
}

export const pullRequestSummaryEffect = defineEffect<IPullRequestSummaryEffect, PullRequestSummary>(
  "pullRequestSummary",
);

/** Null when the host has no such pull request, or hides it from this account. */
export const pullRequestDetailEffect = defineEffect<
  IPullRequestDetailEffect,
  PullRequestDetail | null
>("pullRequestDetail");

/** Null when the host reports checks only with the rest of the pull request. */
export const pullRequestChecksEffect = defineEffect<
  IPullRequestChecksEffect,
  PullRequestChecks | null
>("pullRequestChecks");

export const pullRequestActivityEffect = defineEffect<
  IPullRequestActivityEffect,
  PullRequestActivity
>("pullRequestActivity");

/** Null when the pull request isn't in a stack the host keeps. */
export const pullRequestStackEffect = defineEffect<
  IPullRequestStackEffect,
  PullRequestStack | null
>("pullRequestStack");

/** Drops what the server remembers of a pull request, so the next reads ask its host. */
export const forgetPullRequestEffect = defineEffect<IForgetPullRequestEffect, void>(
  "forgetPullRequest",
);

// Every effect below changes the pull request on its host, as the account the server is signed in
// with.

/** Undefined when the host changed it without saying what it is now. */
export const actOnPullRequestEffect = defineEffect<
  IActOnPullRequestEffect,
  PullRequestSummary | undefined
>("actOnPullRequest");

export const updatePullRequestEffect = defineEffect<IUpdatePullRequestEffect, void>(
  "updatePullRequest",
);

export const reviewPullRequestEffect = defineEffect<IReviewPullRequestEffect, void>(
  "reviewPullRequest",
);
