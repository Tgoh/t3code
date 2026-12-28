import { ORCHESTRATION_V2_WS_METHODS, WS_METHODS } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ENVIRONMENT_ID,
  type IFakeResource,
  sessionSwap,
  startResource,
} from "../testing/sessionSwap";
import { browserSessions } from "./browserSessions";
import { reportActivityImpl } from "./clientActivityImpl";
import { commandOutput } from "./commandOutput";
import { deviceHub } from "./devicesImpl";
import { localServers } from "./localServers";
import { projectClones } from "./projectClones";
import { SERVER_CONFIG_OPT_INS } from "./serverConfigEvents";
import { serverConfigStream } from "./serverConfigStream";
import { shellStream } from "./shellStream";
import { terminalList } from "./terminalList";
import { terminalSession } from "./terminalSession";
import { threadStream } from "./threadStream";
import { vcsStatus } from "./vcsStatus";
import { workflowRuns } from "./workflowsImpl";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);

const xterm = vi.hoisted(() => ({
  writes: [] as string[],
  onWrite: () => {},
  room: { cols: 80, rows: 24 },
  grid: () => ({ cols: 0, rows: 0 }),
  type: (_data: string) => {},
  /** Parses a device status query, answering with `data` as the real emulator does. */
  answer: (_data: string) => {},
}));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    proposeDimensions() {
      return xterm.room;
    }
  },
}));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    onDidChangeResults() {}
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    cols = 80;
    rows = 24;
    element: unknown = undefined;
    parser = {
      registerCsiHandler(id: { prefix?: string; final: string }, handler: () => boolean) {
        if (id.final !== "n" || id.prefix !== undefined) return;
        xterm.answer = (data) => {
          handler();
          xterm.type(data);
        };
      },
      registerOscHandler() {},
      registerDcsHandler() {},
    };
    constructor() {
      xterm.grid = () => ({ cols: this.cols, rows: this.rows });
    }
    loadAddon() {}
    onData(listener: (data: string) => void) {
      xterm.type = listener;
    }
    resize(cols: number, rows: number) {
      this.cols = cols;
      this.rows = rows;
    }
    attachCustomKeyEventHandler() {}
    registerLinkProvider() {}
    open(element: unknown) {
      this.element = element;
    }
    focus() {}
    reset() {}
    hasSelection() {
      return false;
    }
    dispose() {}
    write(data: string, done?: () => void) {
      xterm.writes.push(data);
      done?.();
      xterm.onWrite();
    }
  },
}));

interface ICase {
  name: string;
  tag: string;
  start: (context: never) => unknown;
  event: (marker: string) => unknown;
  input?: unknown;
  /** What the resource has passed on so far, one entry per event. */
  delivered: (resource: IFakeResource) => unknown[];
}

const items = (resource: IFakeResource) =>
  resource.messages.filter((message) => typeof message === "object" && "Item" in message!);
const updates = (resource: IFakeResource) =>
  resource.messages.filter((message) => typeof message === "object" && "Update" in message!);
const values = (resource: IFakeResource) => resource.values;

const keybindingsUpdated = (marker: string) => ({
  version: 1,
  type: "keybindingsUpdated",
  payload: { keybindings: [], issues: [{ kind: "keybindings.malformed-config", message: marker }] },
});

