import { render } from "@solidjs/web";
import { AuthAdministrativeClientScopes } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { DevicesSettings } from "./DevicesSettings";
import Environment from "./Environment";
import type { IDeviceState } from "./Infrastructure/devices";
import { serverFailure } from "./Infrastructure/serverError";
import { openView } from "./Settings";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const STORED = "stored-placeholder";
const MAC = { kind: "ssh", id: "mac", label: "Mac mini", target: "me@mac" };
const EXPO = {
  kind: "eas",
  id: "expo",
  label: "Expo Simulators",
  accessToken: STORED,
  maxSessionMinutes: 30,
  idleMinutes: 10,
  maxConcurrentSessions: 2,
};
const POOL = {
  kind: "simlock",
  id: "pool",
  label: "Simlock",
  gatewayUrl: "https://pool.example:4700",
  agentToken: STORED,
  maxLeases: 2,
  maxLeaseMinutes: 60,
};
const ACCOUNT = {
  Data: {
    signedInAs: "made-up",
    credentialSource: "settings",
    apps: [{ id: "app-1", fullName: "@made-up/app" }],
  },
  Error: null,
};

const devices = (more: Partial<IDeviceState> = {}): IDeviceState => ({
  hosts: [
    {
      id: "local",
      kind: "local",
      label: "This machine",
      platforms: [
        { platform: "ios", available: false, reason: "Needs a Mac." },
        { platform: "android", available: true },
      ],
      hubInstalled: true,
      agentDeviceInstalled: false,
    },
  ],
  hostStatus: "ready",
  hostStatuses: { local: { status: "ready" } },
  supportsHostRetry: true,
  supportsToolUpdate: true,
  supportsToolInspection: true,
  supportsEasHosts: true,
  supportsSimlockHosts: true,
  ...more,
});

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.show = function show() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function opened(
  given: {
    state?: IDeviceState | null;
    settings?: Record<string, unknown>;
    permissions?: readonly string[];
    commands?: IEffectStubs;
  } = {},
) {
  const sent: Record<string, unknown[]> = { configure: [], list: [], saved: [], asked: [] };
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: "env",
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: {
          authenticated: true,
          permissions: [...(given.permissions ?? AuthAdministrativeClientScopes)],
        },
      }),
      configureDevices: (effect) => {
        sent.configure!.push(effect.Input);
      },
      listDevices: (effect) => {
        sent.list!.push(effect.Input);
      },
      saveSecretSettings: (effect) => {
        sent.saved!.push(effect.Patch);
        return null;
      },
      expoAccount: (effect) => {
        sent.asked!.push(effect.Input);
        return ACCOUNT;
      },
      simlockIdentity: (effect) => {
        sent.asked!.push(effect.Input);
        return {
          Data: {
            gatewayUrl: "https://pool.example:4700",
            signedInAs: "made-up",
            tokenSource: "env",
          },
          Error: null,
        };
      },
      ...given.commands,
    },
    resources: {
      exposes: {
        "Devices/State": { Data: given.state === undefined ? devices() : given.state, Error: null },
      },
    },
  });
  await server.sendConfig(
    configSnapshot([replayProvider()], {
      ...WIRE_SETTINGS,
      enableDeviceSupport: true,
      ...given.settings,
    }),
  );
  await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "devices" });
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <DevicesSettings state={server.environment().Local.DevicesPage!} />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const labelled = <E extends HTMLElement = HTMLButtonElement>(label: string) =>
    document.querySelector<E>(`[aria-label="${label}"]`)!;
  const press = async (element: HTMLElement) => {
    element.click();
    flush();
    await settled();
    flush();
  };
  const choose = async (text: string) => {
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (entry) => entry.textContent.trim() === text,
    );
    await press(item!);
  };
  const add = async (source: string) => {
    await press(
      [...host.querySelectorAll("button")].find((entry) =>
        entry.textContent.includes("Add source"),
      )!,
    );
    await choose(source);
  };
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text)!;
  const type = (label: string, text: string) => {
    const found = [...document.querySelectorAll("dialog label")].find((entry) =>
      entry.textContent.startsWith(label),
    ) as HTMLLabelElement;
    const input = found.control as HTMLInputElement;
    input.focus();
    input.value = text;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    return input;
  };
  return { server, host, sent, labelled, press, choose, add, button, type, unmount: dispose };
}

describe("the Devices page", () => {
  it("follows the device state while it is open", async () => {
    const app = await opened();
    const reads = () =>
      app.server.runtime
        .resources()
        .map((held) => held.key)
        .filter((key) => key.startsWith("Devices/"));
    expect(reads()).toEqual(["Devices/State"]);
    app.unmount();
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(reads()).toEqual([]);
  });

  it("turns agent access off with the hub, and finishes setup when it turns it on", async () => {
    const on = await opened();
    await on.press(on.labelled("Device hub"));
    expect(on.sent.configure).toEqual([{ enabled: false, agentAccessEnabled: false }]);
    on.unmount();
    const off = await opened({ settings: { enableDeviceSupport: false } });
    expect(off.labelled("Agent device access").disabled).toBe(true);
    await off.press(off.labelled("Device hub"));
    expect(off.sent.configure).toEqual([{ enabled: true, onboardingCompleted: true }]);
  });

  it("changes nothing for a session that can't write settings, or before the state arrives", async () => {
    const reader = await opened({
      permissions: ["orchestration:read"],
      settings: { deviceHosts: [MAC] },
    });
    expect(reader.labelled("Device hub").disabled).toBe(true);
    expect(reader.labelled("Edit Mac mini").disabled).toBe(true);
    reader.unmount();
    const early = await opened({ state: null });
    expect(early.labelled("Device hub").disabled).toBe(true);
  });

  it("shows why a host failed, and tries only that one again", async () => {
    const app = await opened({
      settings: { deviceHosts: [MAC] },
      state: devices({
        hostStatuses: {
          local: { status: "ready" },
          mac: { status: "failed", detail: "Connection refused" },
        },
      }),
    });
    expect(app.host.textContent).toContain("Connection refused");
    await app.press(app.button("Retry"));
    expect(app.sent.list).toEqual([{ retryHostId: "mac" }]);
  });
});

