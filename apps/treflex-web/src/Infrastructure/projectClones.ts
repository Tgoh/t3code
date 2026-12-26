import { subscribe } from "@t3tools/client-runtime/rpc";
import { type ProjectCloneSnapshot, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import { followLive } from "./followItems";

declare module "treflex" {
  interface ResourceTypeRegistry {
    projectClones: {
      params: { EnvironmentId: string };
      value: ReadonlyArray<ProjectCloneSnapshot>;
    };
  }
}

export const projectClones: ResourceImplementation<"projectClones"> = (params, r) =>
  followLive(r, params.EnvironmentId, subscribe(WS_METHODS.subscribeProjectClones, {}), (clones) =>
    Effect.sync(() => r.expose(clones)),
  );
