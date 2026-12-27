import { request } from "@t3tools/client-runtime/rpc";
import { type HostResourcesSnapshot, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import { followLive } from "./followItems";

const SAMPLE_EVERY = "15 seconds";
const SAMPLE_TIMEOUT = "5 seconds";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The server machine's CPU, memory and disk use, or null until this connection's first sample. */
    hostResources: {
      params: { EnvironmentId: string };
      value: HostResourcesSnapshot | null;
    };
  }
}

const pageVisible = Effect.callback<void>((resume) => {
  const check = () => {
    if (document.visibilityState !== "hidden") resume(Effect.void);
  };
  document.addEventListener("visibilitychange", check);
  check();
  return Effect.sync(() => document.removeEventListener("visibilitychange", check));
});

const sample = request(WS_METHODS.serverGetHostResources, {}).pipe(
  Effect.timeout(SAMPLE_TIMEOUT),
  Effect.option,
);

// Follows liveHostResources in packages/client-runtime/src/state/server.ts and the hidden page's
// pause in apps/web/src/components/chat/ThreadDetailsMachineLoad.tsx.
export const hostResources: ResourceImplementation<"hostResources"> = (params, r) => {
  const samples = Stream.concat(
    Stream.succeed(Option.some(null)),
    Stream.concat(
      Stream.fromEffect(Effect.andThen(pageVisible, sample)),
      Stream.fromEffectRepeat(
        Effect.sleep(SAMPLE_EVERY).pipe(Effect.andThen(pageVisible), Effect.andThen(sample)),
      ),
    ),
  );
  return followLive(r, params.EnvironmentId, samples, (held) =>
    Effect.sync(() => {
      if (Option.isSome(held)) r.expose(held.value);
    }),
  );
};
