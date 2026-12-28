import { turnItemNeedsDetailFetch } from "@t3tools/client-runtime/work-log/item-detail";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";

import { turnItemEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireTurnItem } from "./Infrastructure/wire";

const LIVE_STATUSES: ReadonlySet<string> = new Set(["idle", "pending", "running", "waiting"]);

// Follows turnItemDetailRevision in packages/client-runtime/src/work-log/itemDetail.ts.
export const detailRevision = (item: IWireTurnItem): string =>
  LIVE_STATUSES.has(item.status) ? "live" : item.updatedAt;

/** What an expanded row asks the server for: its command's stream, its whole item, or nothing. */
export function rowFetch(item: IWireTurnItem, streamsOutput: boolean): "output" | "detail" | null {
  if (item.type !== "command_execution" && item.type !== "dynamic_tool") return null;
  if (item.type === "command_execution" && streamsOutput) return "output";
  return turnItemNeedsDetailFetch(item as unknown as OrchestrationV2TurnItem) ? "detail" : null;
}

/** An expanded tool row's whole item, which the wire sends without its output. */
export interface IToolDetail extends Entity<IToolDetail> {
  /** The thread that ran the tool, which differs from the session's for an inherited row. */
  ThreadId: string;
  ItemId: string;
  /** The `detailRevision` last asked for. */
  Revision: string;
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
    draft.Item = null;
    draft.Error = failure.message;
    return;
  }
  draft.Error = null;
  draft.Item = item;
  draft.Missing = item === null;
});
