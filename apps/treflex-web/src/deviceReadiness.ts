// Follows the logic in apps/web/src/components/device/DeviceSetup.tsx, and groupDevices and the
// diagnostics in DevicePanel.tsx beside it.
import type { DevicePlatform, DeviceServiceState, DeviceSummary } from "@t3tools/contracts";

import { devicesBusy } from "./deviceSources";

type IHostStatus = DeviceServiceState["hostStatuses"][string];

const PLATFORMS: readonly DevicePlatform[] = ["ios", "android"];

export const platformName = (platform: DevicePlatform): string =>
  platform === "ios" ? "iOS" : "Android";

/** Platforms whose latest list on a ready host may be missing devices. */
export const incompleteListings = (status: IHostStatus | undefined): DevicePlatform[] =>
  PLATFORMS.filter(
    (platform) =>
      status?.status === "ready" &&
      (status.incompletePlatforms?.includes(platform) === true ||
        (platform === "android" && status.androidDiscoveryIncomplete === true)),
  );

export const androidListUncertain = (state: DeviceServiceState): boolean =>
  Object.values(state.hostStatuses).some((status) =>
    incompleteListings(status).includes("android"),
  );

/** Counts remote hosts too: a machine without simulators never starts a hub of its own. */
export function hubReadiness(state: DeviceServiceState): { Ready: boolean; Busy: boolean } {
  const ready =
    state.hostStatus === "ready" ||
    Object.values(state.hostStatuses).some((host) => host.status === "ready");
  return { Ready: ready, Busy: devicesBusy(state) };
}

export interface IHostDiagnostic {
  HostId: string;
  Label: string;
  Detail: string;
  Incomplete: DevicePlatform[];
}

/** What working hosts warn about. Their devices can still be used. */
export const hostDiagnostics = (state: DeviceServiceState): IHostDiagnostic[] =>
  state.hosts.flatMap((host) => {
    const status = state.hostStatuses[host.id];
    const detail = status?.detail ?? (host.kind === "local" ? state.hostStatusDetail : undefined);
    if (!detail || (status?.status ?? state.hostStatus) !== "ready") return [];
    return [
      {
        HostId: host.id,
        Label: host.label,
        Detail: detail,
        Incomplete: incompleteListings(status),
      },
    ];
  });

export interface IPlatformSetup {
  Ready: boolean;
  Message: string;
}

export function platformSetup(state: DeviceServiceState, platform: DevicePlatform): IPlatformSetup {
  const missing = (message: string): IPlatformSetup => ({ Ready: false, Message: message });
  const hasDevices = state.devices.some((device) => device.platform === platform);
  if (platform === "android" && !hasDevices && androidListUncertain(state)) {
    return missing(
      "The Android device list may be incomplete. Check the device host and try again.",
    );
  }
  const offers = state.hosts.flatMap((host) =>
    host.platforms
      .filter((candidate) => candidate.platform === platform)
      .map((candidate) => ({ Host: host, Available: candidate.available, Why: candidate.reason })),
  );
  const hosts = offers.filter((offer) => offer.Available).map((offer) => offer.Host);
  const first = hosts[0];
  if (first === undefined) {
    return missing(offers[0]?.Why ?? `${platformName(platform)} support was not detected.`);
  }
  const ready = hosts.filter(
    (host) =>
      state.hostStatuses[host.id]?.status === "ready" ||
      (host.kind === "local" && state.hostStatus === "ready"),
  );
  if (ready.length > 0 && !hasDevices) {
    if (
      ready.some(
        (host) => state.hostStatuses[host.id]?.incompletePlatforms?.includes(platform) === true,
      )
    ) {
      return missing(
        `No ${platformName(platform)} devices were listed because device discovery reported a problem.`,
      );
    }
    return missing(
      platform === "ios"
        ? "Xcode is installed, but no iOS Simulator is available. Install a runtime in Xcode Settings → Components."
        : "The Android SDK is installed, but no Android device was found. Connect a phone with USB debugging on, or create a virtual device in Android Studio → Device Manager.",
    );
  }
  const remote = hosts.every((host) => host.kind !== "local") ? first : null;
  if (remote?.kind === "eas") {
    return {
      Ready: true,
      Message:
        platform === "ios"
          ? `${remote.label} starts iOS Simulators in the cloud with Expo Simulators.`
          : `${remote.label} starts Android emulators in the cloud with Expo Simulators.`,
    };
  }
  if (remote !== null) {
    return {
      Ready: true,
      Message:
        platform === "ios"
          ? `Xcode and iOS Simulator are available on ${remote.label}.`
          : `The Android SDK and Emulator are available on ${remote.label}.`,
    };
  }
  return {
    Ready: true,
    Message:
      platform === "ios"
        ? "Xcode and iOS Simulator are available."
        : "The Android SDK is available.",
  };
}

export interface IDeviceGroup {
  Platform: DevicePlatform;
  Devices: DeviceSummary[];
}

/** iOS first, and within each, running devices first. */
export const groupDevices = (devices: readonly DeviceSummary[]): IDeviceGroup[] =>
  PLATFORMS.map((platform) => ({
    Platform: platform,
    Devices: devices
      .filter((device) => device.platform === platform)
      .toSorted((a, b) => Number(b.booted) - Number(a.booted) || a.name.localeCompare(b.name)),
  })).filter((group) => group.Devices.length > 0);

export const groupTitle = (group: IDeviceGroup): string => {
  const physical = group.Devices.some((device) => device.physical);
  if (group.Platform === "ios") return physical ? "iOS Devices" : "iOS Simulators";
  return physical ? "Android Devices" : "Android Emulators";
};
