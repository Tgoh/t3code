// What the label and assignee pickers of IssueDetailPanel.tsx in apps/web/src/components/issue list.
import { issueAssigneeSearchView } from "@t3tools/client-runtime/issue-selection";
import { ISSUE_CANDIDATES_QUERY_MAX_LENGTH, type IssueCandidates } from "@t3tools/contracts";
import { action, attempt, type Entity, handOff, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { type IIssueReference, issueCandidatesEffect } from "./Infrastructure/issues";
import { ServerError } from "./Infrastructure/serverError";
import type { IIssuePanel } from "./Issue";

export interface IIssueCandidates extends Entity<IIssueCandidates> {
  EnvironmentId: string;
  Reference: IIssueReference;
  /** What's typed, which narrows the list. */
  Query: string;
  Loaded: IssueCandidates | null;
  Error: string | null;
  /** The people the tracker found for `Query`, where what's loaded isn't everybody. */
  Search: { Query: string; Found: IssueCandidates | null; Error: string | null } | null;
}

export const getDefaultIssueCandidates = ({
  EnvironmentId,
  Reference,
}: Pick<IIssuePanel, "EnvironmentId" | "Reference">): Omit<IIssueCandidates, "$Id"> => ({
  EnvironmentId,
  Reference: { ...Reference },
  Query: "",
  Loaded: null,
  Error: null,
  Search: null,
});

export const IssueCandidatesProvider = createProvider<IIssueCandidates>("IssueCandidates", {
  component: true,
});

const read = (held: IIssueCandidates, Query: string | null) =>
  issueCandidatesEffect({
    EnvironmentId: held.EnvironmentId,
    Reference: { ...held.Reference },
    Query,
  });

const SEARCH_DEBOUNCE_MS = 250;

/** Narrows the list to what's typed, asking the tracker once typing pauses if it holds only some. */
export const searchIssueCandidates = action(
  function* searchIssueCandidates(draft: IIssueCandidates, query: string): OpenGenerator {
    draft.Query = query;
    const asked = query.trim();
    if (draft.Loaded?.assigneeSearch !== true || asked === "" || draft.Search?.Query === asked)
      return;
    yield* open(delay(SEARCH_DEBOUNCE_MS));
    draft.Search = { Query: asked, Found: null, Error: null };
    const [failure, found] = yield* attempt(
      open(read(draft, asked.slice(0, ISSUE_CANDIDATES_QUERY_MAX_LENGTH))),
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

export const loadIssueCandidates = action(
  function* loadIssueCandidates(draft: IIssueCandidates): OpenGenerator {
    const [failure, found] = yield* attempt(open(read(draft, null)), ServerError);
    draft.Error = failure?.message ?? null;
    if (failure) return;
    draft.Loaded = found;
    draft.Search = null;
    if (draft.Query.trim() !== "") yield* handOff(searchIssueCandidates(draft, draft.Query));
  },
  { whileRunning: "ignore" },
);

export const issueAssigneeView = ({ Loaded, Query, Search }: IIssueCandidates) =>
  issueAssigneeSearchView({
    loaded: Loaded?.assignees ?? [],
    searchable: Loaded?.assigneeSearch === true,
    query: Query,
    debouncedQuery: Search?.Query ?? "",
    search: {
      data: Search?.Found ?? null,
      isPending: Search !== null && Search.Found === null && Search.Error === null,
      error: Search?.Error ?? null,
    },
  });
