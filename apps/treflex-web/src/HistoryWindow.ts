import { type ActionGenerator, attempt, type Entity, publishToNearest, action } from "treflex";
import { createProvider } from "treflex-solid";

import { ServerError, serverFailure } from "./Infrastructure/serverError";
import { threadHistoryPage } from "./Infrastructure/threadHistory";
import type { IWireHistoryPage } from "./Infrastructure/wire";

declare module "treflex" {
  interface MessageRegistry {
    "History/Page": { WindowId: string; Items: IWireHistoryPage["items"] };
  }
}

export interface IHistoryWindow extends Entity<IHistoryWindow> {
  ThreadId: string;
  Cursor: string | null;
  HasMore: boolean;
  Error?: string;
}

export const loadEarlier = action(
  function* loadEarlier(draft: IHistoryWindow): ActionGenerator {
    if (draft.Cursor === null || !draft.HasMore) return;
    delete draft.Error;
    const [failure] = yield* attempt(readToUserMessage(draft, draft.Cursor), ServerError);
    if (failure) draft.Error = failure.message;
  },
  { whileRunning: "ignore" },
);

/**
 * Loads the page that reaches back towards `entryId`, and fails with a `ServerError`. With null it
 * only stops the load on its way.
 */
export const loadTowards = action(
  function* loadTowards(draft: IHistoryWindow, entryId: string | null): ActionGenerator {
    if (entryId === null || draft.Cursor === null || !draft.HasMore) return;
    delete draft.Error;
    yield* readPage(draft, draft.Cursor, entryId);
  },
  { whileRunning: "restart" },
);

function* readPage(
  draft: IHistoryWindow,
  cursor: string,
  throughEntryId: string | null = null,
): ActionGenerator<IWireHistoryPage> {
  const page: IWireHistoryPage = yield* threadHistoryPage(draft.ThreadId, cursor, throughEntryId);
  yield* publishToNearest(draft, "History/Page", { WindowId: draft.$Id, Items: page.items });
  draft.Cursor = page.nextCursor;
  draft.HasMore = page.hasMoreHistory;
  if (page.hasMoreHistory && page.nextCursor === cursor)
    throw serverFailure("History did not advance.");
  return page;
}

function* readToUserMessage(draft: IHistoryWindow, from: string): ActionGenerator {
  let cursor = from;
  for (;;) {
    const page = yield* readPage(draft, cursor);
    const reachedUser = page.items.some(
      ({ item }) => item.type === "user_message" && item.createdBy === "user",
    );
    if (!page.hasMoreHistory || reachedUser || page.nextCursor === null) return;
    cursor = page.nextCursor;
  }
}

export default createProvider<IHistoryWindow>("HistoryWindow");
