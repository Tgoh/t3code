import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { installDevHook } from "./devHook";
import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openView } from "./Settings";
import { SettingsView } from "./SettingsView";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const http = (url = "https://docs.example/mcp") => ({
  enabled: true,
  transport: { type: "http", url, headers: [] },
});
const local = {
  enabled: true,
  transport: { type: "stdio", command: "made-up-server", args: ["--fast"], env: [] },
};
const row = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  summary: `https://${name}.example/mcp`,
  signIn: "no-sign-in",
  ...more,
});
const localRow = row("files", { summary: "made-up-server --fast", unavailable: "runs-locally" });
const APPROVAL = { projectId: "p1", instanceId: "codex", server: "t3-code", tool: "open_browser" };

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
    servers?: unknown[];
    settings?: Record<string, unknown>;
    config?: Record<string, unknown>;
    provider?: Record<string, unknown>;
    without?: readonly string[];
    commands?: IEffectStubs;
  } = {},
) {
  const patches: unknown[] = [];
  const asked: { Kind: string; Input: unknown }[] = [];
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
          permissions: AuthAdministrativeClientScopes.filter(
            (scope) => given.without?.includes(scope) !== true,
          ),
        },
      }),
      listMcpServers: (effect) => {
        asked.push({ Kind: "list", Input: effect.ProjectId });
        return { enabled: true, servers: (given.servers ?? []) as never };
      },
      signOutMcpServer: (effect) => {
        asked.push({ Kind: "sign-out", Input: [effect.Server, effect.ProjectId, effect.Removing] });
      },
      updateServerSettings: (effect) => {
        patches.push(effect.Patch);
        return {};
      },
      ...given.commands,
    },
  });
  const configure = async (settings: Record<string, unknown> = {}) => {
    const snapshot = configSnapshot([{ ...replayProvider(), ...given.provider }], {
      ...WIRE_SETTINGS,
      mcpGatewayEnabled: true,
      ...given.settings,
      ...settings,
    });
    await server.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, ...given.config },
    } as unknown as typeof snapshot);
    await settled();
    flush();
  };
  await configure();
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "p1", title: "One", workspaceRoot: "/made-up/one" }],
      threads: [],
    },
  } as unknown as IWireShellItem);
  await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "tools" });
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SettingsView page="tools" />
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
  await settled();
  flush();
  const labelled = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  const button = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text);
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const text = () => host.querySelector("[data-settings-page-scroll]")!.textContent;
  const toasts = () =>
    server.takeToasts().map((shown) => [shown.Title, shown.Description].filter(Boolean).join(": "));
  /** Opens the tools that are always allowed. */
  const unfold = () =>
    press(
      [...host.querySelectorAll("button")].find((entry) =>
        entry.textContent.includes("always allowed"),
      ),
    );
  const field = (label: string) =>
    [...document.querySelectorAll("dialog label")]
      .find((entry) => entry.textContent.startsWith(label))!
      .querySelector<HTMLInputElement>("input, textarea")!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
  };
  const dialog = () => document.querySelector("dialog");
  return {
    server,
    host,
    patches,
    asked,
    toasts,
    configure,
    labelled,
    button,
    press,
    unfold,
    text,
    field,
    type,
    dialog,
  };
}

const SERVERS = { mcpServers: { docs: http(), files: local } };
const ROWS = [row("docs", { signIn: "signed-in" }), localRow];

