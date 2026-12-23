import { subscribeDynamicWithSession } from "@t3tools/client-runtime/rpc";
import { ORCHESTRATION_V2_WS_METHODS, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { IResourceImplementation } from "treflex";

import { followItems } from "./followItems";
import { threadMissing } from "./missingThread";
import { encodeThreadItem } from "./threadItemCodec";
import type { IWireThreadItem } from "./wire";

declare module "treflex" {
  interface IResourceTypeRegistry {
    threadStream: {
      Params: { EnvironmentId: string; ThreadId: string };
      Message: { Item: IWireThreadItem } | { Resubscribing: true } | { Missing: true };
    };
  }
}

export const threadStream: IResourceImplementation<"threadStream"> = (params, r) => {
  let cursor = typeof r.resumeFrom === "number" ? r.resumeFrom : 0;
  let retrying = false;
  let checked = cursor > 0;
  const items = subscribeDynamicWithSession(
    ORCHESTRATION_V2_WS_METHODS.subscribeThread,
    () =>
      Effect.promise(() => r.emit({ Resubscribing: true })).pipe(
        Effect.map(() => ({
          threadId: ThreadId.make(params.ThreadId),
          requestCompletionMarker: true,
          acceptBoundedSnapshot: true,
          acceptCompactTurnItems: true,
          acceptCompactIds: true,
          acceptDedupedBodies: true,
          ...(cursor > 0 ? { afterSequence: cursor } : {}),
        })),
      ),
    {
      onExpectedFailure: () =>
        Effect.promise(async () => {
          retrying = true;
          r.status("retrying");
          if (checked) return;
          checked = true;
          if (await threadMissing(params.ThreadId)) await r.emit({ Missing: true });
        }),
      retryExpectedFailureAfter: "1 second",
    },
  ).pipe(Stream.map(([, item]) => item));
  return followItems(r, params.EnvironmentId, items, encodeThreadItem, (item) => {
    checked = true;
    if (retrying) {
      retrying = false;
      r.status();
    }
    if (item.kind === "snapshot") cursor = item.snapshotSequence;
    else if (item.kind !== "synchronized") cursor = item.sequence;
  });
};