describe("an SSH host", () => {
  it("is tested and then saved from the dialog", async () => {
    const app = await opened({
      commands: {
        testDeviceHost: () => ({ kind: "ssh", platforms: [{ platform: "ios", available: true }] }),
      },
    });
    await app.add("Machine over SSH");
    app.type("SSH target", "me@mac");
    expect(app.button("Save host").disabled).toBe(true);
    app.type("Name", "Mac mini");
    await app.press(app.button("Test connection"));
    expect(document.querySelector("dialog")!.textContent).toContain("iOS available");
    app.type("SSH target", "me@other");
    expect(document.querySelector("dialog")!.textContent).toContain("Check access before saving");
    await app.press(app.button("Save host"));
    expect(app.sent.saved).toMatchObject([
      { deviceHosts: [{ kind: "ssh", label: "Mac mini", target: "me@other" }] },
    ]);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("keeps the dialog and says why when the server refuses it", async () => {
    const app = await opened({ commands: { saveSecretSettings: () => "No room" } });
    await app.add("Machine over SSH");
    app.type("Name", "Mac mini");
    app.type("SSH target", "me@mac");
    await app.press(app.button("Save host"));
    expect(document.querySelector("dialog [role=alert]")?.textContent).toBe("No room");
  });

  it("reports a failed test from its row, and can be removed", async () => {
    const app = await opened({
      settings: { deviceHosts: [MAC] },
      commands: {
        testDeviceHost: () => {
          throw serverFailure("Permission denied");
        },
      },
    });
    await app.press(app.labelled("More for Mac mini"));
    await app.choose("Test connection");
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Mac mini: connection check failed", Description: "Permission denied" },
    ]);
    await app.press(app.labelled("More for Mac mini"));
    await app.choose("Remove");
    expect(app.sent.saved).toEqual([{ deviceHosts: [] }]);
  });
});

describe("a host with a token", () => {
  it("keeps the stored token until it is replaced or cleared", async () => {
    const app = await opened({ settings: { easDeviceHosts: [EXPO] } });
    await app.press(app.labelled("Edit Expo Simulators"));
    expect(app.sent.asked).toEqual([{ hostId: "expo" }]);
    expect(document.querySelector("dialog")!.textContent).toContain("Signed in as made-up");
    expect(document.querySelector("dialog")!.innerHTML).not.toContain(STORED);
    await app.press(app.button("Save host"));
    expect(app.sent.saved).toMatchObject([{ easDeviceHosts: [{ accessToken: STORED }] }]);

    await app.press(app.labelled("Edit Expo Simulators"));
    await app.press(app.labelled("Clear Expo access token"));
    expect(document.querySelector("dialog")!.textContent).toContain("Check the Expo account");
    await app.press(app.button("Check account"));
    expect(app.sent.asked!.at(-1)).toEqual({ accessToken: "" });
    await app.press(app.button("Save host"));
    expect(app.sent.saved!.at(-1)).toMatchObject({ easDeviceHosts: [{ accessToken: "" }] });
  });

  it("never reaches the action log", async () => {
    const seen: string[] = [];
    const app = await opened();
    app.server.runtime.on("record", (record) => {
      seen.push(JSON.stringify(record));
    });
    await app.add("Expo Simulators");
    app.type("Expo access token", "made-up-token");
    await app.press(app.button("Check account"));
    expect(app.sent.asked!.at(-1)).toEqual({ accessToken: "made-up-token" });
    await app.press(app.button("Save host"));
    expect(app.sent.saved).toMatchObject([{ easDeviceHosts: [{ accessToken: "made-up-token" }] }]);
    expect(seen.join()).toContain("saveDeviceHosts");
    expect(seen.join()).not.toContain("made-up-token");
    expect(JSON.stringify(app.server.environment())).not.toContain("made-up-token");
  });

  it("starts a Simlock host at the machine's own gateway, and checks a token once it's typed", async () => {
    const app = await opened({ settings: { simlockDeviceHostsEnabled: true } });
    await app.add("Simlock pool (alpha)");
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Using this machine's agent-device token (made-up).");
    const input = app.type("Agent token", "made-up-token");
    expect(app.sent.asked).toEqual([{}]);
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    flush();
    await settled();
    expect(app.sent.asked!.at(-1)).toEqual({
      gatewayUrl: "https://pool.example:4700",
      agentToken: "made-up-token",
    });
  });

  it("shows a Simlock pool only while Labs has it on", async () => {
    const off = await opened({ settings: { simlockDeviceHosts: [POOL] } });
    expect(off.host.textContent).not.toContain("pool.example");
    const on = await opened({
      settings: { simlockDeviceHosts: [POOL], simlockDeviceHostsEnabled: true },
    });
    expect(on.host.textContent).toContain("pool.example:4700 · Up to 2 devices at once");
  });
});
