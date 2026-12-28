// Follows useDeviceState and deviceHostProbeAtom in apps/web/src/state/device.ts, and the environment's
// half of apps/web/src/components/device/DevicePanel.tsx and DeviceSetup.tsx.
import type {
  DeviceConfigureInput,
  DeviceListInput,
  DevicePlatform,
  DeviceServiceState,
  DeviceSession,
  DeviceSummary,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  type Entity,
  handOff,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  publishToNearest,
  type ResourceDeliveryOf,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  configureDevicesEffect,
  listDevicesEffect,
  shutDownDeviceEffect,
} from "./Infrastructure/devices";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "Devices/Hub": { type: "deviceHub" };
  }
  interface MessageRegistry {
    /** The person turned a device off, so no thread's panel shows it any more. */
    "Devices/Stopped": { HostId: string; DeviceId: string };
    /** The server said how its devices are, while threads' devices are watched. `Opened` are new. */
    "Devices/Watched": { Opened: DeviceSession[] };
  }
}

/** The environment's simulators and emulators, which every thread shares. */
export interface IDevices extends Entity<IDevices> {
  EnvironmentId: string;
  /** What the server last said, kept while nothing follows it. Null until it has answered. */
  State: DeviceServiceState | null;
  /** `State` came since the server was last followed. */
  Current: boolean;
  /** Why the state can't be read. */
  Error: string | null;
  /** What a thread opens is looked for, as an agent may open a device, or one floats. */
  Watched: boolean;
  /** The sessions seen while watching, by `sessionKey`. Null until the first are, which aren't new. */
  Seen: string[] | null;
  /** A device tab is on screen. */
  Shown: boolean;
  /** The hosts have been looked at again since a device tab came on screen. */
  Probed: boolean;
  /** The devices being turned off, by `deviceKey`. */
  Stopping: string[];
  StopError: string | null;
}

export const getDefaultDevices = (environmentId: string): Omit<IDevices, "$Id"> => ({
  EnvironmentId: environmentId,
  State: null,
  Current: false,
  Error: null,
  Watched: false,
  Seen: null,
  Shown: false,
  Probed: false,
  Stopping: [],
  StopError: null,
});

export const deviceKey = (device: Pick<DeviceSummary, "hostId" | "id">): string =>
  `${device.hostId}\u0000${device.id}`;

// Follows applyDeviceSnapshot in apps/web/src/components/preview/agentOpenedPreviews.ts.
const sessionKey = (session: DeviceSession): string =>
  `${session.threadId}:${session.hostId}:${session.deviceId}:${session.openedAt}`;

/** The sessions whose device the server has listed. One it hasn't is new once it has. */
const listedSessions = ({ sessions, devices }: DeviceServiceState): DeviceSession[] =>
  sessions.filter((session) =>
    devices.some((one) => one.hostId === session.hostId && one.id === session.deviceId),
  );

/** Follows the server's devices while a device tab is `listed`, or `watched`, or stops. */
export const followDevices = action(function* followDevices(
  draft: IDevices,
  { listed, shown, watched }: { listed: boolean; shown: boolean; watched: boolean },
): ActionGenerator {
  if (!shown) draft.Probed = false;
  draft.Shown = shown;
  draft.Watched = watched;
  if (!watched) draft.Seen = null;
  else if (draft.Current && draft.State !== null)
    draft.Seen ??= listedSessions(draft.State).map(sessionKey);
  if (!listed && !watched) {
    draft.Current = false;
    yield* closeResource(draft, "Devices/Hub");
    return;
  }
  yield* openHub(draft);
  yield* probe(draft);
});

function* openHub(draft: IDevices): ActionGenerator {
  yield* openResource(draft, "Devices/Hub", {
    type: "deviceHub",
    action: Hub,
    params: { EnvironmentId: draft.EnvironmentId },
  });
}

export const Hub = action(function* Hub(
  draft: IDevices,
  message: ResourceDeliveryOf<"Devices/Hub">,
): ActionGenerator {
  if (isEnded(message)) return;
  draft.Error = message.Error;
  if (message.State !== null) {
    draft.State = message.State;
    draft.Current = true;
    if (draft.Watched) {
      const sessions = listedSessions(message.State);
      const seen = draft.Seen;
      draft.Seen = sessions.map(sessionKey);
      yield* publishToNearest(draft, "Devices/Watched", {
        Opened: seen === null ? [] : sessions.filter((one) => !seen.includes(sessionKey(one))),
      });
    }
  }
  yield* probe(draft);
});

/** Has the server look at its hosts, since a remote one lists its devices only when asked. */
function* probe(draft: IDevices): ActionGenerator {
  if (!draft.Shown || draft.Probed) return;
  if (draft.State === null || draft.State.hostStatus === "disabled") return;
  draft.Probed = true;
  yield* handOff(refreshDevices(draft));
}

/** Reads the state again after it failed to load. */
export const reloadDevices = action(function* reloadDevices(draft: IDevices): ActionGenerator {
  draft.Error = null;
  yield* closeResource(draft, "Devices/Hub");
  yield* openHub(draft);
});

/** What the server finds, or why it couldn't look, arrives with the state. */
export const refreshDevices = action(function* refreshDevices(draft: IDevices): OpenGenerator {
  yield* attempt(
    open(listDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: {} })),
    ServerError,
  );
});

export const retryDeviceHost = action(function* retryDeviceHost(
  draft: IDevices,
  hostId: string,
): OpenGenerator {
  const input: DeviceListInput = { retryHostId: hostId };
  const [failure] = yield* attempt(
    open(listDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: input })),
    ServerError,
  );
  if (failure) yield* toastFailure("Could not connect to the device host", failure);
});

/** Saves a choice from setup, and says whether the server took it. */
export const setUpDevices = action(function* setUpDevices(
  draft: IDevices,
  input: DeviceConfigureInput,
): OpenGenerator<boolean> {
  const [failure] = yield* attempt(
    open(configureDevicesEffect({ EnvironmentId: draft.EnvironmentId, Input: input })),
    ServerError,
  );
  if (failure) yield* toastFailure("Device settings not saved", failure);
  return !failure;
});

export const stopDevices = action(function* stopDevices(
  draft: IDevices,
  devices: Pick<DeviceSummary, "hostId" | "id" | "platform">[],
): ActionGenerator {
  draft.StopError = null;
  for (const device of devices) {
    if (draft.Stopping.includes(deviceKey(device))) continue;
    draft.Stopping.push(deviceKey(device));
    yield* handOff(stopDevice(draft, device.hostId, device.id, device.platform));
  }
});

const stopDevice = action(function* stopDevice(
  draft: IDevices,
  hostId: string,
  deviceId: string,
  platform: DevicePlatform,
): OpenGenerator {
  const [failure] = yield* attempt(
    open(
      shutDownDeviceEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: { hostId, deviceId, platform },
      }),
    ),
    ServerError,
  );
  const key = deviceKey({ hostId, id: deviceId });
  draft.Stopping = draft.Stopping.filter((held) => held !== key);
  if (failure) draft.StopError ??= failure.message;
  else yield* publishToNearest(draft, "Devices/Stopped", { HostId: hostId, DeviceId: deviceId });
});

export const dismissStopError = action(function* dismissStopError(
  draft: IDevices,
): ActionGenerator {
  draft.StopError = null;
});

named("Devices", { Hub });

export default createProvider<IDevices>("Devices");
