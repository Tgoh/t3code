import { action, type ActionGenerator, attempt, type Entity } from "treflex";

import { turnItemEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireTurnItem } from "./Infrastructure/wire";

/** An expanded tool row's whole item, which the wire sends without its output. */
export interface IToolDetail extends Entity<IToolDetail> {
  /** The thread that ran the tool, which differs from the session's for an inherited row. */
  ThreadId: string;
  ItemId: string;
  Item: IWireTurnItem | null;
  /** The server no longer has the item. */
  Missing: boolean;
  Error: string | null;
}

export const loadToolDetail = action(function* loadToolDetail(
  draft: IToolDetail,
  environmentId: string,
): ActionGenerator {
  const [failure, item] = yield* attempt(
    turnItemEffect({
      EnvironmentId: environmentId,
      ThreadId: draft.ThreadId,
      ItemId: draft.ItemId,
    }),
    ServerError,
  );
  if (failure) {
    draft.Error = failure.message;
    return;
  }
  draft.Item = item;
  draft.Missing = item === null;
});
