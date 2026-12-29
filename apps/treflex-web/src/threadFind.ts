import {
  type ActionGenerator,
  action,
  attempt,
  getData,
  handOff,
  inFlight,
  named,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
  startTimer,
  stopTimer,
} from "treflex";

import type { IColorScheme } from "./colorScheme";
import { type IHistoryWindow, loadTowards } from "./HistoryWindow";
import {
  type IFindMatch,
  type IFindStart,
  type IThreadMatches,
  searchThreadEffect,
} from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";
import { type IOpenThread, threadSynchronized } from "./OpenThread";
import { findRowId, loadBackTo, openFolds } from "./threadJump";
import type { IResultFind } from "./threadSearch";
import type { IThreadSession } from "./ThreadSession";

// Follows useThreadFind.ts and threadFindStore.ts in apps/web/src/components/chat.

const DEBOUNCE_MS = 100;
const REFRESH_MS = 1_000;

export interface IThreadFind {
  Query: string;
  /** The server searches the text as this theme shows it. */
  Theme: IColorScheme;
  /** Null until the query's first answer, and after a failure. */
  Found: IThreadMatches | null;
  Failed: boolean;
  /** Where the search on its way starts, and how many matches on from there it goes. */
  Start: IFindStart | null;
  Offset: number;
  /** The query came from a search result whose match has yet to be shown, loaded or not. */
  Sought: boolean;
  /** Counts the matches the reader's own searches and steps landed on, each to be scrolled to. */
  Landed: number;
  /** The thread's sequence when it was last searched. */
  Sequence: number;
}

/** Whether find is there: a thread the server holds, on a server that can search one. */
export function* canFind(draft: IThreadSession): SelectorGenerator<boolean> {
  if (draft.NewThreadProjectId !== null) return false;
  return (yield* getData(draft, "Replica"))?.Config?.threadFind === true;
}

/** The step to the match `delta` on, or null when only the server knows which entry it's in. */
export function stepWithin(found: IThreadMatches, delta: number): IThreadMatches | null {
  const index = (((found.Index + delta) % found.Total) + found.Total) % found.Total;
  const entry = found.Entries.find(({ First, Count }) => index >= First && index < First + Count);
  if (entry === undefined) return null;
  return {
    ...found,
    Index: index,
    Match: { EntryId: entry.EntryId, Occurrence: index - entry.First },
  };
}

/** The history the current match is in, or null when its row is loaded or there's none to load. */
export function* unloadedMatch(draft: IThreadSession): SelectorGenerator<IHistoryWindow | null> {
  const match = draft.Find?.Found?.Match;
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (match == null || !thread?.History?.HasMore) return null;
  return findRowId(thread, match.EntryId) === null ? thread.History : null;
}

/** Null when the thread isn't open. */
function* lastSequence(draft: IThreadSession): SelectorGenerator<number | null> {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  return thread === undefined ? null : thread.LastSequence;
}

function* searching(draft: IThreadSession): SelectorGenerator<boolean> {
  return yield* inFlight(searchFind, draft);
}

/** Whether earlier messages are on their way for a match. */
export function* loadingMatch(draft: IThreadSession): SelectorGenerator<boolean> {
  const history = yield* unloadedMatch(draft);
  return history !== null && (yield* inFlight(loadTowards, history));
}

const startAt = (match: IFindMatch | null): IFindStart | null =>
  match === null ? null : { EntryId: match.EntryId, Occurrence: match.Occurrence };

export const openFind = action(function* openFind(
  draft: IThreadSession,
  theme: IColorScheme,
): ActionGenerator {
  if (draft.Find !== undefined || !(yield* select(canFind, draft))) return;
  draft.Find = {
    Query: "",
    Theme: theme,
    Found: null,
    Failed: false,
    Start: null,
    Offset: 0,
    Sought: false,
    Landed: 0,
    Sequence: 0,
  };
  yield* startTimer(Refresh, draft, { everyMs: REFRESH_MS });
});

/** Opens find on the match a search result came from, in place of any query it holds. */
export const openFindOn = action(function* openFindOn(
  draft: IThreadSession,
  theme: IColorScheme,
  { Query, Start }: IResultFind,
): ActionGenerator {
  yield* openFind(draft, theme);
  if (draft.Find === undefined) return;
  yield* newQuery(draft, draft.Find, Query, Start);
  draft.Find.Sought = true;
  yield* handOff(searchFind(draft, "step"));
});

/** Shows a search result's match that was found before the thread's own messages were in. */
export const showSought = action(function* showSought(draft: IThreadSession): ActionGenerator {
  if (draft.Find?.Sought === true) yield* land(draft, true);
});

/** Stops the messages on their way for the match before. */
function* stopLoading(draft: IThreadSession, thread: IOpenThread | undefined): ActionGenerator {
  if (thread?.History == null) return;
  if (yield* select(loadingMatch, draft)) yield* handOff(loadTowards(thread.History, null));
}

export function* dropFind(draft: IThreadSession, thread: IOpenThread | undefined): ActionGenerator {
  yield* stopLoading(draft, thread);
  delete draft.Find;
}

export const closeFind = action(function* closeFind(draft: IThreadSession): ActionGenerator {
  yield* dropFind(draft, (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]);
  yield* stopTimer(Refresh, draft);
});

