import type { DeviceServiceState, DeviceSession, DeviceSummary } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";

import type { connect } from "./server";
import { THREAD_ID } from "./threadFixture";

export const phone = (id: string, more: Partial<DeviceSummary> = {}): DeviceSummary =>
  ({
    id,
    hostId: "local",
    platform: "ios",
    name: id,
    version: "iOS 27",
    booted: true,
    physical: false,
    ...more,
  }) as DeviceSummary;

export const sessionOf = (device: DeviceSummary, threadId = THREAD_ID): DeviceSession =>
  ({
    threadId,
    hostId: device.hostId,
    deviceId: device.id,
    platform: device.platform,
  }) as unknown as DeviceSession;

export const hubState = (more: Partial<DeviceServiceState> = {}): DeviceServiceState =>
  ({
    hosts: [
      {
        id: "local",
        kind: "local",
        label: "This machine",
        platforms: [
          { platform: "ios", available: true },
          { platform: "android", available: true },
        ],
        hubInstalled: true,
        agentDeviceInstalled: false,
      },
    ],
    hostStatus: "ready",
    hostStatuses: { local: { status: "ready" } },
    devices: [],
    sessions: [],
    onboardingCompleted: true,
    agentAccessEnabled: false,
    supportsHostRetry: true,
    hubBasePath: "/api/device-hub",
    revision: 1,
    ...more,
  }) as DeviceServiceState;

/** The server says how its devices are now. */
export async function sendDevices(
  server: Awaited<ReturnType<typeof connect>>,
  state: DeviceServiceState,
): Promise<void> {
  await fireResource(server.runtime, server.environment().Local.Devices, "Devices/Hub", {
    State: state,
    Error: null,
  });
  await settled();
}
