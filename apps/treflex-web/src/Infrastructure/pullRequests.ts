import type {
  PullRequestActionInput,
  PullRequestActivity,
  PullRequestArtifacts,
  PullRequestChangeBreakdown,
  PullRequestChecks,
  PullRequestCommentUpdateInput,
  PullRequestDetail,
  PullRequestDiffFileContentsInput,
  PullRequestDiffFileContentsResult,
  PullRequestDiffResult,
  PullRequestFilesViewedResult,
  PullRequestFilterOptions,
  PullRequestLabelCandidateList,
  PullRequestLabelChangeInput,
  PullRequestPreview,
  PullRequestReactionInput,
  PullRequestRef,
  PullRequestReferenceSigil,
  PullRequestReviewerCandidateList,
  PullRequestReviewerRequestInput,
  PullRequestReviewGuideResult,
  PullRequestSetFilesViewedInput,
  PullRequestStack,
  PullRequestSubmitReviewInput,
  PullRequestSummary,
  PullRequestThreadCommentsInput,
  PullRequestThreadCommentsResult,
  PullRequestThreadReplyInput,
  PullRequestThreadResolutionInput,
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

interface IPullRequestPreviewEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestPreview";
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

interface IPullRequestArtifactsEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestArtifacts";
  Page: number;
  /** The commit they're for. */
  Head?: string;
  /** Asks for one artifact's HTML as well. */
  Html?: { number: number; updatedAt: string };
}

interface IPullRequestBreakdownEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestBreakdown";
}

interface IReviewGuideEffect extends Effect, IPullRequestRead {
  $Type: "reviewGuide";
}

interface IWriteReviewGuideEffect extends Effect, IPullRequestRead {
  $Type: "writeReviewGuide";
}

type IAbout<T extends PullRequestRef> = Omit<T, keyof PullRequestRef>;

interface IPullRequestDiffEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestDiff";
  /** One commit's changes, in place of them all. */
  Commit?: string;
  /** The page to read, as the one before it named it. */
  Cursor?: string;
  /** Reads just this file, which the pages leave out as too large. */
  Path?: string;
}

interface IPullRequestFileContentsEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestFileContents";
  Input: IAbout<PullRequestDiffFileContentsInput>;
}

interface IPullRequestFilesViewedEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestFilesViewed";
}

interface IPullRequestThreadCommentsEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestThreadComments";
  Input: IAbout<PullRequestThreadCommentsInput>;
}

interface ITickPullRequestFilesEffect extends Effect, IPullRequestRead {
  $Type: "tickPullRequestFiles";
  Input: IAbout<PullRequestSetFilesViewedInput>;
}

interface ITickPullRequestFilesLeavingEffect extends Effect, IPullRequestRead {
  $Type: "tickPullRequestFilesLeaving";
  Input: IAbout<PullRequestSetFilesViewedInput>;
}

interface IReplyOnPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "replyOnPullRequest";
  Input: IAbout<PullRequestThreadReplyInput>;
}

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

interface ICommentOnPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "commentOnPullRequest";
  Body: string;
}

interface IEditPullRequestCommentEffect extends Effect, IPullRequestRead {
  $Type: "editPullRequestComment";
  Input: IAbout<PullRequestCommentUpdateInput>;
}

interface IResolvePullRequestThreadEffect extends Effect, IPullRequestRead {
  $Type: "resolvePullRequestThread";
  Input: IAbout<PullRequestThreadResolutionInput>;
}

interface IReactOnPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "reactOnPullRequest";
  Input: IAbout<PullRequestReactionInput>;
}

interface IRequestPullRequestReviewersEffect extends Effect, IPullRequestRead {
  $Type: "requestPullRequestReviewers";
  Input: IAbout<PullRequestReviewerRequestInput>;
}

interface ILabelPullRequestEffect extends Effect, IPullRequestRead {
  $Type: "labelPullRequest";
  Input: IAbout<PullRequestLabelChangeInput>;
}

interface IPullRequestReviewersEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestReviewers";
  /** Null for the host's own first page. */
  Query: string | null;
}

interface IPullRequestLabelsEffect extends Effect, IPullRequestRead {
  $Type: "pullRequestLabels";
}

interface IPullRequestMentionsEffect extends Effect {
  $Type: "pullRequestMentions";
  EnvironmentId: string;
  ProjectId: string;
  Sigil: "@" | PullRequestReferenceSigil;
  /** Null for the host's own first few. */
  Query: string | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    /**
     * Says when to read a pull request again: `all` when the server says it changed or the person
     * comes back to the window, `checks` once a while as they use the app.
     */
    pullRequestChanges: {
      /** A null `Reference` is for every pull request. */
      params: { EnvironmentId: string; Reference: IPullRequestReference | null };
      message: { Read: "all" | "checks" };
    };
  }
}