const CASES: ICase[] = [
  {
    name: "shellStream",
    tag: ORCHESTRATION_V2_WS_METHODS.subscribeShell,
    start: (r) => shellStream({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: () => ({ kind: "synchronized" }),
    delivered: items,
  },
  {
    name: "threadStream",
    tag: ORCHESTRATION_V2_WS_METHODS.subscribeThread,
    start: (r) => threadStream({ EnvironmentId: ENVIRONMENT_ID, ThreadId: "thread-1" }, r),
    event: () => ({ kind: "synchronized" }),
    delivered: items,
  },
  {
    name: "serverConfigStream",
    tag: WS_METHODS.subscribeServerConfig,
    start: (r) => serverConfigStream({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: keybindingsUpdated,
    input: SERVER_CONFIG_OPT_INS,
    delivered: items,
  },
  {
    name: "vcsStatus",
    tag: WS_METHODS.subscribeVcsStatus,
    start: (r) => vcsStatus({ EnvironmentId: ENVIRONMENT_ID, Cwd: "/repo" }, r),
    event: (marker) => ({
      _tag: "snapshot",
      local: {
        isRepo: true,
        refName: marker,
        workingTree: { files: [], insertions: 0, deletions: 0 },
      },
      remote: null,
    }),
    delivered: values,
  },
  {
    name: "projectClones",
    tag: WS_METHODS.subscribeProjectClones,
    start: (r) => projectClones({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: (marker) => [{ id: marker }],
    delivered: values,
  },
  {
    name: "localServers",
    tag: WS_METHODS.subscribeDiscoveredLocalServers,
    start: (r) => localServers({ EnvironmentId: ENVIRONMENT_ID, ConfiguredUrls: [] }, r),
    event: (marker) => ({ servers: [{ processName: marker }] }),
    delivered: values,
  },
  {
    name: "browserSessions",
    tag: WS_METHODS.subscribePreviewEvents,
    start: (r) => browserSessions({ EnvironmentId: ENVIRONMENT_ID, ThreadId: "thread-1" }, r),
    event: (marker) => ({ type: "closed", threadId: "thread-1", tabId: marker }),
    delivered: (resource) =>
      items(resource).filter((message) => "Event" in (message as { Item: object }).Item),
  },
  {
    name: "terminalList",
    tag: WS_METHODS.subscribeTerminalMetadata,
    start: (r) => terminalList({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: (marker) => ({ type: "snapshot", managerId: marker, terminals: [] }),
    delivered: items,
  },
  {
    name: "commandOutput",
    tag: ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput,
    start: (r) =>
      commandOutput(
        {
          EnvironmentId: ENVIRONMENT_ID,
          ThreadId: "thread-1",
          ItemId: "item-1",
        },
        r,
      ),
    event: (marker) => ({ kind: "replace", text: marker, truncated: false, running: true }),
    delivered: values,
  },
  {
    name: "workflowRuns",
    tag: WS_METHODS.workflowsSubscribe,
    start: (r) => workflowRuns({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: (marker) => ({ workflows: [{ name: marker }], runs: [], questions: [] }),
    input: { changes: true },
    delivered: updates,
  },
  {
    name: "deviceHub",
    tag: WS_METHODS.subscribeDeviceState,
    start: (r) => deviceHub({ EnvironmentId: ENVIRONMENT_ID }, r),
    event: (marker) => ({ hosts: [{ label: marker }], devices: [] }),
    delivered: (resource) =>
      resource.messages.filter((message) => typeof message === "object" && "State" in message!),
  },
];

describe("a session swap", () => {
  it.each(CASES)("moves $name onto the new session", async (test) => {
    const sessions = sessionSwap();
    const resource = startResource(test.start);
    const delivered = () => test.delivered(resource).length;
    try {
      const first = sessions.current;
      const input = await first.opened(test.tag);
      if (test.input !== undefined) expect(input).toEqual(test.input);
      first.push(test.tag, test.event("first"));
      await resource.until(() => delivered() === 1);

      const second = sessions.swap();
      const reopened = await second.opened(test.tag);
      if (test.input !== undefined) expect(reopened).toEqual(test.input);
      await first.ended(test.tag);
      second.push(test.tag, test.event("second"));
      await resource.until(() => delivered() === 2);
      expect(JSON.stringify(test.delivered(resource)[1])).not.toContain("first");
    } finally {
      resource.close();
    }
  });

  it("lists the browser tabs again from the new session", async () => {
    const sessions = sessionSwap();
    const resource = startResource((r) =>
      browserSessions({ EnvironmentId: ENVIRONMENT_ID, ThreadId: "thread-1" }, r),
    );
    try {
      await sessions.current.opened(WS_METHODS.previewList);
      expect(await sessions.swap().opened(WS_METHODS.previewList)).toEqual({
        threadId: "thread-1",
      });
    } finally {
      resource.close();
    }
  });

  /** A terminal resource with its emulator mounted in a pane of `xterm.room`. */
  const mountedTerminal = async (Adopted: boolean) => {
    vi.stubGlobal("document", {
      createElement: () => ({ style: {}, remove() {} }),
      body: { append() {} },
      documentElement: {},
    });
    vi.stubGlobal("getComputedStyle", () => ({ color: "", getPropertyValue: () => "" }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    xterm.writes.length = 0;
    const resource = startResource((r) =>
      terminalSession(
        {
          EnvironmentId: ENVIRONMENT_ID,
          ThreadId: "thread-1",
          TerminalId: "default",
          Cwd: "/repo",
          WorktreePath: null,
          ProjectRoot: "/repo",
          Adopted,
        },
        r,
      ),
    );
    xterm.onWrite = resource.changed;
    await resource.until(() => resource.values.length > 0);
    (resource.values[0] as { mount(element: unknown, options: object): void }).mount(
      {},
      { focus: false },
    );
    return resource;
  };

  it("draws a shared shell at its own size, and still tells the server what this pane fits", async () => {
    const sessions = sessionSwap();
    xterm.room = { cols: 120, rows: 40 };
    const resource = await mountedTerminal(true);
    try {
      const session = sessions.current;
      const input = await session.opened(WS_METHODS.terminalAttach);
      expect(input).toMatchObject({ resume: true, cols: 120, rows: 40 });
      expect(input).not.toHaveProperty("restartIfNotRunning");
      const seen = async (event: object) => {
        session.push(WS_METHODS.terminalAttach, event);
        session.push(WS_METHODS.terminalAttach, { type: "output", data: "seen" });
        await resource.until(() => xterm.writes.includes("seen"));
        xterm.writes.length = 0;
        return xterm.grid();
      };
      const snapshot = { history: "", status: "running", cols: 60, rows: 50 };
      expect(await seen({ type: "snapshot", snapshot })).toEqual({ cols: 60, rows: 40 });
      expect(await seen({ type: "activity", cols: 120, rows: 40 })).toEqual({
        cols: 120,
        rows: 40,
      });
      expect(session.requests(WS_METHODS.terminalResize)).toEqual([]);
    } finally {
      xterm.room = { cols: 80, rows: 24 };
      resource.close();
      vi.unstubAllGlobals();
    }
  });

  it("marks the emulator's own answers apart from what the person types", async () => {
    const sessions = sessionSwap();
    const resource = await mountedTerminal(false);
    try {
      const session = sessions.current;
      await session.opened(WS_METHODS.terminalAttach);
      xterm.type("l");
      xterm.answer("\x1b[1;1R");
      await Promise.resolve();
      xterm.type("s");
      xterm.type("\r");
      await vi.waitFor(() => expect(session.requests(WS_METHODS.terminalWrite)).toHaveLength(3));
      expect(session.requests(WS_METHODS.terminalWrite)).toEqual([
        { threadId: "thread-1", terminalId: "default", data: "l" },
        { threadId: "thread-1", terminalId: "default", data: "\x1b[1;1R", reply: true },
        { threadId: "thread-1", terminalId: "default", data: "s\r" },
      ]);
    } finally {
      resource.close();
      vi.unstubAllGlobals();
    }
  });

  it("reattaches the terminal to the new session, resuming the same shell", async () => {
    const sessions = sessionSwap();
    const resource = await mountedTerminal(false);
    try {
      const first = sessions.current;
      expect(await first.opened(WS_METHODS.terminalAttach)).toMatchObject({
        restartIfNotRunning: true,
      });
      first.push(WS_METHODS.terminalAttach, { type: "output", data: "first" });
      await resource.until(() => xterm.writes.includes("first"));

      const second = sessions.swap();
      expect(await second.opened(WS_METHODS.terminalAttach)).toMatchObject({ resume: true });
      await first.ended(WS_METHODS.terminalAttach);
      second.push(WS_METHODS.terminalAttach, { type: "output", data: "second" });
      await resource.until(() => xterm.writes.includes("second"));
    } finally {
      resource.close();
      vi.unstubAllGlobals();
    }
  });

  it("sends the next activity report on the new session", async () => {
    const sessions = sessionSwap();
    const report = () =>
      reportActivityImpl.fn({
        $Type: "reportActivity",
        EnvironmentId: ENVIRONMENT_ID,
        Visible: true,
        Focused: true,
        RecentlyInteracted: false,
        Scopes: [{ type: "provider-status" }],
      });
    const first = sessions.current;
    await report();
    const second = sessions.swap();
    await report();
    expect(first.requests(WS_METHODS.serverReportClientActivity)).toHaveLength(1);
    expect(second.requests(WS_METHODS.serverReportClientActivity)).toHaveLength(1);
    expect(second.requests(WS_METHODS.serverReportClientActivity)[0]).toMatchObject({
      ttlMs: 120_000,
    });

    sessions.setPhase("backoff");
    await report();
    expect(second.requests(WS_METHODS.serverReportClientActivity)).toHaveLength(1);
  });
});