describe("the MCP servers list", () => {
  it("groups the servers by sign-in, and says what each one's state means", async () => {
    const app = await opened({
      settings: { mcpServers: { ...SERVERS.mcpServers, gone: http(), tickets: http() } },
      servers: [
        ...ROWS,
        row("gone", { signIn: "unreachable" }),
        row("tickets", { signIn: "signed-out" }),
      ],
    });
    expect([...app.host.querySelectorAll("h3")].map((entry) => entry.textContent)).toEqual([
      "Signed in",
      "Needs sign-in",
      "Other servers",
    ]);
    expect(app.text()).toContain("made-up-server --fast");
    expect(app.text()).toContain("Unreachable");
    const before = app.asked.length;
    await app.press(app.labelled("Check gone again"));
    expect(app.asked.slice(before)).toEqual([{ Kind: "list", Input: null }]);
  });

  it("checks again only when a setting that decides the list changes", async () => {
    const app = await opened({ settings: SERVERS, servers: ROWS });
    expect(app.asked).toEqual([{ Kind: "list", Input: null }]);
    await app.configure({ reviewGuidesEnabled: true });
    expect(app.asked).toHaveLength(1);
    await app.configure({ mcpServers: { files: local } });
    expect(app.asked).toHaveLength(2);
  });

  it("signs out before removing a server at an address, and keeps it if that fails", async () => {
    let fails = true;
    const app = await opened({
      settings: SERVERS,
      servers: ROWS,
      commands: {
        signOutMcpServer: () => {
          if (fails) throw serverFailure("Not now.");
        },
      },
    });
    await app.press(app.labelled("Remove docs from T3 Code"));
    const dialog = () => document.querySelector("dialog")!;
    expect(dialog().textContent).toContain("signs out unless another configuration uses");
    await app.press(app.button("Remove", dialog()));
    expect(app.patches).toEqual([]);
    expect(app.toasts()).toEqual(["Couldn't remove docs: Not now."]);
    fails = false;
    await app.press(app.labelled("Remove docs from T3 Code"));
    await app.press(app.button("Remove", dialog()));
    expect(app.patches).toEqual([{ mcpServers: { docs: null } }]);
    expect(app.toasts()).toEqual(["Removed docs"]);
  });

  it("removes a command server without signing out, and signs out without removing", async () => {
    const app = await opened({ settings: SERVERS, servers: ROWS });
    await app.press(app.labelled("Remove files from T3 Code"));
    await app.press(app.button("Remove", document.querySelector("dialog")!));
    expect(app.patches).toEqual([{ mcpServers: { files: null } }]);
    await app.press(app.labelled("Sign out of docs"));
    expect(app.asked).toEqual([
      { Kind: "list", Input: null },
      { Kind: "sign-out", Input: ["docs", null, false] },
      { Kind: "list", Input: null },
    ]);
    expect(app.patches).toHaveLength(1);
  });

  it("turns a server back on, and starts one with every Claude session", async () => {
    const off = { ...local, enabled: false };
    const app = await opened({
      settings: { mcpServers: { files: off, shell: local } },
      servers: [
        { ...localRow, unavailable: "turned-off" },
        { ...localRow, name: "shell" },
      ],
    });
    await app.press(app.labelled("Turn files back on for agents in T3 Code"));
    // The server that's on is listed first.
    await app.press(app.host.querySelector<HTMLElement>("[role=switch]"));
    expect(app.patches).toEqual([
      { mcpServers: { files: { ...off, enabled: true } } },
      { setMcpServerEager: { name: "shell", eager: true } },
    ]);
  });

  it("shows a project's own servers, and removes one from that project alone", async () => {
    const app = await opened({
      settings: { projectSettingsOverrides: { p1: { mcpServers: { files: local } } } },
      commands: {
        listMcpServers: (effect) =>
          (effect.ProjectId === null
            ? { enabled: true, servers: [] }
            : { enabled: true, projectId: "p1", servers: [localRow] }) as never,
      },
    });
    expect(app.text()).toContain("Servers in One");
    expect(app.text()).toContain("No MCP servers");
    await app.press(app.labelled("Remove files from T3 Code"));
    expect(document.querySelector("dialog")!.textContent).toContain("/made-up/one");
    await app.press(app.button("Remove", document.querySelector("dialog")!));
    expect(app.patches).toEqual([{ removeProjectMcpServer: { projectId: "p1", name: "files" } }]);
  });

  it("says why the check failed, and tries again", async () => {
    let fails = true;
    const app = await opened({
      commands: {
        listMcpServers: () => {
          if (fails) throw serverFailure("Socket closed.");
          return { enabled: true, servers: [] };
        },
      },
    });
    expect(app.text()).toContain("Couldn't check your MCP servers");
    expect(app.text()).toContain("Socket closed.");
    fails = false;
    await app.press(app.button("Try again"));
    expect(app.text()).toContain("No MCP servers");
  });
});

