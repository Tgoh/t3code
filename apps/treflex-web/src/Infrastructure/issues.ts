import type {
  IssueCommentsPage,
  IssueDetail,
  IssueLinkedThreadsResult,
  IssueSummary,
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
  }
}
