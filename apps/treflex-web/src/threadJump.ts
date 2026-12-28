import {
  action,
  type ActionGenerator,
  attempt,
  CallCancelled,
  EntityRemoved,
  getData,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
  transientKind,
} from "treflex";

import { loadTowards } from "./HistoryWindow";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { type IOpenThread, threadSynchronized, timelineItem } from "./OpenThread";
import type { IThreadSession } from "./ThreadSession";
import { attemptKey, attemptOf, attemptsByRoot } from "./timelineLayout";

// Follows MAX_CITATION_PAGES in apps/web/src/components/chat/citationProcedure.ts. The server pages
// on through the whole thread for an entry it no longer has.
const MAX_PAGES = 20;

/** The timeline row of the server's name for an entry, which for a message is its message id. */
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

/** The server's name for a timeline row. */
export function findEntryId(thread: IOpenThread, rowId: string): string {
  const item = timelineItem(thread, rowId);
  return item !== undefined && "messageId" in item ? item.messageId : rowId;
}

/** Opens what hides an entry: its message's own fold, or that of an attempt a steer cut off. */
export function openFolds(draft: IThreadSession, thread: IOpenThread, entryId: string) {
  const id = findRowId(thread, entryId);
  const item = id === null ? undefined : timelineItem(thread, id);
  if (id === null || item === undefined) return;
  if (item.type === "user_message" || item.type === "user_input_request")
    draft.ExpandedRows[id] = true;
  const held = attemptOf(thread, attemptsByRoot(thread), item);
  if (held?.Status === "superseded") draft.ExpandedRows[attemptKey(held.Id)] = true;
}

function* openThreadOf(draft: IThreadSession): SelectorGenerator<IOpenThread | undefined> {
  return (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
}

// An action's read is copied, so the actions here select what they need of a thread, not the thread.
function* historyOf(draft: IThreadSession): SelectorGenerator<IOpenThread["History"]> {
  return (yield* openThreadOf(draft))?.History ?? null;
}

/** Whether the thread holds an entry, or null once the thread is gone. */
const holdsEntry = (entryId: string) =>
  function* holds(draft: IThreadSession): SelectorGenerator<boolean | null> {
    const thread = yield* openThreadOf(draft);
    return thread === undefined ? null : findRowId(thread, entryId) !== null;
  };

/** Loads earlier messages until the thread holds `entryId`, or until `wanted` says to stop. */
export function* loadBackTo(
  draft: IThreadSession,
  entryId: string,
  wanted: () => boolean,
): OpenGenerator<"loaded" | "missing" | "failed" | "stopped"> {
  for (let pages = 0; ; pages += 1) {
    const held = yield* select(holdsEntry(entryId), draft);
    if (held === null) return "stopped";
    if (held) return "loaded";
    const history = yield* select(historyOf, draft);
    if (!history?.HasMore) return "missing";
    if (pages === MAX_PAGES) return "failed";
    const stopped = CallCancelled.about(loadTowards, history);
    const [failure] = yield* attempt(
      open(loadTowards(history, entryId)),
      ServerError,
      stopped,
      // A snapshot that replaced the window, whose own is tried next.
      EntityRemoved.about(loadTowards, history),
    );
    if (stopped.is(failure) || !wanted()) return "stopped";
    if (ServerError.is(failure)) return "failed";
  }
}

/** Loads the messages back to a reply and opens what hides it. False when it can't be shown. */
export const loadReply = action(
  function* loadReply(draft: IThreadSession, entryId: string): OpenGenerator<boolean> {
    const outcome = yield* loadBackTo(draft, entryId, () => true);
    if (outcome === "missing")
      yield* toast({
        Kind: "warning",
        Title: "That response is unavailable",
        Description: "It may have been removed.",
      });
    if (outcome === "failed")
      yield* toast({
        Kind: "warning",
        Title: "Could not load that response",
        Description: "Try the link again.",
      });
    if (outcome !== "loaded") return false;
    const thread = yield* select(openThreadOf, draft);
    if (thread !== undefined) openFolds(draft, thread, entryId);
    return true;
  },
  { whileRunning: "restart" },
);

const Arrival = transientKind("Thread/Arrival", { Returning: false });

/** Whether an opened thread may still load the messages back to where the reader left it. */
export function* returning(draft: IThreadSession): SelectorGenerator<boolean> {
  return (yield* Arrival(draft)).Returning;
}

function* willReturn(draft: IThreadSession): SelectorGenerator<boolean> {
  if (draft.Scroll === null) return false;
  if ((yield* getData(draft, "Selection"))?.Preferences.LightTimeline !== true) return false;
  const thread = yield* openThreadOf(draft);
  // `loadPlace` runs as a thread synchronizes, which one kept live beside another already has.
  return thread === undefined || !(yield* threadSynchronized(thread));
}

export function* arrive(draft: IThreadSession): ActionGenerator {
  const returns = yield* select(willReturn, draft);
  (yield* Arrival(draft)).Returning = returns;
}

export const loadPlace = action(
  function* loadPlace(draft: IThreadSession): OpenGenerator {
    const entryId = draft.Scroll?.EntryId;
    if (entryId !== undefined && (yield* select(returning, draft)))
      yield* loadBackTo(draft, entryId, () => draft.Scroll?.EntryId === entryId);
    (yield* Arrival(draft)).Returning = false;
  },
  { whileRunning: "restart" },
);

/** Whether messages are on their way for a link or a remembered place. */
export function* jumping(draft: IThreadSession): SelectorGenerator<boolean> {
  return yield* inFlight([loadReply, loadPlace], draft);
}

export const stopJump = action(function* stopJump(draft: IThreadSession): ActionGenerator {
  if (!(yield* select(jumping, draft))) return;
  const history = yield* select(historyOf, draft);
  if (history !== null) yield* handOff(loadTowards(history, null));
});