const PAGE = "https://sign-in.example/approve?state=MADE-UP-STATE";
const LANDED = "http://localhost:1/callback?code=MADE-UP-CODE";
const HEADER = "Bearer MADE-UP-KEY";

describe("adding an MCP server", () => {
  it("saves it, then signs in, with its secrets in no state or log", async () => {
    let added = false;
    const saved: unknown[] = [];
    const completed: string[] = [];
    const app = await opened({
      commands: {
        listMcpServers: () =>
          ({
            enabled: true,
            servers: added ? [row("tickets", { signIn: "signed-out" })] : [],
          }) as never,
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          added = true;
          return null;
        },
        startMcpSignIn: () => ({ Data: PAGE, Error: null }),
        completeMcpSignIn: (effect) => {
          completed.push(effect.CallbackUrl);
          return completed.length === 1 ? "That code has expired." : null;
        },
      },
    });
    installDevHook(app.server.runtime);
    await app.press(app.button("Add server"));
    const add = () => app.button("Add server", app.dialog()!);
    await app.press(app.button("URL", app.dialog()!));
    app.type(app.field("Name"), "Tickets");
    await app.press(add());
    expect(app.dialog()!.textContent).toContain("Use lowercase letters");
    app.type(app.field("Name"), "tickets");
    app.type(app.field("URL"), "https://tickets.example/mcp");
    await app.press(app.button("Add header"));
    app.type(app.labelled("Header name") as unknown as HTMLInputElement, "Authorization");
    await app.press(add());
    expect(app.dialog()!.textContent).toContain("Enter a value, or remove it.");
    const value = app.labelled("Value of header Authorization") as unknown as HTMLInputElement;
    expect(value.hasAttribute("data-broadcast-field")).toBe(true);
    app.type(value, HEADER);
    expect(saved).toEqual([]);
    await app.press(add());
    expect(saved).toEqual([
      {
        mcpServers: {
          tickets: {
            enabled: true,
            transport: {
              type: "http",
              url: "https://tickets.example/mcp",
              headers: [{ name: "Authorization", value: HEADER, sensitive: true }],
            },
          },
        },
      },
    ]);
    expect(app.dialog()!.textContent).toContain("Sign in to tickets");
    expect(app.dialog()!.querySelector("a")!.href).toBe(PAGE);
    const landed = app.field("Address of the page");
    expect(landed.hasAttribute("data-broadcast-field")).toBe(true);
    app.type(landed, ` ${LANDED} `);
    await app.press(app.button("Finish sign-in"));
    expect(app.dialog()!.textContent).toContain("That code has expired.");
    await app.press(app.button("Finish sign-in"));
    expect(completed).toEqual([LANDED, LANDED]);
    expect(app.dialog()).toBeNull();

    const hook = (window as unknown as { __treflex: { state(): unknown; log(): object[] } })
      .__treflex;
    const log = JSON.stringify(hook.log());
    expect(log).toContain("saveServer");
    expect(log).toContain("completeSignIn");
    const toasts = app.toasts();
    expect(toasts).toEqual(["Added tickets", "Signed in to tickets"]);
    for (const secret of ["MADE-UP-KEY", "MADE-UP-STATE", "MADE-UP-CODE"]) {
      expect(log).not.toContain(secret);
      expect(JSON.stringify(hook.state())).not.toContain(secret);
    }
  });

  it("asks for the sign-in page again after a failure", async () => {
    let fails = true;
    const app = await opened({
      settings: { mcpServers: { docs: http() } },
      servers: [row("docs", { signIn: "signed-out" })],
      commands: {
        startMcpSignIn: () =>
          fails ? { Data: null, Error: "No answer." } : { Data: PAGE, Error: null },
      },
    });
    await app.press(app.labelled("Sign in to docs"));
    expect(app.dialog()!.textContent).toContain("No answer.");
    fails = false;
    await app.press(app.button("Try again"));
    expect(app.dialog()!.querySelector("a")!.href).toBe(PAGE);
    expect(app.dialog()!.textContent).not.toContain("No answer.");
  });
});

