// Follows deviceHostsSettings.logic.ts, easDeviceHostsSettings.logic.ts,
// simlockDeviceHostsSettings.logic.ts and hostStatus in DeviceSourcesSettings.tsx, all in
// apps/web/src/components/settings, and apps/web/src/components/device/DeviceSetup.tsx, for the one
// environment this client has.
import {
  type DeviceToolVersion,
  EasDeviceHostConfig,
  SimlockDeviceHostConfig,
  SshDeviceHostConfig,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { IDeviceState } from "./Infrastructure/devices";

const decodeSsh = Schema.decodeUnknownOption(SshDeviceHostConfig);
const decodeEas = Schema.decodeUnknownOption(EasDeviceHostConfig);
const decodeSimlock = Schema.decodeUnknownOption(SimlockDeviceHostConfig);

export interface ISourceStatus {
  Tone: "pending" | "warning" | "error";
  Label: string;
  Detail: string | null;
}

/** What a host is doing when it isn't simply working. */
export function hostStatus(state: IDeviceState | null, hostId: string): ISourceStatus | null {
  if (state === null) return { Tone: "pending", Label: "Loading", Detail: null };
  const held = state.hostStatuses[hostId];
  const detail = held?.detail ?? null;
  switch (held?.status) {
    case "ready": {
      const ios = held.incompletePlatforms?.includes("ios") === true;
      const android =
        held.incompletePlatforms?.includes("android") === true ||
        held.androidDiscoveryIncomplete === true;
      if (!ios && !android) return null;
      const list = ios && android ? "Device" : ios ? "iOS" : "Android";
      return { Tone: "warning", Label: `${list} list may be incomplete`, Detail: detail };
    }
    case "installing":
    case "starting":
      return { Tone: "pending", Label: "Starting", Detail: detail };
    case "failed":
      return { Tone: "error", Label: "Failed", Detail: detail };
    default:
      return null;
  }
}

/** Whether the hub is being set up, counting remote hosts: a machine without simulators has no hub. */
export function devicesBusy(state: IDeviceState): boolean {
  const statuses = [
    state.hostStatus,
    ...Object.values(state.hostStatuses).map((host) => host.status),
  ];
  return (
    !statuses.includes("ready") &&
    statuses.some((status) => status === "installing" || status === "starting")
  );
}

/** The version in use, or the newest one installed. */
export function shownToolVersion(tool: DeviceToolVersion | undefined): string | null {
  if (tool === undefined) return null;
  if (tool.runningVersion !== null) return tool.runningVersion;
  if (tool.installedVersions.includes(tool.requiredVersion)) return tool.requiredVersion;
  return (
    tool.installedVersions
      .toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .at(-1) ?? null
  );
}

export const toolNeedsUpdate = (tool: DeviceToolVersion | undefined): boolean =>
  tool !== undefined && !tool.installedVersions.includes(tool.requiredVersion);

export function parseSshHost(host: SshDeviceHostConfig): SshDeviceHostConfig | null {
  const { identityFile, ...rest } = host;
  const file = identityFile?.trim();
  return Option.getOrNull(decodeSsh(file ? { ...rest, identityFile: file } : rest));
}

/** Changes whenever a test of the connection would ask about somewhere else. */
export const sshConnectionKey = (host: SshDeviceHostConfig): string =>
  JSON.stringify([host.target.trim(), host.port, host.identityFile?.trim() || undefined]);

/** Replaces the host with the same id, or adds it. */
export const withHost = <H extends { readonly id: string }>(hosts: readonly H[], host: H): H[] =>
  hosts.some((held) => held.id === host.id)
    ? hosts.map((held) => (held.id === host.id ? host : held))
    : [...hosts, host];

export const withoutHost = <H extends { readonly id: string }>(
  hosts: readonly H[],
  id: string,
): H[] => hosts.filter((held) => held.id !== id);

/** `withHost`, where a new host for a destination already in the list replaces the one there. */
export function withSshHost(
  hosts: readonly SshDeviceHostConfig[],
  host: SshDeviceHostConfig,
): SshDeviceHostConfig[] {
  if (hosts.some((held) => held.id === host.id)) return withHost(hosts, host);
  const same = hosts.find(
    (held) =>
      held.target === host.target &&
      held.port === host.port &&
      held.identityFile === host.identityFile,
  );
  return withHost(hosts, same === undefined ? host : { ...host, id: same.id });
}

export const newEasHost = (id: string): EasDeviceHostConfig => ({
  kind: "eas",
  id,
  label: "Expo Simulators",
  accessToken: "",
  maxSessionMinutes: 30,
  idleMinutes: 10,
  maxConcurrentSessions: 2,
});

export function easHostProblem(host: EasDeviceHostConfig): string | null {
  if (Option.isSome(decodeEas(host))) return null;
  return host.maxSessionMinutes > 0 && host.idleMinutes >= host.maxSessionMinutes
    ? "Idle minutes must be smaller than session minutes."
    : "Give the host a label and limits within the ranges shown.";
}

export const easLimits = (host: EasDeviceHostConfig): string =>
  `Up to ${host.maxConcurrentSessions} ${host.maxConcurrentSessions === 1 ? "session" : "sessions"} at once, each stopped after ${host.maxSessionMinutes} min or ${host.idleMinutes} idle min`;

export const newSimlockHost = (id: string): SimlockDeviceHostConfig => ({
  kind: "simlock",
  id,
  label: "Simlock",
  gatewayUrl: "",
  agentToken: "",
  maxLeases: 2,
  maxLeaseMinutes: 60,
});

export function simlockHostProblem(host: SimlockDeviceHostConfig): string | null {
  const shared = { ...host, agentToken: "" };
  if (Option.isSome(decodeSimlock(shared))) return null;
  if (host.label.trim() === "") return "Give the host a label.";
  return Option.isNone(decodeSimlock({ ...shared, maxLeases: 1, maxLeaseMinutes: 60 }))
    ? "Enter the gateway's origin, such as https://gateway.example.ts.net:4700."
    : "Keep the limits within the ranges shown.";
}

export const simlockLimits = (host: SimlockDeviceHostConfig): string =>
  `Up to ${host.maxLeases} ${host.maxLeases === 1 ? "device" : "devices"} at once, each released after ${host.maxLeaseMinutes} min`;
