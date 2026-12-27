import type { ProviderRuntimeModeLimit } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

interface IModeLimitsEffect extends Effect {
  $Type: "modeLimits";
  EnvironmentId: string;
  InstanceId: string;
  Cwd: string;
}

/** The modes a provider offers but can't run in one folder, each with why. */
export const modeLimitsEffect = defineEffect<IModeLimitsEffect, ProviderRuntimeModeLimit[]>(
  "modeLimits",
);
