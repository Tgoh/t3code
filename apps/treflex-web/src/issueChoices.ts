// Follows useIssueFilterCandidates in apps/web/src/state/issues.ts.
import { ISSUE_CANDIDATES_QUERY_MAX_LENGTH } from "@t3tools/contracts";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import {
  type IIssueChoices,
  issueChoicesEffect,
  type IIssueScope,
} from "./Infrastructure/issueList";
import { ServerError } from "./Infrastructure/serverError";

/** The labels and people the Filters menu offers. */
export interface IFilterChoices extends Entity<IFilterChoices> {
  EnvironmentId: string;
  Known: IIssueChoices | null;
  /** The people the trackers found for `Query`, where `Known` isn't everybody. */
  Search: { Query: string; Found: IIssueChoices | null };
}

export const getDefaultFilterChoices = (environmentId: string): Omit<IFilterChoices, "$Id"> => ({
  EnvironmentId: environmentId,
  Known: null,
  Search: { Query: "", Found: null },
});

export const FilterChoices = createProvider<IFilterChoices>("IssueFilterChoices", {
  component: true,
});

const NOTHING: IIssueChoices = {
  labels: [],
  assignees: [],
  truncated: false,
  Error: null,
  Searchable: [],
};

function* read(
  draft: IFilterChoices,
  Scopes: IIssueScope[],
  Query: string | null,
): OpenGenerator<IIssueChoices> {
  const { EnvironmentId } = draft;
  const [failure, found] = yield* attempt(
    open(issueChoicesEffect({ EnvironmentId, Scopes, Query })),
    ServerError,
  );
  return failure ? { ...NOTHING, Error: failure.message } : found;
}

export const readChoices = action(
  function* readChoices(draft: IFilterChoices, scopes: IIssueScope[]): OpenGenerator {
    draft.Known = yield* read(draft, scopes, null);
  },
  { whileRunning: "restart" },
);

const SEARCH_DEBOUNCE_MS = 250;

/** Asks the trackers that hold more people than were read for the ones that match what's typed. */
export const searchPeople = action(
  function* searchPeople(draft: IFilterChoices, typed: string): OpenGenerator {
    const query = typed.trim();
    if (query === draft.Search.Query) return;
    draft.Search = { Query: query, Found: null };
    const scopes = (draft.Known?.Searchable ?? []).map((scope) => ({ ...scope }));
    if (scopes.length === 0 || query === "" || query.length > ISSUE_CANDIDATES_QUERY_MAX_LENGTH) {
      draft.Search.Found = NOTHING;
      return;
    }
    yield* open(delay(SEARCH_DEBOUNCE_MS));
    draft.Search.Found = yield* read(draft, scopes, query);
  },
  { whileRunning: "restart" },
);
