import { request, subscribe } from "@t3tools/client-runtime/rpc";
import {
  type PreviewEvent,
  type PreviewListResult,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import { followItems } from "./followItems";

export type IBrowserItem = { List: PreviewListResult } | { Event: PreviewEvent };

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** A thread's browser tabs on the server: the whole list on each connection, then its changes. */
    browserSessions: {
      params: { EnvironmentId: string; ThreadId: string };
      message: { Item: IBrowserItem };
    };
  }
}

export const browserSessions: ResourceImplementation<"browserSessions"> = (params, r) => {
  let latest: Pick<PreviewEvent, "serverEpoch" | "revision"> | null = null;
  const events = subscribe(WS_METHODS.subscribePreviewEvents, {}).pipe(
    Stream.filter((event) => event.threadId === params.ThreadId),
    Stream.map((event): IBrowserItem => {
      latest = event;
      return { Event: event };
    }),
  );
  // An event can overtake the list, which then lacks what the event said.
  const list = request(WS_METHODS.previewList, { threadId: ThreadId.make(params.ThreadId) }).pipe(
    Effect.repeat({
      until: (held) =>
        latest === null ||
        latest.serverEpoch !== held.serverEpoch ||
        latest.revision <= held.revision,
    }),
    Effect.map((held): IBrowserItem => ({ List: held })),
  );
  return followItems(
    r,
    params.EnvironmentId,
    Stream.merge(events, Stream.fromEffect(list)),
    Effect.succeed,
    () => {},
  );
};
