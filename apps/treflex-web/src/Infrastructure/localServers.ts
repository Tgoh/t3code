import { subscribe } from "@t3tools/client-runtime/rpc";
import { type DiscoveredLocalServer, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import { followLive } from "./followItems";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The local servers running on the server's machine, whoever started them. */
    localServers: {
      params: { EnvironmentId: string };
      value: ReadonlyArray<DiscoveredLocalServer>;
    };
  }
}

export const localServers: ResourceImplementation<"localServers"> = (params, r) =>
  followLive(
    r,
    params.EnvironmentId,
    subscribe(WS_METHODS.subscribeDiscoveredLocalServers, {}),
    (list) => Effect.sync(() => r.expose(list.servers)),
  );
