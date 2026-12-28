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
} from "treflex";

import { loadTowards } from "./HistoryWindow";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { type IOpenThread, timelineItem } from "./OpenThread";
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

/** Loads earlier messages until the thread holds `entryId`, or until `wanted` says to stop. */
export function* loadBackTo(
  draft: IThreadSession,
  entryId: string,
  wanted: () => boolean,
): OpenGenerator<"loaded" | "missing" | "failed" | "stopped"> {
  for (let pages = 0; ; pages += 1) {
    const thread = yield* select(openThreadOf, draft);
    if (thread === undefined) return "stopped";
    if (findRowId(thread, entryId) !== null) return "loaded";
    const history = thread.History;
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

/** Whether messages are on their way for a link. */
export function* jumping(draft: IThreadSession): SelectorGenerator<boolean> {
  return yield* inFlight(loadReply, draft);
}

export const stopJump = action(function* stopJump(draft: IThreadSession): ActionGenerator {
  const history = (yield* select(openThreadOf, draft))?.History;
  if (history != null && (yield* select(jumping, draft)))
    yield* handOff(loadTowards(history, null));
});
