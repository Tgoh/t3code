import { visibleThreadSearch } from "@t3tools/client-runtime/state/thread-search";
import { THREAD_SEARCH_QUERY_MAX_LENGTH } from "@t3tools/contracts";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import { type ActionGenerator, attempt, type Entity, action, publishToNearest } from "treflex";
import { useProvider, useEntity, createProvider, useDispatch } from "treflex-solid";
import { type Accessor, createMemo } from "solid-js";

import Environment from "./Environment";
import { searchThreadsEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";
import type { IOlderSettled } from "./olderSettled";
import type { IThreadSearchMatch } from "./threadSearch";

const DEBOUNCE_MS = 120;

export interface IMessageSearch extends Entity<IMessageSearch> {
  Query: string;
  /** The project filter `Matches` were found within; empty for every project. */
  Scope: string[];
  Matches: IThreadSearchMatch[];
  /** The server failed the search for `Query`, so its empty `Matches` means nothing. */
  Failed: boolean;
  /** The shell snapshot the search also found left-out settled threads for: a newer one drops them. */
  OlderAsOf: number | null;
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
    older: Pick<IOlderSettled, "Before" | "AsOfSequence"> | null = null,
    titlesOnly = !searchesMessages(query),
  ): ActionGenerator {
    const asOf = older?.AsOfSequence ?? null;
    if (query === draft.Query && sameScope(scope, draft.Scope) && asOf === draft.OlderAsOf) return;
    yield* delay(DEBOUNCE_MS);
    const [failure, found] = yield* attempt(
      searchThreadsEffect({
        EnvironmentId: environmentId,
        Query: query,
        ...(scope.length === 0 ? {} : { ProjectIds: [...scope] }),
        ...(older === null ? {} : { OlderSettledBefore: older.Before, TitlesOnly: titlesOnly }),
      }),
      ServerError,
    );
    if (!failure && found.Older !== null)
      yield* publishToNearest(draft, "Shell/OlderFound", { Rows: found.Older });
    draft.Matches = failure ? [] : found.Matches;
    draft.Failed = failure !== null;
    draft.Query = query;
    draft.Scope = [...scope];
    draft.OlderAsOf = asOf;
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
  const held = useProvider(MessageSearchProvider, emptySearch);
  const dispatch = useDispatch();
  const heldState = useEntity(held);
  const normalized = createMemo(() => normalizeMessageQuery(query()));
  const olderSettled = () => environmentState().Replica.Shell.OlderSettled;
  // Follows canSearch in useThreadSearch: the titles of left-out settled threads match from two letters.
  const searches = (normal: string) =>
    searchesMessages(normal) || (olderSettled() !== null && normal.length >= 2);
  const active = createMemo(() => searches(normalized()));
  const search = (next: string) => {
    const normal = normalizeMessageQuery(next);
    if (!searches(normal)) return;
    const older = olderSettled();
    void dispatch(
      searchMessages,
      held,
      environmentState().EnvironmentId,
      normal,
      scope(),
      older === null ? null : { Before: older.Before, AsOfSequence: older.AsOfSequence },
    );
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

// Follows the titlesOnly useThreadSearch in apps/web/src/components/chat/useComposerMenuItems.ts.
/** A search that brings the left-out settled threads whose titles match into the shell. */
export function useOlderThreadSearch() {
  const environmentState = useEntity(useProvider(Environment));
  const held = useProvider(MessageSearchProvider, emptySearch);
  const dispatch = useDispatch();
  return (query: string) => {
    const normal = normalizeMessageQuery(query);
    const { EnvironmentId, Replica } = environmentState();
    const older = Replica.Shell.OlderSettled;
    if (older === null || normal.length < 2) return;
    const { Before, AsOfSequence } = older;
    void dispatch(searchMessages, held, EnvironmentId, normal, [], { Before, AsOfSequence }, true);
  };
}

const emptySearch = () => ({ Query: "", Scope: [], Matches: [], Failed: false, OlderAsOf: null });

const MessageSearchProvider = createProvider<IMessageSearch>("MessageSearch", { component: true });
