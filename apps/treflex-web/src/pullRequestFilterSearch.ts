// Follows useHostedFilterOptions in apps/web/src/components/pullRequest/PullRequestListFilters.tsx.
import type {
  PullRequestActor,
  PullRequestFilterOptions,
  PullRequestFilterOptionsInput,
  PullRequestLabel,
} from "@t3tools/contracts";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { pullRequestFilterOptionsEffect } from "./Infrastructure/pullRequestList";
import { ServerError } from "./Infrastructure/serverError";
import { rememberPullRequestAuthors, rememberPullRequestLabels } from "./stockPullRequests";

/** The people or labels a host has for one of the Filters menu's searches. */
export interface IFilterSearch extends Entity<IFilterSearch> {
  EnvironmentId: string;
  Kind: PullRequestFilterOptionsInput["kind"];
  Query: string;
  /** The answer for `Query` as it now stands, or null until there is one. */
  Found: PullRequestFilterOptions | null;
  Error: string | null;
  /** Everything found while the menu has been open, which can hold a chosen one's picture or color. */
  Authors: PullRequestActor[];
  Labels: PullRequestLabel[];
}

export const getDefaultFilterSearch = (
  environmentId: string,
  kind: IFilterSearch["Kind"],
): Omit<IFilterSearch, "$Id"> => ({
  EnvironmentId: environmentId,
  Kind: kind,
  Query: "",
  Found: null,
  Error: null,
  Authors: [],
  Labels: [],
});

export const FilterSearch = createProvider<IFilterSearch>("PullRequestFilterSearch", {
  component: true,
});

const TYPING_MS = 250;
const QUERY_MAX = 100;

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const asked = (query: string) => query.trim().slice(0, QUERY_MAX);

/** Asks the hosts of `place` for what's typed, once the typing stops when `typing`. */
export const searchFilterOptions = action(
  function* searchFilterOptions(
    draft: IFilterSearch,
    query: string,
    place: { projectId?: string; host?: string },
    typing: boolean,
  ): OpenGenerator {
    const same = typing && draft.Found !== null && asked(query) === asked(draft.Query);
    draft.Query = query;
    if (same) return;
    draft.Found = null;
    draft.Error = null;
    if (typing) yield* open(delay(TYPING_MS));
    const Input = {
      kind: draft.Kind,
      ...place,
      ...(asked(query) === "" ? {} : { query: asked(query) }),
    } as PullRequestFilterOptionsInput;
    const [failure, found] = yield* attempt(
      open(pullRequestFilterOptionsEffect({ EnvironmentId: draft.EnvironmentId, Input })),
      ServerError,
    );
    draft.Error = failure?.message ?? null;
    if (failure) return;
    draft.Found = plain(found);
    draft.Authors = plain([...rememberPullRequestAuthors(draft.Authors, found.authors)]);
    draft.Labels = plain([...rememberPullRequestLabels(draft.Labels, found.labels)]);
  },
  { whileRunning: "restart" },
);
