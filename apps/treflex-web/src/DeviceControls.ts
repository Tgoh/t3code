// Follows apps/web/src/components/device/useDeviceControls.ts, and deviceDetailReadAtom in
// apps/web/src/state/device.ts.
import type { DeviceActionInput, DeviceDetail } from "@t3tools/contracts";
import { action, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { deviceActionEffect, deviceDetailEffect } from "./Infrastructure/devices";

/** The settings of the device on screen, which its view reads and changes. */
export interface IDeviceControls extends Entity<IDeviceControls> {
  EnvironmentId: string;
  HostId: string;
  DeviceId: string;
  /** What the host last said, from a read or a change. Null until it has answered. */
  Detail: DeviceDetail | null;
  Error: string | null;
  /** A change is being made. */
  Pending: boolean;
}

export const getDefaultDeviceControls = (
  environmentId: string,
  hostId: string,
  deviceId: string,
): Omit<IDeviceControls, "$Id"> => ({
  EnvironmentId: environmentId,
  HostId: hostId,
  DeviceId: deviceId,
  Detail: null,
  Error: null,
  Pending: false,
});

export type IDeviceChange = DeviceActionInput extends infer A
  ? A extends { readonly type: string }
    ? Omit<A, "hostId" | "deviceId">
    : never
  : never;

export const readDeviceDetail = action(function* readDeviceDetail(
  draft: IDeviceControls,
): OpenGenerator {
  const answer = yield* open(
    deviceDetailEffect({
      EnvironmentId: draft.EnvironmentId,
      Input: { hostId: draft.HostId, deviceId: draft.DeviceId },
    }),
  );
  draft.Detail = answer.Data;
  draft.Error = answer.Error;
});

/** Changes one thing at a time: a change asked for during another is dropped. */
export const changeDevice = action(
  function* changeDevice(draft: IDeviceControls, body: IDeviceChange): OpenGenerator<boolean> {
    if (draft.Pending || draft.Detail === null) return false;
    draft.Pending = true;
    draft.Error = null;
    const answer = yield* open(
      deviceActionEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: { ...body, hostId: draft.HostId, deviceId: draft.DeviceId } as DeviceActionInput,
      }),
    );
    draft.Pending = false;
    if (answer.Error === null) draft.Detail = answer.Data;
    else draft.Error = answer.Error;
    return answer.Error === null;
  },
  { redactArgs: true },
);

export default createProvider<IDeviceControls>("DeviceControls", { component: true });
