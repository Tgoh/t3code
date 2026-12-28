// What the Pull requests page's rows show on a hover or a press, read only then: the checks, the
// stack and how the changes split. Follows PullRequestChecksPopover.tsx, PullRequestStackPopover.tsx
// and PullRequestChangeBreakdownStat.tsx in apps/web/src/components/pullRequest.
import type {
  PullRequestChangeBreakdown,
  PullRequestDetail,
  PullRequestStack,
} from "@t3tools/contracts";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import {
  type IPullRequestReference,
  pullRequestBreakdownEffect,
  pullRequestDetailEffect,
  pullRequestStackEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";

export interface IPeek<T> {
  /** The last answer, kept through a later read. Null is an answer too. */
  Found: T | null;
  Reading: boolean;
  Error: string | null;
}

export interface IPullRequestPeeks extends Entity<IPullRequestPeeks> {
  EnvironmentId: string;
  /** Each by the row's key. */
  Checks: Record<string, IPeek<PullRequestDetail>>;
  Stacks: Record<string, IPeek<PullRequestStack>>;
  Breakdowns: Record<string, IPeek<NonNullable<PullRequestChangeBreakdown>>>;
}

export const getDefaultPullRequestPeeks = (
  environmentId: string,
): Omit<IPullRequestPeeks, "$Id"> => ({
  EnvironmentId: environmentId,
  Checks: {},
  Stacks: {},
  Breakdowns: {},
});

export const PullRequestPeeks = createProvider<IPullRequestPeeks>("PullRequestPeeks", {
  component: true,
});

export type IPeekKind = "Checks" | "Stacks" | "Breakdowns";

type ITarget = Parameters<typeof pullRequestDetailEffect>[0];

function* read(kind: IPeekKind, target: ITarget): OpenGenerator<unknown> {
  switch (kind) {
    case "Checks":
      return yield* open(pullRequestDetailEffect(target));
    case "Stacks":
      return yield* open(pullRequestStackEffect(target));
    case "Breakdowns":
      return yield* open(pullRequestBreakdownEffect(target));
  }
}

export const peekPull = action(function* peekPull(
  draft: IPullRequestPeeks,
  kind: IPeekKind,
  key: string,
  reference: IPullRequestReference,
): OpenGenerator {
  const peeks = (): Record<string, IPeek<unknown>> => draft[kind];
  const held = peeks()[key];
  if (held?.Reading === true) return;
  peeks()[key] = { Found: held?.Found ?? null, Reading: true, Error: null };
  const [failure, found] = yield* attempt(
    read(kind, { EnvironmentId: draft.EnvironmentId, Reference: reference }),
    ServerError,
  );
  const peek = peeks()[key]!;
  peek.Reading = false;
  if (failure) peek.Error = failure.message;
  else peek.Found = found;
});
