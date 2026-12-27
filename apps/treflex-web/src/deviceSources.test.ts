import { describe, expect, it } from "vite-plus/test";

import {
  devicesBusy,
  easHostProblem,
  hostStatus,
  newEasHost,
  newSimlockHost,
  parseSshHost,
  shownToolVersion,
  simlockHostProblem,
  withSshHost,
} from "./deviceSources";
import type { IDeviceState } from "./Infrastructure/devices";

const state = (more: Partial<IDeviceState>): IDeviceState => ({
  hosts: [],
  hostStatus: "idle",
  hostStatuses: {},
  ...more,
});
const ssh = (id: string, target: string, label = id) => ({
  kind: "ssh" as const,
  id,
  label,
  target,
});

describe("hostStatus", () => {
  it("says nothing of a host that works, and warns of a list with devices missing", () => {
    expect(hostStatus(state({ hostStatuses: { mac: { status: "ready" } } }), "mac")).toBeNull();
    const missing = (more: object) =>
      hostStatus(state({ hostStatuses: { mac: { status: "ready", ...more } } }), "mac")?.Label;
    expect(missing({ androidDiscoveryIncomplete: true })).toBe("Android list may be incomplete");
    expect(missing({ incompletePlatforms: ["ios"] })).toBe("iOS list may be incomplete");
    expect(missing({ incompletePlatforms: ["ios", "android"] })).toBe(
      "Device list may be incomplete",
    );
  });
});

describe("devicesBusy", () => {
  it("is over once any host is ready", () => {
    expect(devicesBusy(state({ hostStatus: "installing" }))).toBe(true);
    expect(
      devicesBusy(state({ hostStatus: "installing", hostStatuses: { mac: { status: "ready" } } })),
    ).toBe(false);
  });
});

describe("shownToolVersion", () => {
  it("prefers the running version, then the required one, then the newest installed", () => {
    const tool = { requiredVersion: "1.9.0", installedVersions: ["1.10.0", "1.2.0"] };
    expect(shownToolVersion({ ...tool, runningVersion: "1.1.0" })).toBe("1.1.0");
    expect(shownToolVersion({ ...tool, runningVersion: null })).toBe("1.10.0");
    expect(
      shownToolVersion({ requiredVersion: "1", installedVersions: [], runningVersion: null }),
    ).toBeNull();
  });
});

describe("an SSH host", () => {
  it("replaces the one already added for the same destination", () => {
    const held = [ssh("a", "me@mac", "Old")];
    expect(withSshHost(held, ssh("b", "me@mac", "New"))).toEqual([ssh("a", "me@mac", "New")]);
    expect(withSshHost(held, ssh("b", "me@other"))).toHaveLength(2);
  });

  it("drops a blank identity file and refuses a target SSH would read as an option", () => {
    expect(parseSshHost({ ...ssh("a", "me@mac"), identityFile: " " })).toEqual(ssh("a", "me@mac"));
    expect(parseSshHost(ssh("a", "-oProxyCommand=x"))).toBeNull();
  });
});

describe("what stops a cloud host from saving", () => {
  it("names the Expo limit the fields' own ranges don't show", () => {
    const host = newEasHost("a");
    expect(easHostProblem(host)).toBeNull();
    expect(easHostProblem({ ...host, idleMinutes: 30 })).toContain("Idle minutes must be smaller");
    expect(easHostProblem({ ...host, label: "" })).toContain("Give the host a label");
  });

  it("tells a bad Simlock address from a bad limit", () => {
    const host = { ...newSimlockHost("a"), gatewayUrl: "https://pool.example:4700" };
    expect(simlockHostProblem(host)).toBeNull();
    expect(simlockHostProblem({ ...host, gatewayUrl: "https://pool.example/path" })).toContain(
      "gateway's origin",
    );
    expect(simlockHostProblem({ ...host, maxLeases: Number.NaN })).toContain("ranges shown");
  });
});
