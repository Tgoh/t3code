import { request } from "@t3tools/client-runtime/rpc";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { type IPullRequestReference, pullRequestSummaryEffect } from "./pullRequests";

const refOf = (reference: IPullRequestReference) => ({
  projectId: ProjectId.make(reference.ProjectId),
  host: reference.Host,
  repository: reference.Repository,
  number: reference.Number,
});

export const pullRequestSummaryImpl = implementation(pullRequestSummaryEffect, (input) =>
  inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.pullRequestsSummary, refOf(input.Reference)),
  ),
);

export const pullRequestImplementations = [pullRequestSummaryImpl];
