import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthStandardClientScopes,
  type EnvironmentCloudLinkStateResult,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { AccessSettings } from "./AccessSettings";
import Environment from "./Environment";
import type { IAccess, IAccessList, IClientSession, IPairingLink } from "./Infrastructure/access";
import { serverFailure } from "./Infrastructure/serverError";
import { openView } from "./Settings";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const PAGE = { Kind: "settings", Page: "access" } as const;
const CODE = "made-up-code";

const link = (more: Partial<IPairingLink> = {}): IPairingLink => ({
  Id: "link-1",
  Label: "Tablet",
  Scopes: ["orchestration:read"],
  CreatedAt: "2026-01-01T00:00:00.000Z",
  ExpiresAt: "2999-01-01T00:00:00.000Z",
  ...more,
});

const client = (id: string, more: Partial<IClientSession> = {}): IClientSession => ({
  Id: id,
  Subject: "paired",
  Scopes: ["orchestration:read", "filesystem:read"],
  Client: { label: id, deviceType: "desktop", os: "Windows", browser: "Chrome" },
  IssuedAt: "2026-01-01T00:00:00.000Z",
  LastConnectedAt: null,
  Connected: false,
  Current: false,
  ...more,
});

const access = (more: Partial<IAccess> = {}): IAccess => ({
  Links: [link()],
  Clients: [client("Laptop"), client("Here", { Current: true, Connected: true })],
  Requests: [],
  Devices: [],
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
    list?: IAccessList;
    connect?: Partial<EnvironmentCloudLinkStateResult>;
    permissions?: readonly string[];
    settings?: Record<string, unknown>;
    commands?: IEffectStubs;
  } = {},
) {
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
      ...given.commands,
    },
    resources: {
      exposes: {
        "Access/List": given.list ?? { Data: access(), Error: null },
        "Access/Connect": {
          Data: { linked: false, ...given.connect },
          Error: null,
          Pending: false,
        },
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()], { ...WIRE_SETTINGS, ...given.settings });
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      auth: { policy: "loopback-browser" },
      environment: {
        serverVersion: "1.2.3",
        platform: { os: "windows" },
        capabilities: { previewTunnelSetting: true },
      },
    },
  } as unknown as typeof snapshot);
  await server.runtime.dispatch(openView, server.envId(), PAGE);
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <AccessSettings state={server.environment().Local.AccessPage!} />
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
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const buttons = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].filter(
      (found) => found.textContent.trim() === text,
    );
  const row = (title: string) =>
    [...host.querySelectorAll("h3")]
      .find((found) => found.textContent === title)!
      .closest<HTMLElement>(".px-4")!;
  const unfold = () =>
    press(
      [...host.querySelectorAll<HTMLElement>("button")].find((found) =>
        found.textContent.startsWith("Authorized clients"),
      ),
    );
  const reads = () =>
    server.runtime
      .resources()
      .map((held) => held.key)
      .filter((key) => key.startsWith("Access/"));
  return { server, host, press, buttons, row, unfold, reads, unmount: dispose };
}

const cloudClient = client("Phone", { Subject: "cloud-connect" });

describe("the Sharing & access page", () => {
  it("reads while it is open and closes with it", async () => {
    const app = await opened();
    expect(app.reads()).toEqual(["Access/List", "Access/Connect"]);
    app.unmount();
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(app.reads()).toEqual([]);
  });

  it("makes neither read, and shows no clients, for a session without the permissions", async () => {
    const app = await opened({ permissions: ["orchestration:read"] });
    expect(app.reads()).toEqual([]);
    expect(app.host.textContent).not.toContain("Authorized clients");
  });

  it("lets a session that can only write make links, without reading the list", async () => {
    const app = await opened({ permissions: ["access:write"] });
    await app.unfold();
    expect(app.reads()).toEqual([]);
    expect(app.host.textContent).toContain("cannot view authorized clients");
    expect(app.buttons("Create link")).toHaveLength(1);
  });
});

