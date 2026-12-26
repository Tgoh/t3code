import { visibleThreadSearch } from "@t3tools/client-runtime/state/thread-search";
import { THREAD_SEARCH_QUERY_MAX_LENGTH } from "@t3tools/contracts";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import { type ActionGenerator, type Entity, action } from "treflex";
import { useProvider, useEntity, createProvider, useDispatch } from "treflex-solid";
import { type Accessor, createMemo } from "solid-js";

import Environment from "./Environment";
import { searchThreadsEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { serverError } from "./Infrastructure/serverError";
import type { IThreadSearchMatch } from "./threadSearch";

const DEBOUNCE_MS = 120;

export interface IMessageSearch extends Entity<IMessageSearch> {
  Query: string;
  /** The project filter `Matches` were found within; empty for every project. */
  Scope: string[];
  Matches: IThreadSearchMatch[];
  /** The server failed the search for `Query`, so its empty `Matches` means nothing. */
  Failed: boolean;
}

const sameScope = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

/**
 * Each keystroke replaces the search waiting before it, so only a settled query is sent. Follows
 * useThreadSearch in apps/web/src/state/queries.ts: a project filter goes to the server, so the
 * capped results aren't spent on projects the sidebar hides.
 */
export const searchMessages = action(
  function* searchMessages(
    draft: IMessageSearch,
    environmentId: string,
    query: string,
    scope: readonly string[] = [],
  ): ActionGenerator {
    if (query === draft.Query && sameScope(scope, draft.Scope)) return;
    yield* delay(DEBOUNCE_MS);
    try {
      draft.Matches = (yield* searchThreadsEffect({
        EnvironmentId: environmentId,
        Query: query,
        ...(scope.length === 0 ? {} : { ProjectIds: [...scope] }),
      })).Matches;
      draft.Failed = false;
    } catch (error) {
      serverError(error);
      draft.Matches = [];
      draft.Failed = true;
    }
    draft.Query = query;
    draft.Scope = [...scope];
  },
  { whileRunning: "restart" },
);

// Follows normalizedQuery in useThreadSearch, apps/web/src/state/queries.ts: a pasted wall of text
// searches by its start rather than failing the request.
export const normalizeMessageQuery = (query: string) =>
  query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH).trim();

/** The server needs a word of three or more letters to match messages. */
export const searchesMessages = (query: string) =>
  messageSearchTokens(normalizeMessageQuery(query)).long.length > 0;

/**
 * Server message matches for `query`, debounced as stock's `useThreadSearch`. While a refined query
 * runs, the previous results stay, so rows don't blink out and back on every keystroke. The handler
 * that changes `query` calls `search` with it.
 */
export function useMessageSearch(
  query: Accessor<string>,
  scope: Accessor<readonly string[]> = () => [],
) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const held = useProvider(MessageSearchProvider, () => ({
    Query: "",
    Scope: [],
    Matches: [],
    Failed: false,
  }));
  const dispatch = useDispatch();
  const heldState = useEntity(held);
  const normalized = createMemo(() => normalizeMessageQuery(query()));
  const active = createMemo(() => searchesMessages(normalized()));
  const search = (next: string) => {
    const normal = normalizeMessageQuery(next);
    if (searchesMessages(normal))
      void dispatch(searchMessages, held, environmentState().EnvironmentId, normal, scope());
  };
  const visible = createMemo(() => {
    if (!active()) return { query: "", matches: [] as readonly IThreadSearchMatch[] };
    const last = { query: heldState().Query, matches: heldState().Matches };
    return visibleThreadSearch(
      normalized(),
      last.query === normalized() ? last : null,
      last.query === "" ? null : last,
    );
  });
  return {
    matches: () => visible().matches,
    /** The query the shown matches were found for, which lags `query` while a search runs. */
    query: () => visible().query,
    pending: () =>
      active() && (heldState().Query !== normalized() || !sameScope(heldState().Scope, scope())),
    // Follows `failed` in useThreadSearch, apps/web/src/state/queries.ts.
    failed: () => active() && heldState().Query === normalized() && heldState().Failed,
    search,
  };
}

const MessageSearchProvider = createProvider<IMessageSearch>("MessageSearch", { component: true });