function* newQuery(
  draft: IThreadSession,
  find: IThreadFind,
  query: string,
  start: IFindStart | null,
): ActionGenerator {
  yield* stopLoading(draft, (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]);
  find.Query = query;
  find.Found = null;
  find.Failed = false;
  find.Start = start;
  find.Offset = 0;
  find.Sought = false;
}

/** `start` is what's on screen, so the first match is the next one down from there. */
export const setFindQuery = action(function* setFindQuery(
  draft: IThreadSession,
  query: string,
  start: IFindStart | null,
): ActionGenerator {
  if (draft.Find === undefined) return;
  yield* newQuery(draft, draft.Find, query, start);
  yield* handOff(searchFind(draft, "typing", DEBOUNCE_MS));
});

export const retryFind = action(function* retryFind(draft: IThreadSession): ActionGenerator {
  const find = draft.Find;
  if (find === undefined) return;
  find.Failed = false;
  if (find.Found !== null) yield* handOff(loadMatch(draft));
  else yield* handOff(searchFind(draft, find.Offset === 0 && !find.Sought ? "typing" : "step"));
});

export const stepFind = action(function* stepFind(
  draft: IThreadSession,
  delta: 1 | -1,
): ActionGenerator {
  const find = draft.Find;
  if (find === undefined || find.Found === null || find.Found.Total === 0) return;
  const pending = yield* select(searching, draft);
  const loading = yield* select(loadingMatch, draft);
  find.Failed = false;
  // A match the reader hasn't been shown yet is where the first step goes.
  const unasked = find.Start === null && !loading;
  if (unasked && (yield* select(unloadedMatch, draft)) !== null) {
    yield* handOff(loadMatch(draft));
    return;
  }
  yield* stopLoading(draft, (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]);
  const near = pending ? null : stepWithin(find.Found, delta);
  if (near === null) {
    find.Start ??= startAt(find.Found.Match);
    find.Offset += delta;
    yield* handOff(searchFind(draft, "step"));
    return;
  }
  find.Found = near;
  yield* land(draft, true);
});

/** Shows the match, once `loads` has fetched it where it isn't loaded. */
function* land(draft: IThreadSession, loads: boolean): ActionGenerator {
  const find = draft.Find;
  const match = find?.Found?.Match;
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (find === undefined || match == null || thread === undefined) return;
  if (findRowId(thread, match.EntryId) === null) {
    if (loads) yield* handOff(loadMatch(draft));
    return;
  }
  openFolds(draft, thread, match.EntryId);
  find.Landed += 1;
  // The server's own messages can still replace the device's copy, match and all.
  if (yield* select(threadSynchronized, thread)) find.Sought = false;
}

/** Loads earlier messages back to the match, then shows it. */
const loadMatch = action(function* loadMatch(draft: IThreadSession): OpenGenerator {
  const entryId = draft.Find?.Found?.Match?.EntryId;
  if (entryId === undefined) return;
  // The reader can step on, search again or close find during the wait.
  const wanted = () => draft.Find?.Found?.Match?.EntryId === entryId;
  const outcome = yield* loadBackTo(draft, entryId, wanted);
  if (outcome === "stopped" || draft.Find === undefined) return;
  if (outcome === "failed") draft.Find.Failed = true;
  else yield* land(draft, false);
});

/** A reader's own search scrolls to its match, and only a `step` loads the messages it's in. */
export const searchFind = action(
  function* searchFind(
    draft: IThreadSession,
    cause: "typing" | "step" | "refresh",
    waitMs = 0,
  ): OpenGenerator {
    const lands = cause !== "refresh";
    if (waitMs > 0) yield* open(delay(waitMs));
    const query = draft.Find?.Query.trim() ?? "";
    if (draft.Find === undefined || query === "") return;
    draft.Find.Sequence = (yield* select(lastSequence, draft)) ?? 0;
    const start = lands ? draft.Find.Start : startAt(draft.Find.Found?.Match ?? null);
    const [failure, found] = yield* attempt(
      open(
        searchThreadEffect({
          EnvironmentId: draft.EnvironmentId,
          ThreadId: draft.ThreadId,
          Query: query,
          Theme: draft.Find.Theme,
          Start: start,
          Offset: lands ? draft.Find.Offset : 0,
        }),
      ),
      ServerError,
    );
    // Find can close and open again while the search is on its way.
    if (draft.Find?.Query.trim() !== query) return;
    // The results on screen still stand when only bringing them up to date failed.
    if (failure && !lands) return;
    draft.Find.Found = failure ? null : found;
    if (!lands) return;
    draft.Find.Failed = failure !== null;
    if (failure) return;
    draft.Find.Start = null;
    draft.Find.Offset = 0;
    yield* land(draft, cause === "step");
  },
  { whileRunning: "restart" },
);

/** Searches again once the thread has changed, keeping the reader's match and place. */
export const Refresh = action(function* refreshFind(draft: IThreadSession): ActionGenerator {
  if (draft.Find === undefined) {
    yield* stopTimer(Refresh, draft);
    return;
  }
  const sequence = yield* select(lastSequence, draft);
  if (sequence === null) {
    yield* closeFind(draft);
    return;
  }
  if (draft.Find.Found === null) return;
  if (sequence === draft.Find.Sequence || (yield* select(searching, draft))) return;
  yield* handOff(searchFind(draft, "refresh"));
});

named("ThreadFind", { Refresh });
