import { subscribeDynamicWithSession } from "@t3tools/client-runtime/rpc";
import { ORCHESTRATION_V2_WS_METHODS, OrchestrationV2ShellStreamItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import { followItems } from "./followItems";
import { clearCopiesOnRefusal } from "./sessionRefusal";
import {
  canResumeFrom,
  type IShellCopy,
  type IShellIdentity,
  type IShellItem,
  type IShellOrigin,
  isRows,
  shellCopy,
  shellIdentity,
} from "./shellCopy";
import { type IWireShellItem, wireCodec } from "./wire";

declare module "treflex" {
  interface ResourceTypeRegistry {
    shellStream: {
      params: { EnvironmentId: string };
      message: { Item: IShellItem } | { Copy: IShellCopy } | { Resubscribing: true };
    };
  }
}

const encodeItem = Schema.encodeEffect(wireCodec(OrchestrationV2ShellStreamItem));

export const shellStream: ResourceImplementation<"shellStream"> = (params, r) => {
  let cursor = typeof r.resumeFrom === "number" ? r.resumeFrom : 0;
  let origin: IShellOrigin | null = null;
  let identity: IShellIdentity | null = null;
  const showCopy = async () => {
    const copy = await shellCopy(params.EnvironmentId);
    if (copy === null || r.signal.aborted) return;
    await r.emit({ Copy: copy });
    cursor = copy.Snapshot.snapshotSequence;
    origin = copy.Origin;
  };
  const seeded = cursor === 0 ? showCopy() : Promise.resolve();
  const resumes = () =>
    cursor > 0 && (origin === null || canResumeFrom(origin, identity, Date.now()));
  const items = subscribeDynamicWithSession(ORCHESTRATION_V2_WS_METHODS.subscribeShell, (session) =>
    Effect.promise(() => seeded.then(() => r.emit({ Resubscribing: true }))).pipe(
      Effect.andThen(session.initialConfig),
      Effect.map(shellIdentity),
      Effect.orElseSucceed(() => null),
      Effect.map((next) => {
        identity = next;
        return {
          ...(next === null
            ? {}
            : {
                omitIdleSubagents: next.OmitIdleSubagents,
                omitOlderSettled: next.OmitOlderSettled,
              }),
          requestCompletionMarker: true,
          ...(resumes() ? { afterSequence: cursor } : {}),
        };
      }),
    ),
  ).pipe(Stream.map(([, item]) => item));
  void clearCopiesOnRefusal(params.EnvironmentId, r.signal);
  return followItems(
    r,
    params.EnvironmentId,
    items,
    (item) =>
      encodeItem(item).pipe(
        Effect.map((encoded): IShellItem => {
          const wire = encoded as unknown as IWireShellItem;
          return isRows(wire) && identity !== null
            ? { ...wire, Origin: { ...identity, SnapshotAt: Date.now() } }
            : wire;
        }),
      ),
    (item) => {
      if (isRows(item)) {
        cursor = item.snapshot.snapshotSequence;
        origin = item.Origin ?? null;
      } else if ("sequence" in item) cursor = item.sequence;
      else if (item.kind === "synchronized") cursor = Math.max(cursor, item.throughSequence ?? 0);
    },
  );
};
