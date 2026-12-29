import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import { createSignal, flush, Show } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { PRESS_GUARD_MS } from "./ChildThreadApprovals";
import Environment from "./Environment";
import { NoticeSignIns } from "./McpSignInNotice";
import OpenThread from "./OpenThread";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";
import { commandItem, emptyProjection, localRow, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";
import { TimelineRow } from "./TimelineRows";

const PAGE = "https://sign-in.example/approve?state=MADE-UP-STATE";
const LANDED = "http://localhost:1/callback?code=MADE-UP-CODE";
const RAISED = "2026-01-01T10:00:00.000Z";
const TICKETS = {
  enabled: true,
  transport: { type: "http", url: "https://tickets.example/mcp", headers: [] },
};

let now = 0;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  Element.prototype.getAnimations = () => [];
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
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

async function shown(given: {
  server: string;
  requested?: true;
  settings?: Record<string, unknown>;
  without?: readonly string[];
  commands?: IEffectStubs;
}) {
  const patches: unknown[] = [];
  const server = await connect({
    commands: {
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
      updateServerSettings: (effect) => {
        patches.push(effect.Patch);
        return {};
      },
      startSessionMcpSignIn: () => ({ Data: { Url: PAGE, SignedInAt: null }, Error: null }),
      ...given.commands,
    },
  });
  const configure = async (settings: Record<string, unknown> = {}) => {
    await server.sendConfig(
      configSnapshot([replayProvider()], {
        ...WIRE_SETTINGS,
        dismissedMcpSignIns: ["other"],
        ...given.settings,
        ...settings,
      }),
    );
    await settled();
    flush();
  };
  await configure();
  await server.open();
  let sequence = 0;
  const raise = async (at: string) => {
    const item = {
      ...commandItem("notice", "run-1", 1),
      type: "system_notice",
      providerThreadId: "pt1",
      message: `Sign in to ${given.server} in T3 Code for the agent to use it.`,
      mcpSignIn: {
        server: given.server,
        ...(given.requested === undefined ? {} : { requested: given.requested }),
      },
      updatedAt: at,
    };
    sequence += 1;
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          turnItems: [item],
          visibleTurnItems: [localRow(item as never, 0)],
        } as never,
        sequence,
      ),
    );
    flush();
  };
  await raise(RAISED);
  await server.sendThread({ kind: "synchronized" });
  const host = document.body.appendChild(document.createElement("div"));
  const [mounted, setMounted] = createSignal(true);
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <NoticeSignIns>
                <div class="messages-timeline-scroll">
                  <Show when={mounted()}>
                    <TimelineRow id="notice" meta={false} />
                  </Show>
                </div>
              </NoticeSignIns>
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const settle = async () => {
    flush();
    await settled();
    flush();
  };
  await settle();
  const buttons = () =>
    [...host.querySelectorAll("button")]
      .filter((entry) => entry.closest("dialog") === null && !entry.hasAttribute("aria-expanded"))
      .map((entry) => entry.textContent.trim());
  const press = async (text: string, after = PRESS_GUARD_MS) => {
    now += after;
    [...document.querySelectorAll("button")]
      .find((entry) => entry.textContent.trim() === text)!
      .click();
    await settle();
  };
  const finish = async () => {
    const field = document.querySelector<HTMLInputElement>("dialog input")!;
    field.value = LANDED;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    await press("Finish sign-in");
  };
  const unmountRow = async () => {
    setMounted(false);
    await settle();
  };
  return { server, host, patches, configure, raise, buttons, press, finish, unmountRow };
}

