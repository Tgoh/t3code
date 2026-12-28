import {
  type ActionGenerator,
  action,
  attempt,
  CallCancelled,
  EntityRemoved,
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
import { type IOpenThread, timelineItem } from "./OpenThread";
import type { IThreadSession } from "./ThreadSession";
import { attemptKey, attemptOf, attemptsByRoot } from "./timelineLayout";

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

/** The timeline row of a search's entry, which names a message by its own id. */
export function findRowId(thread: IOpenThread, entryId: string): string | null {
  return (
    thread.Timeline.find((id) => {
      const item = timelineItem(thread, id);
      return (
        id === entryId ||
        (item !== undefined && "messageId" in item ? item.messageId === entryId : false)
      );
    }) ?? null
  );
}

/** The search's name for a timeline row. */
export function findEntryId(thread: IOpenThread, rowId: string): string {
  const item = timelineItem(thread, rowId);
  return item !== undefined && "messageId" in item ? item.messageId : rowId;
}

/** The history the current match is in, or null when its row is loaded or there's none to load. */
export function* unloadedMatch(draft: IThreadSession): SelectorGenerator<IHistoryWindow | null> {
  const match = draft.Find?.Found?.Match;
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (match == null || !thread?.History?.HasMore) return null;
  return findRowId(thread, match.EntryId) === null ? thread.History : null;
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

/** Opens what hides a match: its message's own fold, or that of an attempt a steer cut off. */
function openFolds(draft: IThreadSession, thread: IOpenThread, match: IFindMatch) {
  const id = findRowId(thread, match.EntryId);
  const item = id === null ? undefined : timelineItem(thread, id);
  if (id === null || item === undefined) return;
  if (item.type === "user_message" || item.type === "user_input_request")
    draft.ExpandedRows[id] = true;
  const held = attemptOf(thread, attemptsByRoot(thread), item);
  if (held?.Status === "superseded") draft.ExpandedRows[attemptKey(held.Id)] = true;
}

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
    Landed: 0,
    Sequence: 0,
  };
  yield* startTimer(Refresh, draft, { everyMs: REFRESH_MS });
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

/** `start` is what's on screen, so the first match is the next one down from there. */
export const setFindQuery = action(function* setFindQuery(
  draft: IThreadSession,
  query: string,
  start: IFindStart | null,
): ActionGenerator {
  if (draft.Find === undefined) return;
  yield* stopLoading(draft, (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]);
  Object.assign(draft.Find, { Query: query, Found: null, Failed: false, Start: start, Offset: 0 });
  yield* handOff(searchFind(draft, "typing", DEBOUNCE_MS));
});

export const retryFind = action(function* retryFind(draft: IThreadSession): ActionGenerator {
  if (draft.Find === undefined) return;
  draft.Find.Failed = false;
  if (draft.Find.Found !== null) yield* handOff(loadMatch(draft));
  else yield* handOff(searchFind(draft, draft.Find.Offset === 0 ? "typing" : "step"));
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
  openFolds(draft, thread, match);
  find.Landed += 1;
}

/** Loads earlier messages back to the match, then shows it. */
const loadMatch = action(function* loadMatch(draft: IThreadSession): OpenGenerator {
  const entryId = draft.Find?.Found?.Match?.EntryId;
  for (;;) {
    const history = yield* select(unloadedMatch, draft);
    if (entryId === undefined || history === null) break;
    const stopped = CallCancelled.about(loadTowards, history);
    const [failure] = yield* attempt(
      open(loadTowards(history, entryId)),
      ServerError,
      stopped,
      // A snapshot that replaced the window, whose own is tried next.
      EntityRemoved.about(loadTowards, history),
    );
    if (stopped.is(failure)) return;
    // The reader can step on, search again or close find during the wait.
    if (draft.Find?.Found?.Match?.EntryId !== entryId) return;
    if (ServerError.is(failure)) {
      draft.Find.Failed = true;
      return;
    }
  }
  yield* land(draft, false);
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
    const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
    draft.Find.Sequence = thread?.LastSequence ?? 0;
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
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (thread === undefined) {
    yield* closeFind(draft);
    return;
  }
  if (draft.Find.Found === null) return;
  if (thread.LastSequence === draft.Find.Sequence || (yield* select(searching, draft))) return;
  yield* handOff(searchFind(draft, "refresh"));
});

named("ThreadFind", { Refresh });