describe("editing an MCP server", () => {
  const keyed = {
    enabled: true,
    transport: {
      type: "http",
      url: "https://docs.example/mcp",
      headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
    },
  };
  const address = "https://moved.example/mcp";

  it("signs out before leaving an address, and saves nothing if that fails", async () => {
    let refusal: string | null = "Not now.";
    const saved: unknown[] = [];
    const app = await opened({
      settings: { mcpServers: { docs: keyed } },
      servers: [row("docs", { signIn: "signed-in" })],
      commands: {
        signOutMcpServer: () => {
          if (refusal !== null) throw serverFailure(refusal);
        },
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    await app.press(app.labelled("Edit docs"));
    app.type(app.field("URL"), address);
    await app.press(app.button("Save"));
    expect(app.dialog()!.textContent).toContain("Not now.");
    expect(saved).toEqual([]);
    refusal = null;
    await app.press(app.button("Save"));
    // The header's saved value was never shown, so the server is asked to keep it.
    expect(saved).toEqual([
      { mcpServers: { docs: { enabled: true, transport: { ...keyed.transport, url: address } } } },
    ]);
    expect(app.toasts()).toEqual(["Saved docs"]);
    expect(app.dialog()).toBeNull();
  });

  it("moves a renamed header's saved secret, and keeps a typed client secret out of every record", async () => {
    const saved: unknown[] = [];
    const app = await opened({
      settings: { mcpServers: { docs: keyed } },
      servers: [row("docs")],
      commands: {
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    const records: string[] = [];
    app.server.runtime.on("record", (record) => {
      records.push(JSON.stringify(record));
    });
    await app.press(app.labelled("Edit docs"));
    app.type(app.labelled("Header name") as unknown as HTMLInputElement, "X-Key");
    await app.press(app.button("Manual"));
    app.type(app.field("Client ID"), "made-up-client");
    const secret = app.field("Client secret");
    expect(secret.hasAttribute("data-broadcast-field")).toBe(true);
    app.type(secret, "MADE-UP-CLIENT-SECRET");
    await app.press(app.button("Save"));
    expect(saved).toEqual([
      {
        mcpServers: {
          docs: {
            enabled: true,
            transport: {
              ...keyed.transport,
              headers: [
                {
                  ...keyed.transport.headers[0],
                  name: "X-Key",
                  storedAs: { server: "docs", variable: "Authorization" },
                },
              ],
              oauth: {
                clientId: "made-up-client",
                clientSecret: { value: "MADE-UP-CLIENT-SECRET", sensitive: true },
              },
            },
          },
        },
      },
    ]);
    expect(records.join("\n")).toContain("saveServer");
    expect(records.join("\n")).not.toContain("MADE-UP-CLIENT-SECRET");
  });

  it("never adds back a server that was removed meanwhile", async () => {
    const saved: unknown[] = [];
    let signedOut = () => {};
    const signOut = new Promise<void>((resolve) => (signedOut = resolve));
    const app = await opened({
      settings: { mcpServers: { docs: keyed } },
      servers: [row("docs", { signIn: "signed-in" })],
      commands: {
        signOutMcpServer: () => signOut,
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    await app.press(app.labelled("Edit docs"));
    app.type(app.field("URL"), address);
    await app.press(app.button("Save"));
    await app.configure({ mcpServers: {} });
    signedOut();
    await settled();
    await app.configure({ mcpServers: { docs: keyed } });
    expect(app.dialog()!.textContent).toContain("This MCP server no longer exists.");
    expect(app.button("Save")!.disabled).toBe(true);
    expect(saved).toEqual([]);
  });
});

describe("who may change MCP servers", () => {
  it("only shows them to a session that can't manage providers", async () => {
    const app = await opened({
      settings: SERVERS,
      servers: ROWS,
      without: [AuthProvidersManageScope],
      provider: { mcpStartupFailures: [failure()] },
    });
    expect(app.text()).toContain("docs");
    expect(app.labelled("Remove docs from T3 Code")).toBeNull();
    expect(app.labelled("Sign out of docs")).toBeNull();
    expect(app.text()).not.toContain("Needs attention");
  });

  it("lets a session that can't write settings sign out, but not remove or revoke", async () => {
    const app = await opened({
      settings: { ...SERVERS, codexMcpToolApprovals: [APPROVAL] },
      servers: ROWS,
      without: [AuthSettingsWriteScope],
    });
    expect(app.text()).toContain("lacks permission to change settings");
    expect(app.labelled("Remove docs from T3 Code")!.disabled).toBe(true);
    expect(app.labelled("Sign out of docs")!.disabled).toBe(false);
    await app.unfold();
    expect(app.button("Reset all")!.disabled).toBe(true);
  });

  it("keeps a server an administrator's policy locks", async () => {
    const app = await opened({
      settings: SERVERS,
      servers: ROWS,
      config: {
        managedPolicy: { organization: "Acme", lockedSettings: ["mcpServers.docs"] },
      },
    });
    expect(app.labelled("Remove docs from T3 Code")!.disabled).toBe(true);
    expect(app.labelled("Remove files from T3 Code")!.disabled).toBe(false);
    expect(app.labelled("Managed by Acme.")).not.toBeNull();
  });
});

const failure = (more: Record<string, unknown> = {}) => ({
  name: "docs",
  definedBy: "agent",
  projectId: null,
  canDisable: true,
  ...more,
});

describe("servers that need attention", () => {
  it("turns an agent's own server off rather than removing it, and links the thread to sign in from", async () => {
    const app = await opened({
      provider: {
        displayName: "Claude",
        mcpStartupFailures: [
          failure(),
          failure({
            name: "tickets",
            canDisable: false,
            signIn: { threadId: "t1", providerThreadId: "pt1" },
          }),
        ],
      },
    });
    expect(app.text()).toContain("Failed to start in Claude");
    expect(app.text()).toContain("Claude needs a sign-in");
    expect(app.labelled("Remove tickets from T3 Code")).toBeNull();
    await app.press(app.labelled("Remove docs from T3 Code"));
    expect(document.querySelector("dialog")!.textContent).toContain(
      "The original config stays in place.",
    );
    await app.press(app.button("Remove", document.querySelector("dialog")!));
    expect(app.patches).toEqual([{ setAgentMcpServerOff: { name: "docs", off: true } }]);
  });

  it("signs in through the session that asked, with the page and code in no record", async () => {
    let page: string | null = PAGE;
    const completed: unknown[] = [];
    const app = await opened({
      provider: {
        mcpStartupFailures: [
          failure({ name: "tickets", signIn: { threadId: "t1", providerThreadId: "pt1" } }),
        ],
      },
      commands: {
        startSessionMcpSignIn: () => ({ Data: { Url: page, SignedInAt: null }, Error: null }),
        completeSessionMcpSignIn: (effect) => {
          completed.push([
            effect.ThreadId,
            effect.ProviderThreadId,
            effect.Server,
            effect.CallbackUrl,
          ]);
          return completed.length === 1
            ? { Data: null, Error: "That code has expired." }
            : { Data: "2026-01-01T00:00:00.000Z", Error: null };
        },
      },
    });
    const records: string[] = [];
    app.server.runtime.on("record", (record) => {
      records.push(JSON.stringify(record));
    });
    await app.press(app.labelled("Sign in to tickets"));
    expect(app.dialog()!.querySelector("a")!.href).toBe(PAGE);
    app.type(app.field("Address of the page"), LANDED);
    await app.press(app.button("Finish sign-in"));
    expect(app.dialog()!.textContent).toContain("That code has expired.");
    const checks = app.asked.length;
    await app.press(app.button("Finish sign-in"));
    expect(completed.at(-1)).toEqual(["t1", "pt1", "tickets", LANDED]);
    expect(app.dialog()).toBeNull();
    expect(app.asked).toHaveLength(checks + 1);
    page = null;
    await app.press(app.labelled("Sign in to tickets"));
    expect(app.dialog()).toBeNull();
    expect(app.toasts()).toEqual(["Signed in to tickets", "Signed in to tickets"]);
    expect(records.join("\n")).toContain("completeSessionSignIn");
    for (const secret of ["MADE-UP-STATE", "MADE-UP-CODE"]) {
      expect(records.join("\n")).not.toContain(secret);
    }
  });
});

const source = (agent: string, driver: string, more: Record<string, unknown> = {}) => ({
  agent,
  driver,
  file: `~/.${driver}/made-up.json`,
  ...more,
});
const agentServer = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  transport: { type: "http", url: `https://${name}.example/mcp`, headers: [] },
  valuesToEnter: [],
  dropped: [],
  sources: [source("Claude", "claudeAgent")],
  ...more,
});
const WEATHER = agentServer("Weather Feed", {
  transport: {
    type: "stdio",
    command: "made-up-weather",
    args: [],
    env: [{ name: "WEATHER_KEY", value: "", sensitive: true }],
  },
  valuesToEnter: ["WEATHER_KEY"],
  dropped: ["cwd"],
  sources: [source("Claude", "claudeAgent"), source("Codex", "codex")],
});

describe("the servers found in the agents' configs", () => {
  const found = (servers: unknown[]): IEffectStubs => ({
    listAgentMcpServers: () => ({ Data: servers as never, Error: null }),
  });

  it("adds one under a name T3 accepts, once its left-out value is entered", async () => {
    const saved: unknown[] = [];
    const app = await opened({
      commands: {
        ...found([WEATHER]),
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    installDevHook(app.server.runtime);
    await app.press(app.labelled("Add Weather Feed to T3 Code"));
    expect(app.field("Name").value).toBe("weather-feed");
    const add = () => app.button("Add server", app.dialog()!);
    await app.press(add());
    expect(saved).toEqual([]);
    const value = app.labelled("Value of WEATHER_KEY") as unknown as HTMLInputElement;
    app.type(value, "MADE-UP-KEY");
    await app.press(add());
    expect(saved).toEqual([
      {
        mcpServers: {
          "weather-feed": {
            enabled: true,
            transport: {
              type: "stdio",
              command: "made-up-weather",
              args: [],
              env: [{ name: "WEATHER_KEY", value: "MADE-UP-KEY", sensitive: true }],
            },
          },
        },
      },
    ]);
    expect(app.dialog()).toBeNull();
    const hook = (window as unknown as { __treflex: { state(): unknown; log(): object[] } })
      .__treflex;
    expect(JSON.stringify([hook.state(), hook.log()])).not.toContain("MADE-UP-KEY");
  });

  it("says which are added, unsupported or off, and turns one back on", async () => {
    const feed = {
      ...agentServer("feed", { unsupported: "sse" }),
      transport: undefined,
    };
    const app = await opened({
      settings: { ...SERVERS, disabledAgentMcpServers: ["notes", "plugin-server"] },
      commands: found([agentServer("docs"), feed, agentServer("notes")]),
    });
    expect(app.labelled("Add docs to T3 Code")).toBeNull();
    expect(app.labelled("Add feed to T3 Code")).toBeNull();
    expect(app.text()).toContain("Added");
    expect(app.text()).toContain("SSE transport");
    await app.press(app.labelled("Turn notes back on for agents in T3 Code"));
    expect(app.patches).toEqual([{ disabledAgentMcpServers: ["plugin-server"] }]);
    const config = configSnapshot([]).config as unknown as { environment: object };
    const current = await opened({
      settings: { disabledAgentMcpServers: ["plugin-server"] },
      config: {
        environment: { ...config.environment, capabilities: { agentMcpServerUpdates: true } },
      },
    });
    await current.press(
      current.host.querySelector<HTMLElement>(
        '[aria-label="Turn plugin-server back on for agents in T3 Code"]',
      ),
    );
    expect(current.patches).toEqual([
      { setAgentMcpServerOff: { name: "plugin-server", off: false } },
    ]);
  });

  it("reads them once, only for a session that manages providers, and tries again after a failure", async () => {
    let reads = 0;
    const commands: IEffectStubs = {
      listAgentMcpServers: () => {
        reads += 1;
        if (reads === 1) return { Data: null, Error: "Socket closed." };
        const keyed = agentServer("Keyed", {
          transport: {
            type: "stdio",
            command: "made-up-keyed",
            args: ["--api-key", "MADE-UP-ARGUMENT"],
            env: [],
          },
        });
        return { Data: [WEATHER, keyed] as never, Error: null };
      },
    };
    const barred = await opened({ commands, without: [AuthProvidersManageScope] });
    expect(barred.text()).not.toContain("Found in your agents");
    expect(reads).toBe(0);
    const app = await opened({ commands });
    expect(app.host.textContent).toContain("Couldn't read your agents' configs");
    await app.configure({ mcpServers: { docs: http() } });
    expect(reads).toBe(1);
    expect(app.host.textContent).toContain("Socket closed.");
    const records: string[] = [];
    app.server.runtime.on("record", (record) => {
      records.push(JSON.stringify(record));
    });
    await app.press(app.button("Try again", app.host));
    expect(app.host.textContent).toContain("Weather Feed");
    // An argument comes as the agent's config has it, so it may hold a key.
    expect(app.host.textContent).toContain("MADE-UP-ARGUMENT");
    await app.press(app.labelled("Add Keyed to T3 Code"));
    expect(app.dialog()).not.toBeNull();
    expect(records.join("\n")).toContain("readAgentServers");
    expect(records.join("\n")).not.toContain("MADE-UP-ARGUMENT");
    installDevHook(app.server.runtime);
    const hook = (window as unknown as { __treflex: { state(): unknown } }).__treflex;
    expect(JSON.stringify(hook.state())).not.toContain("MADE-UP-ARGUMENT");
  });

  it("keeps what an administrator's policy locks", async () => {
    const app = await opened({
      settings: { disabledAgentMcpServers: ["notes"] },
      config: {
        managedPolicy: {
          organization: "Acme",
          lockedSettings: ["mcpServers", "disabledAgentMcpServers"],
        },
      },
      commands: found([WEATHER, agentServer("notes")]),
    });
    expect(app.labelled("Add Weather Feed to T3 Code")!.disabled).toBe(true);
    expect(app.labelled("Turn notes back on for agents in T3 Code")!.disabled).toBe(true);
  });
});

describe("tools always allowed", () => {
  it("are revoked one at a time or together", async () => {
    const second = { ...APPROVAL, tool: "render_page" };
    const app = await opened({ settings: { codexMcpToolApprovals: [APPROVAL, second] } });
    expect(app.text()).toContain("2 always allowed");
    await app.unfold();
    await app.press(app.labelled("Revoke approval for render_page · One · Codex"));
    await app.press(app.button("Reset all"));
    expect(app.patches).toEqual([
      { revokeCodexMcpToolApprovals: [second] },
      { revokeCodexMcpToolApprovals: [APPROVAL, second] },
    ]);
  });
});

describe("the Tools page in the nav", () => {
  it("shows only where there's something to manage", async () => {
    const listed = async (settings: Record<string, unknown>) => {
      const { host } = await opened({ settings });
      return [...host.querySelectorAll("nav button")].some(
        (entry) => entry.textContent.trim() === "Tools",
      );
    };
    expect(await listed({})).toBe(true);
    expect(await listed({ mcpGatewayEnabled: false })).toBe(false);
    expect(await listed({ mcpGatewayEnabled: false, ...SERVERS })).toBe(true);
  });
});