export const pullRequestSummaryEffect = defineEffect<IPullRequestSummaryEffect, PullRequestSummary>(
  "pullRequestSummary",
);

export const pullRequestPreviewEffect = defineEffect<IPullRequestPreviewEffect, PullRequestPreview>(
  "pullRequestPreview",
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

/** A page of the reports and pages its checks left on the host. */
export const pullRequestArtifactsEffect = defineEffect<
  IPullRequestArtifactsEffect,
  PullRequestArtifacts
>("pullRequestArtifacts");

/** A page of its changes, or one file of them. */
export const pullRequestDiffEffect = defineEffect<IPullRequestDiffEffect, PullRequestDiffResult>(
  "pullRequestDiff",
);

/** Both sides of a changed file, for the lines its patch leaves out. */
export const pullRequestFileContentsEffect = defineEffect<
  IPullRequestFileContentsEffect,
  PullRequestDiffFileContentsResult
>("pullRequestFileContents");

/** Which of its files the viewer has ticked as viewed. */
export const pullRequestFilesViewedEffect = defineEffect<
  IPullRequestFilesViewedEffect,
  PullRequestFilesViewedResult
>("pullRequestFilesViewed");

/** The comments of a review thread past those its activity holds. */
export const pullRequestThreadCommentsEffect = defineEffect<
  IPullRequestThreadCommentsEffect,
  PullRequestThreadCommentsResult
>("pullRequestThreadComments");

/** How its changes split into code, tests and the rest, or null when the host can't say. */
export const pullRequestBreakdownEffect = defineEffect<
  IPullRequestBreakdownEffect,
  PullRequestChangeBreakdown | null
>("pullRequestBreakdown");

/** The guide an agent wrote to its changes, if one has, and the run writing another. */
export const reviewGuideEffect = defineEffect<IReviewGuideEffect, PullRequestReviewGuideResult>(
  "reviewGuide",
);

/** Starts an agent writing a guide, which the person's provider account pays for. */
export const writeReviewGuideEffect = defineEffect<
  IWriteReviewGuideEffect,
  PullRequestReviewGuideResult
>("writeReviewGuide");

/** Drops what the server remembers of a pull request, so the next reads ask its host. */
export const forgetPullRequestEffect = defineEffect<IForgetPullRequestEffect, void>(
  "forgetPullRequest",
);

/** The people `@` can name in a project's repository, or what `#` and `!` can link there. */
export const pullRequestMentionsEffect = defineEffect<
  IPullRequestMentionsEffect,
  PullRequestFilterOptions
>("pullRequestMentions");

/** Who can be asked to review it. */
export const pullRequestReviewersEffect = defineEffect<
  IPullRequestReviewersEffect,
  PullRequestReviewerCandidateList
>("pullRequestReviewers");

/** The labels it can carry. */
export const pullRequestLabelsEffect = defineEffect<
  IPullRequestLabelsEffect,
  PullRequestLabelCandidateList
>("pullRequestLabels");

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

export const commentOnPullRequestEffect = defineEffect<ICommentOnPullRequestEffect, void>(
  "commentOnPullRequest",
);

export const editPullRequestCommentEffect = defineEffect<IEditPullRequestCommentEffect, void>(
  "editPullRequestComment",
);

export const resolvePullRequestThreadEffect = defineEffect<IResolvePullRequestThreadEffect, void>(
  "resolvePullRequestThread",
);

export const requestPullRequestReviewersEffect = defineEffect<
  IRequestPullRequestReviewersEffect,
  void
>("requestPullRequestReviewers");

export const labelPullRequestEffect = defineEffect<ILabelPullRequestEffect, void>(
  "labelPullRequest",
);

export const tickPullRequestFilesEffect = defineEffect<ITickPullRequestFilesEffect, void>(
  "tickPullRequestFiles",
);

/** Sends them without waiting for the answer, as what shows them can be gone by then. */
export const tickPullRequestFilesLeavingEffect = defineEffect<
  ITickPullRequestFilesLeavingEffect,
  void
>("tickPullRequestFilesLeaving", { settles: "sync" });

export const replyOnPullRequestEffect = defineEffect<IReplyOnPullRequestEffect, void>(
  "replyOnPullRequest",
);

export const reactOnPullRequestEffect = defineEffect<IReactOnPullRequestEffect, void>(
  "reactOnPullRequest",
);
