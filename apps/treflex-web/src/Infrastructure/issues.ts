import type {
  IssueCandidates,
  IssueCommentInput,
  IssueCommentsPage,
  IssueDetail,
  IssueLinkedThreadsResult,
  IssueReactionInput,
  IssueRef,
  IssueState,
  IssueSummary,
  IssueUpdateInput,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

/** An issue, and the project whose account the server reads it with. */
export interface IIssueReference {
  ProjectId: string;
  Tracker: string;
  Host: string;
  Scope: string;
  Key: string;
}

/** What a row says of an issue. */
export type IIssueLook = Pick<
  IssueSummary,
  "title" | "state" | "author" | "assignees" | "commentCount" | "updatedAt"
>;

interface IIssueRead {
  EnvironmentId: string;
  Reference: IIssueReference;
}

interface IIssueDetailEffect extends Effect, IIssueRead {
  $Type: "issueDetail";
  /** Asks the tracker, past what the server read a moment ago. */
  Refresh: boolean;
}

interface IIssueCommentsEffect extends Effect, IIssueRead {
  $Type: "issueComments";
  Cursor: string;
}

export const issueDetailEffect = defineEffect<IIssueDetailEffect, IssueDetail>("issueDetail");

/** One page of comments older than those already read. */
export const issueCommentsEffect = defineEffect<IIssueCommentsEffect, IssueCommentsPage>(
  "issueComments",
);

interface IIssueLinkedThreadsEffect extends Effect {
  $Type: "issueLinkedThreads";
  EnvironmentId: string;
  Reference: IIssueReference;
}

/** The threads an issue is linked to, most recently active first. */
export const issueLinkedThreadsEffect = defineEffect<
  IIssueLinkedThreadsEffect,
  IssueLinkedThreadsResult["threads"]
>("issueLinkedThreads");

interface IIssueCandidatesEffect extends Effect, IIssueRead {
  $Type: "issueCandidates";
  /** Part of a person's name, or null for the first page of everybody. */
  Query: string | null;
}

/** The labels and people the issue's tracker offers. */
export const issueCandidatesEffect = defineEffect<IIssueCandidatesEffect, IssueCandidates>(
  "issueCandidates",
);

type IAbout<T extends IssueRef> = Omit<T, keyof IssueRef>;

interface ICommentOnIssueEffect extends Effect, IIssueRead {
  $Type: "commentOnIssue";
  Input: IAbout<IssueCommentInput>;
}

interface IUpdateIssueEffect extends Effect, IIssueRead {
  $Type: "updateIssue";
  Input: IAbout<IssueUpdateInput>;
}

interface IMoveIssueEffect extends Effect, IIssueRead {
  $Type: "moveIssue";
  /** The name of one of the issue's states. */
  State: string;
}

interface IReactOnIssueEffect extends Effect, IIssueRead {
  $Type: "reactOnIssue";
  Input: IAbout<IssueReactionInput>;
}

export const commentOnIssueEffect = defineEffect<ICommentOnIssueEffect, void>("commentOnIssue");
export const updateIssueEffect = defineEffect<IUpdateIssueEffect, void>("updateIssue");
export const moveIssueEffect = defineEffect<IMoveIssueEffect, void>("moveIssue");
export const reactOnIssueEffect = defineEffect<IReactOnIssueEffect, void>("reactOnIssue");

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** An issue as its tracker last gave it to anything on this page. */
    issueLook: {
      params: {
        EnvironmentId: string;
        Reference: IIssueReference;
        /** The server can read a GitLab issue without its conversation. */
        Summaries: boolean;
      };
      value: IIssueLook;
    };
    /** The one state a list of issues is summed up by: an open one's, else that of the closed. */
    issuesState: {
      params: {
        EnvironmentId: string;
        References: IIssueReference[];
        Summaries: boolean;
      };
      value: IssueState | null;
    };
  }
}
