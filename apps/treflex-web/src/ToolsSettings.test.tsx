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
  return { host, patches, asked, toasts, configure, labelled, button, press, unfold, text };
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
