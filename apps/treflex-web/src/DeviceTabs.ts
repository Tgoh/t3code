// Follows the thread's half of apps/web/src/components/device/DevicePanel.tsx, and openDevice,
// renameDevice and closeStoppedDevice in apps/web/src/rightPanelStore.ts.
import type { DeviceSummary } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  handOff,
  open,
  type OpenGenerator,
  select,
} from "treflex";

import { openDeviceEffect, powerOffDeviceEffect } from "./Infrastructure/devices";
import { panelIsSheetEffect } from "./Infrastructure/panelLayout";
import { ServerError } from "./Infrastructure/serverError";
import {
  deviceSurfaceId,
  type IDeviceTarget,
  openDeviceSurface,
  openSurface,
  removeSurfaces,
  surfaceOf,
} from "./RightPanel";
import {
  autoFloats,
  closeSurfaces,
  floatDevice,
  type IThreadSession,
  panelChanged,
  panelFollowed,
} from "./ThreadSession";

/** The device a thread is opening, and why opening one or turning one off failed. */
export interface IDeviceWork {
  /** The tab it started in. */
  SurfaceId: string;
  Pending: DeviceSummary | null;
  /** Beside a `Pending`, why another device didn't turn off. */
  Error: string | null;
  /** The tab has been closed since, so what opens shows no tab. */
  TabClosed?: true;
}

export const openDevicePicker = action(function* openDevicePicker(
  draft: IThreadSession,
): ActionGenerator {
  openSurface(draft.Panels.Right, { Kind: "device", Target: null, Title: null });
  yield* panelChanged(draft);
});

/** Shows a device the thread has open in the panel. */
export const showDevice = action(function* showDevice(
  draft: IThreadSession,
  target: IDeviceTarget,
): ActionGenerator {
  openDeviceSurface(draft.Panels.Right, { ...target });
  yield* panelChanged(draft);
});

// Follows applyDeviceSnapshot in apps/web/src/components/preview/agentOpenedPreviews.ts.
/**
 * Shows a device the thread has just opened, unless the person is opening it here. `askedFor` is the
 * id it was opened by, which starting it may change.
 */
export const showOpenedDevice = action(function* showOpenedDevice(
  draft: IThreadSession,
  device: DeviceSummary,
  askedFor: string,
): ActionGenerator {
  if (yield* panelIsSheetEffect()) return;
  const pending = draft.Device?.Pending;
  if (pending?.hostId === device.hostId && pending.id === askedFor) return;
  const target: IDeviceTarget = {
    HostId: device.hostId,
    DeviceId: device.id,
    Platform: device.platform,
    Name: device.name,
  };
  if (yield* select(autoFloats, draft)) {
    floatDevice(draft, target);
    return;
  }
  const { Right } = draft.Panels;
  const id = deviceSurfaceId(target);
  if (surfaceOf(Right, id) !== null || Right.ClosedDevices.includes(id)) return;
  openDeviceSurface(Right, target);
  yield* panelFollowed(draft);
});

/** Opens a device in the thread, starting it if it's stopped, and gives it `surfaceId`'s tab. */
export const openDevice = action(function* openDevice(
  draft: IThreadSession,
  surfaceId: string,
  device: DeviceSummary,
): OpenGenerator {
  if (draft.Device != null && draft.Device.Pending !== null) return;
  draft.Device = { SurfaceId: surfaceId, Pending: { ...device }, Error: null };
  const [failure, session] = yield* attempt(
    open(
      openDeviceEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        Input: { hostId: device.hostId, deviceId: device.id, platform: device.platform },
      }),
    ),
    ServerError,
  );
  const closed = draft.Device?.TabClosed === true;
  if (failure) {
    draft.Device = { SurfaceId: surfaceId, Pending: null, Error: failure.message };
    return;
  }
  if (draft.Device != null) draft.Device.Pending = null;
  if (draft.Device?.Error == null) delete draft.Device;
  if (closed) return;
  openDeviceSurface(draft.Panels.Right, {
    HostId: session.hostId,
    DeviceId: session.deviceId,
    Platform: device.platform,
    Name: device.name,
  });
  yield* panelChanged(draft);
});

/** Leaves a device that's still opening alone. */
function clearError(draft: IThreadSession): void {
  if (draft.Device == null) return;
  if (draft.Device.Pending === null) delete draft.Device;
  else draft.Device.Error = null;
}

/** Turns a device off, and closes its tab once it is. */
export const powerOffDevice = action(function* powerOffDevice(
  draft: IThreadSession,
  target: Pick<IDeviceTarget, "HostId" | "DeviceId">,
): OpenGenerator {
  const surfaceId = deviceSurfaceId(target);
  clearError(draft);
  const [failure] = yield* attempt(
    open(
      powerOffDeviceEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        HostId: target.HostId,
        DeviceId: target.DeviceId,
      }),
    ),
    ServerError,
  );
  if (!failure) yield* handOff(closeSurfaces(draft, [surfaceId]));
  else if (draft.Device?.Pending != null) draft.Device.Error = failure.message;
  else draft.Device = { SurfaceId: surfaceId, Pending: null, Error: failure.message };
});

export const dismissDeviceError = action(function* dismissDeviceError(
  draft: IThreadSession,
): ActionGenerator {
  clearError(draft);
});

/** Leaves setup unfinished: its tab goes, and the panel stays for something else to open. */
export const leaveDeviceSetup = action(function* leaveDeviceSetup(
  draft: IThreadSession,
  surfaceId: string,
): ActionGenerator {
  removeSurfaces(draft.Panels.Right, [surfaceId]);
  draft.Panels.Right.Open = true;
  yield* panelChanged(draft);
});

/** An empty name gives the device its own back. */
export const renameDevice = action(function* renameDevice(
  draft: IThreadSession,
  surfaceId: string,
  title: string,
): ActionGenerator {
  const held = surfaceOf(draft.Panels.Right, surfaceId);
  if (held?.Kind !== "device") return;
  held.Title = title.trim() || null;
  yield* panelChanged(draft);
});

/** Takes out the tab of a device that was turned off. */
export const dropDevice = action(function* dropDevice(
  draft: IThreadSession,
  surfaceId: string,
): ActionGenerator {
  if (surfaceOf(draft.Panels.Right, surfaceId) === null) return;
  removeSurfaces(draft.Panels.Right, [surfaceId]);
  yield* panelFollowed(draft);
});
