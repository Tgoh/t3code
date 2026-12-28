// Follows usePullRequestActions.ts, PullRequestSpeedActions.tsx and pullRequestSavedViews.ts in
// apps/web/src/components/pullRequest, and SavedViewsMenu.tsx beside it.
// `actOnPull` and `closeListed` change pull requests on their host.
import { allowedPullRequestMergeMethods } from "@t3tools/client-runtime/pull-request-actions";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import type {
  PullRequestAction,
  PullRequestMergeMethod,
  PullRequestSummary,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  generateGuid,
  getData,
  open,
  type OpenGenerator,
  parallel,
  select,
} from "treflex";

import { clockNowEffect } from "./Infrastructure/preferences";
import { storePullRequestViewsEffect } from "./Infrastructure/pullRequestList";
import {
  actOnPullRequestEffect,
  pullRequestDetailEffect,
  pullRequestStackEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { pullRequestKey } from "./PullRequest";
import { changeRequestTerms } from "./pullRequestLook";
import {
  actionFailure,
  actionsOf,
  mergeMethodOf,
  projectMergeMethod,
  readableFailure,
  withReply,
} from "./pullRequestRules";
import { type IPullsPage, listedRow } from "./PullRequestsPage";
import { pullsLogic } from "./pullsLoader";
import { pullRequestsOf } from "./RightPanel";
import { pullRequestListPreferences } from "./stockFiles";
import type { PullRequestQuickAction } from "./stockPullRequests";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const referenceOf = (entry: EnvironmentPullRequestEntry) => ({
  ProjectId: entry.projectId,
  Host: entry.host,
  Repository: entry.repository,
  Number: entry.number,
});

type IActInput = Parameters<typeof actOnPullRequestEffect>[0]["Input"];
type IOutcome = { Failure: string } | { Reply: PullRequestSummary | undefined };

/** What a merge from the list sends, or why it can't be sent. */
function* mergeInput(
  draft: IPullsPage,
  entry: EnvironmentPullRequestEntry,
  lastUsed: PullRequestMergeMethod | null,
): OpenGenerator<IActInput | string> {
  const target = { EnvironmentId: draft.EnvironmentId, Reference: referenceOf(entry) };
  const detail = yield* open(pullRequestDetailEffect(target));
  if (detail === null || !actionsOf(detail, true)("merge"))
    return "This pull request cannot be merged.";
  if (detail.capabilities.stackActions && (yield* open(pullRequestStackEffect(target))) !== null)
    return "Open this pull request to merge its stack.";
  const allowed = allowedPullRequestMergeMethods(detail);
  if (allowed.length === 0) return "No merge method is available for this repository.";
  const config = (yield* getData(draft, "Replica"))?.Config ?? null;
  return {
    action: "merge",
    mergeMethod: mergeMethodOf(allowed, projectMergeMethod(config, entry.projectId), lastUsed),
    ...(detail.headSha === undefined ? {} : { expectedHeadSha: detail.headSha }),
  };
}

function* send(
  EnvironmentId: string,
  entry: EnvironmentPullRequestEntry,
  Input: IActInput,
): ActionGenerator<IOutcome> {
  const [failure, reply] = yield* attempt(
    actOnPullRequestEffect({ EnvironmentId, Reference: referenceOf(entry), Input }),
    ServerError,
  );
  return failure ? { Failure: failure.message } : { Reply: reply ?? undefined };
}

/** Shows what an action did, in the row and in the tab open on it. */
function* showOutcome(
  draft: IPullsPage,
  key: string,
  entry: EnvironmentPullRequestEntry,
  acting: PullRequestQuickAction,
  outcome: IOutcome,
): ActionGenerator {
  delete draft.Acting[key];
  if ("Failure" in outcome) return;
  const { Reply } = outcome;
  // Some hosts accept a merge before it's done, so without a reply the next read says so.
  if (Reply !== undefined || acting !== "merge") yield* override(draft, key, entry, acting, Reply);
  const about = pullRequestKey(referenceOf(entry));
  const tab = pullRequestsOf(draft.Panel).find((held) => pullRequestKey(held.Reference) === about);
  if (Reply !== undefined && tab !== undefined && tab.Detail !== null)
    tab.Detail = withReply(tab.Detail, Reply);
}

function* override(
  draft: IPullsPage,
  key: string,
  entry: EnvironmentPullRequestEntry,
  acting: PullRequestAction,
  reply: PullRequestSummary | undefined,
): ActionGenerator {
  const now = new Date(yield* clockNowEffect());
  const held = pullsLogic().overrideAfter(entry, acting, now, reply);
  if (held !== null) draft.Overrides[key] = plain(held);
}

const DONE: Record<PullRequestQuickAction, (term: string) => string> = {
  merge: () => "Merge requested",
  ready: () => "Marked ready for review",
  close: (term) => `${term.charAt(0).toUpperCase()}${term.slice(1)} closed`,
  reopen: (term) => `${term.charAt(0).toUpperCase()}${term.slice(1)} reopened`,
};

function* entryOf(
  draft: IPullsPage,
  key: string,
): ActionGenerator<EnvironmentPullRequestEntry | null> {
  const entry = yield* select((page: IPullsPage) => listedRow(page, key), draft);
  return entry === null || draft.Acting[key] !== undefined ? null : plain(entry);
}

/** Closes, merges, reopens or marks ready the pull request in a row, without asking first. */
export const actOnPull = action(function* actOnPull(
  draft: IPullsPage,
  key: string,
  acting: PullRequestQuickAction,
  lastUsed: PullRequestMergeMethod | null = null,
): OpenGenerator {
  const entry = yield* entryOf(draft, key);
  if (entry === null) return;
  draft.Acting[key] = acting;
  const [failure, input] =
    acting === "merge"
      ? yield* attempt(mergeInput(draft, entry, lastUsed), ServerError)
      : ([null, { action: acting }] as const);
  const refusal = failure ? failure.message : typeof input === "string" ? input : null;
  const outcome: IOutcome =
    refusal === null
      ? yield* open(send(draft.EnvironmentId, entry, input as IActInput))
      : { Failure: refusal };
  yield* showOutcome(draft, key, entry, acting, outcome);
  const term = changeRequestTerms(entry.url).singular;
  if ("Failure" in outcome) {
    const { Title, Hint } = actionFailure({ Action: acting }, term);
    yield* toast({
      Kind: "error",
      Title,
      Description: readableFailure(outcome.Failure, Hint),
    });
    return;
  }
  yield* toast({ Kind: "success", Title: DONE[acting](term) });
});

const counted = (count: number) => `${count} pull request${count === 1 ? "" : "s"}`;

/** Closes every pull request a sweep took, and says how many went at the end. */
export const closeListed = action(function* closeListed(
  draft: IPullsPage,
  keys: string[],
): OpenGenerator {
  const batch: [string, EnvironmentPullRequestEntry][] = [];
  for (const key of keys) {
    const entry = yield* entryOf(draft, key);
    if (entry === null || entry.state !== "open") continue;
    draft.Acting[key] = "close";
    batch.push([key, entry]);
  }
  if (batch.length === 0) return;
  const environmentId = draft.EnvironmentId;
  const outcomes = yield* open(
    parallel(...batch.map(([, entry]) => send(environmentId, entry, { action: "close" }))),
  );
  for (const [index, [key, entry]] of batch.entries())
    yield* showOutcome(draft, key, entry, "close", outcomes[index]!);
  const failures = outcomes.flatMap((outcome, index) => {
    if (!("Failure" in outcome)) return [];
    const entry = batch[index]![1];
    const { Hint } = actionFailure({ Action: "close" }, changeRequestTerms(entry.url).singular);
    return [`#${entry.number}: ${readableFailure(outcome.Failure, Hint)}`];
  });
  const closed = batch.length - failures.length;
  yield* toast(
    failures.length === 0
      ? { Kind: "success", Title: `Closed ${counted(closed)}` }
      : {
          Kind: "error",
          Title: `Closed ${closed} of ${counted(batch.length)}`,
          Description: failures.slice(0, 3).join("\n"),
        },
  );
});

function* storeViews(draft: IPullsPage, views: IPullsPage["Views"]): ActionGenerator<boolean> {
  if (yield* storePullRequestViewsEffect({ Views: plain(views) })) {
    draft.Views = views;
    return true;
  }
  yield* toast({
    Kind: "error",
    Title: "Could not save PR views",
    Description:
      "Local storage is unavailable or full. Try again after freeing space or allowing storage.",
  });
  return false;
}

/** Saves the page's search, filters and order under a name, and hands back the view's id. */
export const saveView = action(function* saveView(
  draft: IPullsPage,
  name: string,
): ActionGenerator<string | null> {
  const Id = yield* generateGuid();
  const Preferences = pullRequestListPreferences(plain(draft.Preferences));
  const saved = yield* storeViews(draft, [
    ...plain(draft.Views),
    { Id, Name: name.trim(), Preferences },
  ]);
  return saved ? Id : null;
});

/** Renames a view, or with no name gives it the page's search, filters and order as they stand. */
export const changeView = action(function* changeView(
  draft: IPullsPage,
  id: string,
  name: string | null,
): ActionGenerator<boolean> {
  const change =
    name === null
      ? { Preferences: pullRequestListPreferences(plain(draft.Preferences)) }
      : { Name: name.trim() };
  return yield* storeViews(
    draft,
    plain(draft.Views).map((view) => (view.Id === id ? { ...view, ...change } : view)),
  );
});

export const deleteView = action(function* deleteView(
  draft: IPullsPage,
  id: string,
): ActionGenerator<boolean> {
  return yield* storeViews(
    draft,
    plain(draft.Views).filter((view) => view.Id !== id),
  );
});
