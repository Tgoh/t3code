import type {
  DeviceConfigureInput,
  DeviceEasAccount,
  DeviceEasAccountInput,
  DeviceListInput,
  DevicePlatformAvailability,
  DeviceSimlockIdentity,
  DeviceSimlockIdentityInput,
  SshDeviceHostConfig,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  open,
  type OpenGenerator,
  openResource,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  configureDevicesEffect,
  expoAccountEffect,
  listDevicesEffect,
  simlockIdentityEffect,
  testDeviceHostEffect,
} from "./Infrastructure/devices";
import { type IAnswer, ServerError } from "./Infrastructure/serverError";
import { type IWireSettingsPatch, saveSecretSettingsEffect } from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "Devices/State": { type: "deviceState" };
  }
}

export type IDevicesPending = "hub" | "agent" | "check" | "update-hub" | "update-agent";

/** The Devices page's live state, which closes with it. */
export interface IDevicesPage extends Entity<IDevicesPage> {
  EnvironmentId: string;
  Pending: IDevicesPending | null;
  /** The SSH hosts whose connection is being tested from their row. */
  Testing: string[];
}

export function getDefaultDevicesPage(environmentId: string): Omit<IDevicesPage, "$Id"> {
  return { EnvironmentId: environmentId, Pending: null, Testing: [] };
}

export const openDevices = action(function* openDevices(draft: IDevicesPage): ActionGenerator {
  // A restore keeps these, but not the requests they were waiting on.
  draft.Pending = null;
  draft.Testing = [];
  yield* openResource(draft, "Devices/State", {
    type: "deviceState",
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

export const configureDevices = action(function* configureDevices(
  draft: IDevicesPage,
  kind: "hub" | "agent",
  enabled: boolean,
): OpenGenerator {
  if (draft.Pending !== null) return;
  draft.Pending = kind;
  // Agents can't use devices without the hub, so turning it off turns off both.
  const input: DeviceConfigureInput =
    kind === "agent"
      ? { agentAccessEnabled: enabled }
      : enabled
        ? { enabled, onboardingCompleted: true }
        : { enabled, agentAccessEnabled: false };
  const [failure] = yield* attempt(
    open(configureDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: input })),
    ServerError,
  );
  draft.Pending = null;
  if (failure) yield* toastFailure("Device settings not saved", failure);
});

/** Updates a device tool, and answers with why it couldn't, or null once it did. */
export const updateDeviceTool = action(function* updateDeviceTool(
  draft: IDevicesPage,
  tool: "hub" | "agent",
): OpenGenerator<string | null> {
  if (draft.Pending !== null) return null;
  draft.Pending = `update-${tool}`;
  const [failure] = yield* attempt(
    open(listDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: { updateTool: tool } })),
    ServerError,
  );
  draft.Pending = null;
  return failure?.message ?? null;
});

export const checkDeviceTools = action(function* checkDeviceTools(
  draft: IDevicesPage,
): OpenGenerator {
  if (draft.Pending !== null) return;
  draft.Pending = "check";
  const [failure] = yield* attempt(
    open(listDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: { inspectOnly: true } })),
    ServerError,
  );
  draft.Pending = null;
  if (failure) yield* toastFailure("Could not check versions", failure);
});

/** Tries one host again, or every host without one. */
export const retryDeviceHosts = action(
  function* retryDeviceHosts(draft: IDevicesPage, hostId: string | null): OpenGenerator {
    const input: DeviceListInput = hostId === null ? {} : { retryHostId: hostId };
    const [failure] = yield* attempt(
      open(listDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: input })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not connect to the device host", failure);
  },
  { whileRunning: "ignore" },
);

export type IHostCheck =
  | { Status: "local" }
  | { Status: "connected"; Platforms: readonly DevicePlatformAvailability[] }
  | { Status: "failed"; Error: string };

export const testDeviceHost = action(function* testDeviceHost(
  draft: IDevicesPage,
  host: SshDeviceHostConfig,
): OpenGenerator<IHostCheck> {
  const [failure, found] = yield* attempt(
    open(testDeviceHostEffect({ EnvironmentId: draft.EnvironmentId, Host: host })),
    ServerError,
  );
  if (failure) return { Status: "failed", Error: failure.message };
  return found.kind === "local"
    ? { Status: "local" }
    : { Status: "connected", Platforms: found.platforms };
});

export const testSavedHost = action(function* testSavedHost(
  draft: IDevicesPage,
  host: SshDeviceHostConfig,
): OpenGenerator {
  if (draft.Testing.includes(host.id)) return;
  draft.Testing.push(host.id);
  const found = yield* testDeviceHost(draft, host);
  draft.Testing = draft.Testing.filter((id) => id !== host.id);
  yield* toast(
    found.Status === "failed"
      ? {
          Kind: "error",
          Title: `${host.label}: connection check failed`,
          Description: found.Error,
        }
      : {
          Kind: "success",
          Title: `${host.label}: connection check passed`,
          Description: found.Status === "local" ? "Already available locally." : "Connected.",
        },
  );
});

/** Saves a list of device hosts, which may hold tokens, and answers with the server's refusal. */
export const saveDeviceHosts = action(
  function* saveDeviceHosts(
    draft: IDevicesPage,
    patch: IWireSettingsPatch,
  ): OpenGenerator<string | null> {
    return yield* open(
      saveSecretSettingsEffect({ EnvironmentId: draft.EnvironmentId, Patch: patch }),
    );
  },
  { redactArgs: true },
);

export const checkExpoAccount = action(
  function* checkExpoAccount(
    draft: IDevicesPage,
    input: DeviceEasAccountInput,
  ): OpenGenerator<IAnswer<DeviceEasAccount>> {
    return yield* open(expoAccountEffect({ EnvironmentId: draft.EnvironmentId, Input: input }));
  },
  { redactArgs: true },
);

export const checkSimlockIdentity = action(
  function* checkSimlockIdentity(
    draft: IDevicesPage,
    input: DeviceSimlockIdentityInput,
  ): OpenGenerator<IAnswer<DeviceSimlockIdentity>> {
    return yield* open(simlockIdentityEffect({ EnvironmentId: draft.EnvironmentId, Input: input }));
  },
  { redactArgs: true },
);

export default createProvider<IDevicesPage>("DevicesPage");
