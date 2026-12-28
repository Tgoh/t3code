import type { IssueSummary } from "@t3tools/contracts";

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
