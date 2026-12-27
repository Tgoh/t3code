import { subscribe } from "@t3tools/client-runtime/rpc";
import { type TerminalMetadataStreamEvent, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import { followItems } from "./followItems";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** Every thread's shells on the server, whichever client or agent opened them. */
    terminalList: {
      params: { EnvironmentId: string };
      message: { Item: TerminalMetadataStreamEvent };
    };
  }
}

export const terminalList: ResourceImplementation<"terminalList"> = (params, r) =>
  followItems(
    r,
    params.EnvironmentId,
    subscribe(WS_METHODS.subscribeTerminalMetadata, {}),
    Effect.succeed,
    () => {},
  );
