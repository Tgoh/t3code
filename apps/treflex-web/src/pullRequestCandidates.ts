// Follows PullRequestReviewerPicker.tsx and PullRequestLabelPicker.tsx in
// apps/web/src/components/pullRequest: what their lists hold, and what closing them sends the host.
import {
  hostReviewerQuery,
  reviewerCandidateView,
} from "@t3tools/client-runtime/pull-request-reviewers";
import { changeBatches } from "@t3tools/client-runtime/pull-request-selection";
import type {
  PullRequestLabelCandidate,
  PullRequestLabelCandidateList,
  PullRequestReviewerCandidate,
  PullRequestReviewerCandidateList,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  open,
  type OpenGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import {
  type IPullRequestReference,
  labelPullRequestEffect,
  pullRequestLabelsEffect,
  pullRequestReviewersEffect,
  requestPullRequestReviewersEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { type IPullRequestPanel, pullRequestTarget } from "./PullRequest";
import { readAgain } from "./PullRequestActions";
import { readableFailure, withLabels, withReviewers } from "./pullRequestRules";

interface ICandidates {
  EnvironmentId: string;
  Reference: IPullRequestReference;
  /** What's typed, which narrows the list. */
  Query: string;
  Error: string | null;
}

export interface IReviewerCandidates extends Entity<IReviewerCandidates>, ICandidates {
  Loaded: PullRequestReviewerCandidateList | null;
  /** What the host found for `Query`, once the first page doesn't hold everybody. */
  Search: {
    Query: string;
    Found: PullRequestReviewerCandidateList | null;
    Error: string | null;
  } | null;
  Searchable: boolean;
}

export interface ILabelCandidates extends Entity<ILabelCandidates>, ICandidates {
  Loaded: PullRequestLabelCandidateList | null;
}

const getDefaultCandidates = ({
  EnvironmentId,
  Reference,
}: Pick<IPullRequestPanel, "EnvironmentId" | "Reference">) => ({
  EnvironmentId,
  Reference: { ...Reference },
  Query: "",
  Error: null,
  Loaded: null,
});

export const getDefaultReviewerCandidates = (
  panel: IPullRequestPanel,
  searchable: boolean,
): Omit<IReviewerCandidates, "$Id"> => ({
  ...getDefaultCandidates(panel),
  Search: null,
  Searchable: searchable,
});

export const getDefaultLabelCandidates = (
  panel: IPullRequestPanel,
): Omit<ILabelCandidates, "$Id"> => getDefaultCandidates(panel);

export const ReviewerCandidates = createProvider<IReviewerCandidates>("ReviewerCandidates", {
  component: true,
});

export const LabelCandidates = createProvider<ILabelCandidates>("LabelCandidates", {
  component: true,
});

const SEARCH_DEBOUNCE_MS = 250;

const searchInput = (held: IReviewerCandidates) => ({
  loaded: held.Loaded,
  searchable: held.Searchable,
  query: held.Query,
  debouncedQuery: held.Search?.Query ?? "",
});

/** Narrows the list to what's typed, asking the host once typing pauses when it holds only some. */
export const searchReviewers = action(
  function* searchReviewers(draft: IReviewerCandidates, query: string): OpenGenerator {
    draft.Query = query;
    if (draft.Search?.Query === query.trim()) return;
    yield* open(delay(SEARCH_DEBOUNCE_MS));
    draft.Search = { Query: query.trim(), Found: null, Error: null };
    const asked = hostReviewerQuery(searchInput(draft));
    if (asked === null) return;
    const { EnvironmentId, Reference } = draft;
    const [failure, found] = yield* attempt(
      open(
        pullRequestReviewersEffect({ EnvironmentId, Reference: { ...Reference }, Query: asked }),
      ),
      ServerError,
    );
    draft.Search = {
      Query: asked,
      Found: failure ? null : found,
      Error: failure?.message ?? null,
    };
  },
  { whileRunning: "restart" },
);

export const loadReviewers = action(
  function* loadReviewers(draft: IReviewerCandidates): OpenGenerator {
    const { EnvironmentId, Reference } = draft;
    const [failure, found] = yield* attempt(
      open(pullRequestReviewersEffect({ EnvironmentId, Reference: { ...Reference }, Query: null })),
      ServerError,
    );
    draft.Error = failure?.message ?? null;
    if (failure) return;
    draft.Loaded = found;
    draft.Search = null;
    if (draft.Query.trim() !== "") yield* handOff(searchReviewers(draft, draft.Query));
  },
  { whileRunning: "ignore" },
);

export const reviewerView = (held: IReviewerCandidates) =>
  reviewerCandidateView({
    ...searchInput(held),
    search: {
      data: held.Search?.Found ?? null,
      isPending: held.Search !== null && held.Search.Found === null && held.Search.Error === null,
      error: held.Search?.Error ?? null,
    },
  });

export const searchLabels = action(function* searchLabels(
  draft: ILabelCandidates,
  query: string,
): ActionGenerator {
  draft.Query = query;
});

export const loadLabels = action(
  function* loadLabels(draft: ILabelCandidates): OpenGenerator {
    const { EnvironmentId, Reference } = draft;
    const [failure, found] = yield* attempt(
      open(pullRequestLabelsEffect({ EnvironmentId, Reference: { ...Reference } })),
      ServerError,
    );
    draft.Error = failure?.message ?? null;
    if (!failure) draft.Loaded = found;
  },
  { whileRunning: "ignore" },
);

/** Empties a list whose picks are being sent, so the next look shows what came of them. */
export const forgetReviewers = action(function* forgetReviewers(
  draft: IReviewerCandidates,
): ActionGenerator {
  draft.Loaded = null;
  draft.Search = null;
});

export const forgetLabels = action(function* forgetLabels(
  draft: ILabelCandidates,
): ActionGenerator {
  draft.Loaded = null;
});

interface IPicks<T> {
  add: ReadonlyArray<T>;
  remove: ReadonlyArray<T>;
}

const batchesOf = <T>(picks: ReadonlyArray<T>, On: boolean) =>
  changeBatches(picks).map((Items) => ({ Items, On }));

/** Asks people to review, and takes back earlier requests. */
export const changeReviewers = action(function* changeReviewers(
  draft: IPullRequestPanel,
  { add, remove }: IPicks<PullRequestReviewerCandidate>,
): OpenGenerator {
  // Removing first lets a host that keeps one reviewer take the new one.
  for (const { Items, On } of [...batchesOf(remove, false), ...batchesOf(add, true)]) {
    const [failure] = yield* attempt(
      open(
        requestPullRequestReviewersEffect({
          ...pullRequestTarget(draft),
          Input: { reviewers: Items.map(({ id, kind }) => ({ id, kind })), requested: On },
        }),
      ),
      ServerError,
    );
    if (failure) {
      const logins = Items.map((person) => person.login).join(", ");
      yield* toast({
        Kind: "error",
        Title: On
          ? `Could not ask ${logins} for a review`
          : `Could not take back the review request to ${logins}`,
        Description: readableFailure(
          failure.message,
          "The host refused it. Check that you have write access on this repository, and that they still have access to it.",
        ),
      });
      continue;
    }
    const { Detail, Activity } = draft;
    if (Detail !== null)
      draft.Detail = { ...Detail, reviewers: withReviewers(Detail.reviewers, Items, On) };
    if (Activity?.reviewers !== undefined) {
      const reviewed = new Set(
        Activity.comments
          .filter((comment) => comment.kind === "review" || comment.kind === "review-comment")
          .map((comment) => comment.author?.login.toLowerCase()),
      );
      draft.Activity = {
        ...Activity,
        reviewers: withReviewers(Activity.reviewers, Items, On, (login) => reviewed.has(login)),
      };
    }
  }
  yield* readAgain(draft);
});

export const changeLabels = action(function* changeLabels(
  draft: IPullRequestPanel,
  { add, remove }: IPicks<PullRequestLabelCandidate>,
): OpenGenerator {
  // Adding first keeps the Labels row from showing empty between the two.
  const batches = [...batchesOf(add, true), ...batchesOf(remove, false)];
  for (const { Items, On } of batches)
    for (const { name, color } of Items) draft.NewLabels[name] = { Color: color, Applied: On };
  for (const { Items, On } of batches) {
    const names = Items.map((label) => label.name);
    const [failure] = yield* attempt(
      open(
        labelPullRequestEffect({
          ...pullRequestTarget(draft),
          Input: { labels: names, applied: On },
        }),
      ),
      ServerError,
    );
    // A later pick of the same label may be on its way, and stays shown.
    for (const name of names)
      if (draft.NewLabels[name]?.Applied === On) delete draft.NewLabels[name];
    if (failure)
      yield* toast({
        Kind: "error",
        Title: `Could not ${On ? "put" : "take"} ${names.join(", ")} ${On ? "on" : "off"}`,
        Description: readableFailure(
          failure.message,
          "The host refused it. Check that you have triage access on this repository.",
        ),
      });
    else if (draft.Detail !== null) {
      const changed = Object.fromEntries(
        Items.map(({ name, color }) => [name, { Color: color, Applied: On }]),
      );
      draft.Detail = { ...draft.Detail, labels: withLabels(draft.Detail.labels, changed) };
    }
  }
  yield* readAgain(draft);
});
