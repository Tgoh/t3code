import type { PullRequestSummary } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

/** A pull request, and the project whose checkout and account the server reads it with. */
export interface IPullRequestReference {
  ProjectId: string;
  Host: string;
  Repository: string;
  Number: number;
}

interface IPullRequestSummaryEffect extends Effect {
  $Type: "pullRequestSummary";
  EnvironmentId: string;
  Reference: IPullRequestReference;
}

export const pullRequestSummaryEffect = defineEffect<IPullRequestSummaryEffect, PullRequestSummary>(
  "pullRequestSummary",
);
