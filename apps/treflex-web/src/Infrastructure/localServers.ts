import { subscribe } from "@t3tools/client-runtime/rpc";
import { type DiscoveredLocalServerList, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import { followLive } from "./followItems";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The local servers running on the server's machine, whoever started them. */
    localServers: {
      params: {
        EnvironmentId: string;
        /** Local addresses to look for besides the ones the server finds itself. */
        ConfiguredUrls: readonly string[];
      };
      value: DiscoveredLocalServerList;
    };
  }
}

export const localServers: ResourceImplementation<"localServers"> = (params, r) =>
  followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.subscribeDiscoveredLocalServers,
      params.ConfiguredUrls.length === 0 ? {} : { configuredUrls: [...params.ConfiguredUrls] },
    ),
    (list) => Effect.sync(() => r.expose(list)),
  );