describe("authorized clients", () => {
  it("mark this device, which has no Revoke, and list it first", async () => {
    const app = await opened();
    await app.unfold();
    expect(app.row("Here").textContent).toContain("This device");
    expect(app.buttons("Revoke", app.row("Here"))).toEqual([]);
    expect([...app.host.querySelectorAll("h3")].map((title) => title.textContent)).toEqual(
      expect.arrayContaining(["Tablet", "Here", "Laptop"]),
    );
    expect(
      app.row("Here").compareDocumentPosition(app.row("Laptop")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("revoke a link and a client by their own requests", async () => {
    const changes: unknown[] = [];
    const app = await opened({
      commands: { changeAccess: ({ Change, Id }) => void changes.push([Change, Id]) },
    });
    await app.unfold();
    await app.press(app.buttons("Revoke", app.row("Tablet"))[0]);
    await app.press(app.buttons("Revoke", app.row("Laptop"))[0]);
    expect(changes).toEqual([
      ["revoke-link", "link-1"],
      ["revoke-client", "Laptop"],
    ]);
  });

  it("say so when a revoke fails, and offer it again", async () => {
    const app = await opened({
      commands: {
        changeAccess: () => {
          throw serverFailure("Not allowed.");
        },
      },
    });
    await app.unfold();
    await app.press(app.buttons("Revoke", app.row("Laptop"))[0]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not revoke client access", Description: "Not allowed." },
    ]);
    expect(app.buttons("Revoke", app.row("Laptop"))[0]!.disabled).toBe(false);
  });

  it("say how many others were revoked", async () => {
    const app = await opened({ commands: { revokeOthers: () => 3 } });
    await app.press(app.buttons("Revoke others")[0]);
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Revoked 3 clients" }]);
  });

  it("show a failed read", async () => {
    const app = await opened({ list: { Data: null, Error: "The stream was refused." } });
    await app.unfold();
    expect(app.host.textContent).toContain("The stream was refused.");
  });
});

describe("a T3 Connect client", () => {
  const settings = { requireConnectDeviceApproval: false };
  const list = { Data: access({ Clients: [cloudClient] }), Error: null };

  it("is revoked only after approval for new devices is turned on", async () => {
    const calls: unknown[] = [];
    const app = await opened({
      list,
      settings,
      commands: {
        updateServerSettings: ({ Patch }) => void calls.push(Patch),
        changeAccess: ({ Change, Id }) => void calls.push([Change, Id]),
      },
    });
    await app.unfold();
    await app.press(app.buttons("Revoke", app.row("Phone"))[0]);
    expect(calls).toEqual([]);
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Revoke Phone?");
    await app.press(app.buttons("Revoke", dialog)[0]);
    expect(calls).toEqual([{ requireConnectDeviceApproval: true }, ["revoke-client", "Phone"]]);
  });

  it("keeps its access when the setting isn't saved", async () => {
    const changes: unknown[] = [];
    const app = await opened({
      list,
      settings,
      commands: {
        updateServerSettings: () => {
          throw serverFailure("Read-only");
        },
        changeAccess: (input) => void changes.push(input),
      },
    });
    await app.unfold();
    await app.press(app.buttons("Revoke", app.row("Phone"))[0]);
    const dialog = document.querySelector("dialog")!;
    await app.press(app.buttons("Revoke", dialog)[0]);
    expect(changes).toEqual([]);
    expect(dialog.querySelector("[role=alert]")!.textContent).toContain("nothing was revoked");
  });

  it("is revoked at once while approval is on", async () => {
    const changes: unknown[] = [];
    const app = await opened({
      list,
      settings: { requireConnectDeviceApproval: true },
      commands: { changeAccess: ({ Id }) => void changes.push(Id) },
    });
    await app.unfold();
    await app.press(app.buttons("Revoke", app.row("Phone"))[0]);
    expect(changes).toEqual(["Phone"]);
  });

  it("waiting for approval is approved or denied by its request", async () => {
    const changes: unknown[] = [];
    const app = await opened({
      list: {
        Data: access({ Requests: [{ Id: "request-1", Code: "AB-12", Client: null }] }),
        Error: null,
      },
      commands: { changeAccess: ({ Change, Id }) => void changes.push([Change, Id]) },
    });
    expect(app.host.textContent).toContain("AB-12");
    await app.press(app.buttons("Deny")[0]);
    await app.press(app.buttons("Approve")[0]);
    expect(changes).toEqual([
      ["deny-device", "request-1"],
      ["approve-device", "request-1"],
    ]);
  });
});

describe("creating a pairing link", () => {
  it("grants only what this session may pass on, and keeps the code out of main state", async () => {
    const asked: unknown[] = [];
    const permissions = ["access:read", "access:write", "orchestration:read", "terminal:read"];
    const app = await opened({
      permissions,
      commands: {
        createPairingLink: ({ Label, Scopes }) => {
          asked.push([Label, Scopes]);
          return { Data: { Id: "link-1", Credential: CODE }, Error: null };
        },
      },
    });
    await app.press(app.buttons("Create link")[0]);
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelectorAll("[role=checkbox], input[type=checkbox]")).toHaveLength(
      permissions.length,
    );
    const input = dialog.querySelector("input:not([type=checkbox])") as HTMLInputElement;
    input.value = " Kitchen ";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    await app.press(app.buttons("Create link", dialog)[0]);
    expect(asked).toEqual([
      ["Kitchen", AuthStandardClientScopes.filter((scope) => permissions.includes(scope))],
    ]);
    expect(app.buttons("Copy code")).toHaveLength(1);
    expect(JSON.stringify(app.server.environment())).not.toContain(CODE);
  });

  it("opens the new link's QR code where another device can reach this address", async () => {
    vi.stubGlobal("location", new URL("https://pc.example.test/?settings=access"));
    const app = await opened({
      commands: {
        createPairingLink: () => ({ Data: { Id: "link-1", Credential: CODE }, Error: null }),
      },
    });
    await app.press(app.buttons("Create link")[0]);
    await app.press(app.buttons("Create link", document.querySelector("dialog")!)[0]);
    expect(app.host.querySelector("svg[role=img]")).not.toBeNull();
    expect(app.host.querySelector("code")!.textContent).toContain("https://pc.example.test/pair");
    await app.press(app.buttons("Share")[0]);
    expect(app.host.querySelector("svg[role=img]")).toBeNull();
  });

  it("shows a refusal in the dialog", async () => {
    const app = await opened({
      commands: { createPairingLink: () => ({ Data: null, Error: "Too many links." }) },
    });
    await app.press(app.buttons("Create link")[0]);
    const dialog = document.querySelector("dialog")!;
    await app.press(app.buttons("Create link", dialog)[0]);
    expect(dialog.querySelector("[role=alert]")!.textContent).toContain("Too many links.");
    expect(app.buttons("Create link", dialog)[0]!.disabled).toBe(false);
  });
});

describe("the T3 Connect rows", () => {
  const onOff = (host: HTMLElement, label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);

  it("show what the server has, with only the approval setting left to change here", async () => {
    const patches: unknown[] = [];
    const app = await opened({
      connect: { linked: true, managedTunnelActive: true, tunnelHostname: "a.example.test" },
      settings: { requireConnectDeviceApproval: false },
      commands: { updateServerSettings: ({ Patch }) => void patches.push(Patch) },
    });
    expect(onOff(app.host, "Enable T3 Connect")!.disabled).toBe(true);
    expect(app.host.textContent).toContain("https://a.example.test/mcp");
    await app.press(onOff(app.host, "Require approval for new T3 Connect devices"));
    expect(patches).toEqual([{ requireConnectDeviceApproval: true }]);
  });

  it("show only the first while the environment isn't linked", async () => {
    const app = await opened();
    expect(onOff(app.host, "Enable T3 Connect")).not.toBeNull();
    expect(app.host.textContent).not.toContain("Publish agent activity");
    expect(app.host.textContent).not.toContain("Require approval for new devices");
  });
});
