import { request } from "@t3tools/client-runtime/rpc";
import { ProviderInstanceId, WS_METHODS } from "@t3tools/contracts";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { modeLimitsEffect } from "./modeLimits";

export const modeLimitsImpl = implementation(modeLimitsEffect, async (input, action) => {
  const { limits } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.serverGetProviderRuntimeModeLimits, {
      instanceId: ProviderInstanceId.make(input.InstanceId),
      cwd: input.Cwd,
    }),
    action?.signal,
  );
  return [...limits];
});
