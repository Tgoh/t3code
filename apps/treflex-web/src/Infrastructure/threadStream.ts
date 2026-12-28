import { subscribeDynamicWithSession } from "@t3tools/client-runtime/rpc";
import {
  EnvironmentAuthorizationError,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import { readBoundedThread } from "./boundedThread";
import { followItems } from "./followItems";
import { encodeThreadItem } from "./threadItemCodec";
import { type IThreadCopy, threadCopy } from "./threadCopy";
import type { IWireThreadItem } from "./wire";

declare module "treflex" {
  interface ResourceTypeRegistry {
    threadStream: {
      params: { EnvironmentId: string; ThreadId: string };
      message:
        | { Item: IWireThreadItem }
        | { Copy: IThreadCopy }
        | { Resubscribing: true }
        | { Missing: true }
        | { Failed: string };
    };
  }
}

const isServerThreadFailure = Schema.is(
  Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
);

// Follows threadSyncError and threadErrorText in
// packages/client-runtime/src/state/environmentThreads.ts, and THREAD_SYNC_ERROR in threadState.ts.
function loadFailureText(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  const detail = isServerThreadFailure(error) ? error.message.trim() : "";
  return detail || "Could not synchronize the thread.";
}

export const threadStream: ResourceImplementation<"threadStream"> = (params, r) => {
  let cursor = typeof r.resumeFrom === "number" ? r.resumeFrom : 0;
  let retrying = false;
  let checked = cursor > 0;
  let reported: string | null = null;
  const showCopy = async () => {
    const copy = await threadCopy(params.EnvironmentId, params.ThreadId);
    if (copy === null || r.signal.aborted) return;
    await r.emit({ Copy: copy });
    cursor = copy.snapshotSequence;
  };
  const seeded = cursor === 0 ? showCopy() : Promise.resolve();
  const items = subscribeDynamicWithSession(
    ORCHESTRATION_V2_WS_METHODS.subscribeThread,
    () =>
      Effect.promise(() => seeded.then(() => r.emit({ Resubscribing: true }))).pipe(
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
      onExpectedFailure: (cause) =>
        Effect.promise(async () => {
          retrying = true;
          r.status("retrying");
          if (!checked) {
            checked = true;
            const read = await readBoundedThread(params.ThreadId);
            if (read === "missing") return r.emit({ Missing: true });
            if (read !== null && read.snapshotSequence >= cursor) {
              await r.emit({ Item: { kind: "snapshot", ...read } });
              cursor = read.snapshotSequence;
            }
          }
          const failure = loadFailureText(cause);
          if (cursor > 0 || failure === reported) return;
          reported = failure;
          await r.emit({ Failed: failure });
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
