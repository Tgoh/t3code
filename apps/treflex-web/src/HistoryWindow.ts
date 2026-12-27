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

function* readToUserMessage(draft: IHistoryWindow, from: string): ActionGenerator {
  let cursor = from;
  for (;;) {
    const page: IWireHistoryPage = yield* threadHistoryPage(draft.ThreadId, cursor);
    yield* publishToNearest(draft, "History/Page", { WindowId: draft.$Id, Items: page.items });
    draft.Cursor = page.nextCursor;
    draft.HasMore = page.hasMoreHistory;
    const reachedUser = page.items.some(
      ({ item }) => item.type === "user_message" && item.createdBy === "user",
    );
    if (!page.hasMoreHistory || reachedUser || page.nextCursor === null) return;
    if (page.nextCursor === cursor) throw serverFailure("History did not advance.");
    cursor = page.nextCursor;
  }
}

export default createProvider<IHistoryWindow>("HistoryWindow");