describe("a notice that an MCP server needs a sign-in", () => {
  it("signs in through the thread, and asks again after a newer notice", async () => {
    const completed: unknown[] = [];
    const app = await shown({
      server: "tickets",
      settings: { mcpServers: { tickets: TICKETS } },
      commands: {
        completeSessionMcpSignIn: (effect) => {
          completed.push([effect.ProviderThreadId, effect.Server, effect.CallbackUrl]);
          return { Data: "2026-01-01T10:05:00.000Z", Error: null };
        },
      },
    });
    const records: string[] = [];
    app.server.runtime.on("record", (record) => {
      records.push(JSON.stringify(record));
    });
    await app.press("Sign in");
    expect(document.querySelector("dialog a")!.getAttribute("href")).toBe(PAGE);
    await app.finish();
    expect(completed).toEqual([["pt1", "tickets", LANDED]]);
    expect(document.querySelector("dialog")).toBeNull();
    expect(app.host.textContent).toContain("Signed in");
    expect(app.buttons()).toEqual([]);
    expect(records.join("\n")).toContain("completeSessionSignIn");
    expect(records.join("\n")).not.toMatch(/MADE-UP-(STATE|CODE)/);
    await app.raise("2026-01-01T11:00:00.000Z");
    expect(app.buttons()).toEqual(["Sign in", "Don't ask again"]);
  });

  it("stops asking for a server T3 gives agents, and turns an agent's own one off", async () => {
    const given = await shown({
      server: "tickets",
      settings: { mcpServers: { tickets: TICKETS } },
    });
    await given.press("Don't ask again");
    expect(given.patches).toEqual([{ dismissedMcpSignIns: ["other", "tickets"] }]);
    await given.configure({ dismissedMcpSignIns: ["other", "tickets"] });
    expect(given.buttons()).toEqual(["Sign in"]);
  });

  it("turns an agent's own server off, unless its name has a dot", async () => {
    const own = await shown({ server: "notes", settings: { disabledAgentMcpServers: ["old"] } });
    expect(own.buttons()).toEqual(["Sign in", "Turn off"]);
    await own.press("Sign in to notes in T3 Code for the agent to use it.");
    expect(own.host.querySelector("[aria-expanded]")!.getAttribute("aria-expanded")).toBe("true");
    await own.press("Turn off");
    expect(own.patches).toEqual([{ disabledAgentMcpServers: ["old", "notes"] }]);
    await own.configure({ disabledAgentMcpServers: ["old", "notes"] });
    expect(own.host.textContent).toContain("Turned off");
    expect(own.buttons()).toEqual([]);
    expect((await shown({ server: "notes.v2" })).buttons()).toEqual(["Sign in", "Don't ask again"]);
  });

  it("ignores a press on a settings button that has just appeared or moved", async () => {
    let top = 100;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ top, height: 24 }) as DOMRect,
    );
    const app = await shown({ server: "notes", settings: { disabledAgentMcpServers: [] } });
    const scrolled = () =>
      app.host.querySelector(".messages-timeline-scroll")!.dispatchEvent(new Event("scroll"));
    await app.press("Turn off", PRESS_GUARD_MS - 1);
    expect(app.patches, "just appeared").toEqual([]);
    top = 160;
    scrolled();
    await app.press("Turn off", 1);
    expect(app.patches, "just moved").toEqual([]);
    top = 165;
    now += PRESS_GUARD_MS - 1;
    scrolled();
    await app.press("Turn off", 0);
    expect(app.patches, "still under the pointer").toEqual([
      { disabledAgentMcpServers: ["notes"] },
    ]);
  });

  it("keeps the sign-in open, and finishes it, when the notice's row unmounts", async () => {
    const completed: string[] = [];
    const app = await shown({
      server: "tickets",
      commands: {
        completeSessionMcpSignIn: (effect) => {
          completed.push(effect.CallbackUrl);
          return { Data: "2026-01-01T10:05:00.000Z", Error: null };
        },
      },
    });
    await app.press("Sign in");
    await app.raise("2026-01-01T10:01:00.000Z");
    await app.unmountRow();
    expect(app.buttons()).toEqual([]);
    await app.finish();
    expect(completed).toEqual([LANDED]);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("offers only what the session may do", async () => {
    const reader = await shown({ server: "notes", without: [AuthSettingsWriteScope] });
    expect(reader.buttons()).toEqual(["Sign in"]);
    const barred = await shown({ server: "notes", without: [AuthProvidersManageScope] });
    expect(barred.host.textContent).toContain("Sign in to notes in T3 Code");
    expect(barred.buttons()).toEqual([]);
  });
});

describe("the card for a server an agent just added", () => {
  const listed = (signIn: string): IEffectStubs => ({
    listMcpServers: () =>
      ({
        enabled: true,
        servers: [{ name: "tickets", summary: "https://tickets.example/mcp", signIn }],
      }) as never,
  });

  it("shows the server's address, and settles into a row once signed in", async () => {
    const app = await shown({
      server: "tickets",
      requested: true,
      commands: {
        ...listed("signed-out"),
        completeSessionMcpSignIn: () => ({ Data: "2026-01-01T10:05:00.000Z", Error: null }),
      },
    });
    expect(app.host.textContent).toContain("https://tickets.example/mcp");
    await app.press("Sign in");
    await app.finish();
    expect(app.host.textContent).toBe("Signed in to tickets");
  });

  it("is already settled when T3 holds a sign-in, or when the session can't sign in", async () => {
    const held = await shown({
      server: "tickets",
      requested: true,
      commands: listed("signed-in"),
    });
    expect(held.host.textContent).toBe("Signed in to tickets");
    const barred = await shown({
      server: "tickets",
      requested: true,
      commands: listed("signed-out"),
      without: [AuthProvidersManageScope],
    });
    expect(barred.host.textContent).toBe("tickets needs a sign-in in T3 Code");
  });
});
