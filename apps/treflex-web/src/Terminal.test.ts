import {
  DEFAULT_CLIENT_SETTINGS,
  type KeybindingCommand,
  type TerminalSummary,
} from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { closeThread, newThread, panelShortcuts, selectThread } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { readRememberedTerminal } from "./Infrastructure/terminalMemory";
import type { ITerminalStatus } from "./Infrastructure/terminalSession";
import type { IWireShellItem, IWireThreadItem } from "./Infrastructure/wire";
import { surfaceId, terminalOf } from "./RightPanel";
import { openView, writeSetting } from "./Settings";
import { runPanelShortcut } from "./shortcuts";
import {
  activateShell,
  addTerminal,
  closeTerminal,
  cycleShell,
  endShell,
  openTerminal,
  restartShell,
  setTerminalHeight,
  shellLabel,
} from "./Terminal";
import {
  closeSurfaces,
  openTerminalTab,
  runReplyCommand,
  runScript,
  showSurface,
  toggleRightPanel,
} from "./ThreadSession";
import { connect, ENV, type ITestServer } from "./testing/server";
import { emptyProjection, event, snapshotOf, THREAD_ID } from "./testing/threadFixture";

describe("the terminal", () => {
  const withProject = async (server: ITestServer, worktree: string | null) => {
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/root", scripts: [] }],
        threads: [],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const projection = emptyProjection();
    await server.sendThread(
      snapshotOf(
        {
          ...projection,
          thread: { ...projection.thread, projectId: "p-1", worktreePath: worktree },
        } as never,
        1,
      ),
    );
  };
  const panel = (server: ITestServer, threadId = THREAD_ID) =>
    server.environment().Local.ThreadSessions[threadId]!.Terminal;
  const attached = (server: ITestServer) =>
    server.runtime
      .resources()
      .filter((row) => row.key === "Terminal/Session")
      .map((row) => row.params as unknown as { ThreadId: string; TerminalId: string; Cwd: string });

  it("starts in the worktree the thread gains, and a shell the server runs keeps its folder", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    expect(attached(server)).toMatchObject([{ Cwd: "/root" }, { Cwd: "/root" }]);
    await server.sendTerminals(listed("manager-1", summary("term-1", { cwd: "/root" })));
    await server.runtime.dispatch(closeTerminal, server.terminalId());
    await withProject(server, "/root/wt");
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(attached(server)).toMatchObject([
      { TerminalId: "term-1", Cwd: "/root" },
      { TerminalId: "term-2", Cwd: "/root/wt", WorktreePath: "/root/wt" },
    ]);
    await server.runtime.dispatch(restartShell, server.terminalShellId("term-1"));
    expect(attached(server)).toContainEqual(
      expect.objectContaining({ TerminalId: "term-1", Cwd: "/root/wt" }),
    );
  });

  it("hiding detaches and keeps the terminal id, and asks the server to end nothing", async () => {
    const closes: unknown[] = [];
    const server = await connect({
      commands: {
        closeTerminal: (effect: unknown) => {
          closes.push(effect);
        },
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(panel(server).Open).toBe(true);
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.runtime.dispatch(closeTerminal, server.terminalId());
    expect(panel(server)).toMatchObject({
      Open: false,
      Layout: { TerminalIds: ["term-1", "term-2"] },
    });
    expect(attached(server)).toEqual([]);
    expect(closes).toEqual([]);
    expect(server.terminals.get(THREAD_ID)).toMatchObject({ Open: false });
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1", "term-2"]);
  });

  it("opens new tabs and splits beside the active shell, each with its own shell", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.runtime.dispatch(addTerminal, server.terminalId(), "vertical");
    expect(panel(server).Layout).toEqual({
      TerminalIds: ["term-1", "term-2", "term-3"],
      Groups: [
        { Id: "group-term-1", TerminalIds: ["term-1"], SplitDirection: "horizontal" },
        { Id: "group-term-2", TerminalIds: ["term-2", "term-3"], SplitDirection: "vertical" },
      ],
      ActiveTerminalId: "term-3",
      ActiveGroupId: "group-term-2",
    });
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1", "term-2", "term-3"]);
    expect(panel(server).Shells["term-3"]).toMatchObject({ FocusOnMount: true });
    await server.runtime.dispatch(activateShell, server.terminalId(), "term-1", false);
    expect(server.terminals.get(THREAD_ID)).toMatchObject({
      Open: true,
      Layout: { ActiveTerminalId: "term-1", ActiveGroupId: "group-term-1" },
      Launches: { "term-1": { Cwd: "/root" }, "term-3": { Cwd: "/root" } },
    });
  });

  it("ending a shell tells the server and closes its tab; the last one hides the drawer", async () => {
    const closes: Array<{ TerminalId: string }> = [];
    const server = await connect({
      commands: {
        closeTerminal: (effect: { TerminalId: string }) => void closes.push(effect),
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), "horizontal");
    await server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
    await settled();
    expect(panel(server)).toMatchObject({
      Open: true,
      Layout: { TerminalIds: ["term-1"], ActiveTerminalId: "term-1" },
    });
    expect(Object.keys(panel(server).Shells)).toEqual(["term-1"]);
    expect(panel(server).Shells["term-1"]).toMatchObject({ FocusOnMount: true });
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1"]);
    await server.runtime.dispatch(endShell, server.terminalShellId("term-1"));
    await settled();
    expect(closes.map((close) => close.TerminalId)).toEqual(["term-2", "term-1"]);
    expect(panel(server).Open).toBe(false);
    expect(attached(server)).toEqual([]);
    expect(server.terminals.size).toBe(0);
  });

  it("a closed shell's tab goes at once, its id waits for the server, and a refusal brings it back", async () => {
    const asked: { resolve: () => void; reject: (failure: unknown) => void }[] = [];
    const server = await connect({
      commands: {
        closeTerminal: () =>
          new Promise<void>((resolve, reject) => void asked.push({ resolve, reject })),
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.sendTerminals(listed("manager-1", summary("term-1"), summary("term-2")));
    const ids = () => panel(server).Layout.TerminalIds;

    await server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
    expect(ids()).toEqual(["term-1"]);
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    await server.sendTerminals({ type: "upsert", terminal: summary("term-2") });
    expect(ids()).toEqual(["term-1"]);
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    expect(ids()).toEqual(["term-1", "term-3"]);
    asked[0]!.resolve();
    await settled();

    await server.sendTerminals({ type: "upsert", terminal: summary("term-3") });
    await server.runtime.dispatch(endShell, server.terminalShellId("term-3"));
    expect(ids()).toEqual(["term-1"]);
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    asked[1]!.reject(serverFailure("server said no"));
    await settled();
    expect(ids()).toEqual(["term-1", "term-3"]);
    expect(server.takeToasts()).toMatchObject([
      { Title: "Unable to close terminal", Description: "server said no" },
    ]);
  });

  it("a new font setting reaches the open shells, and ones opened after it", async () => {
    const server = await connect({
      commands: {
        storedClientSettings: () => DEFAULT_CLIENT_SETTINGS,
        storeClientSettings: () => {},
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { fontSizeTerminal: 16 },
    });
    await settled();
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { fontFamilyTerminal: "Fira Code" },
    });
    await settled();
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    expect(server.device.Fonts).toEqual([
      { Family: "", Size: 12 },
      { Family: "", Size: 16 },
      { Family: "Fira Code", Size: 16 },
      { Family: "Fira Code", Size: 16 },
    ]);
  });

  it("restarts an exited shell in its own tab", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    const shellId = server.terminalShellId();
    await fireResource(server.runtime, shellId, "Terminal/Session", {
      Status: "exited",
      Error: "gone",
    });
    const before = server.runtime.resources().find((row) => row.key === "Terminal/Session");
    await server.runtime.dispatch(restartShell, shellId);
    const after = server.runtime.resources().find((row) => row.key === "Terminal/Session");
    expect(panel(server).Shells["term-1"]).toMatchObject({ Status: null, FocusOnMount: true });
    expect(panel(server).Shells["term-1"]!.Error).toBeUndefined();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  it("keeps the drawer's height per thread", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(setTerminalHeight, server.terminalId(), 412.4);
    expect(panel(server).Height).toBe(412);
    expect(server.terminals.get(THREAD_ID)).toMatchObject({ Height: 412 });
  });

  it("detaches while another thread is selected, and a return or a reload reattaches", async () => {
    const launch = { Cwd: "/root", WorktreePath: null, ProjectRoot: "/root" };
    const server = await connect();
    // A launch stored before tabs comes back as one open shell.
    const held = readRememberedTerminal(launch)!;
    server.terminals.set("a", {
      ...held,
      Height: 360,
      Layout: { ...held.Layout, TerminalIds: ["term-1", "term-2", "term-9"] },
      Launches: { ...held.Launches, "term-2": launch },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await settled();
    expect(attached(server).map((row) => [row.ThreadId, row.TerminalId])).toEqual([
      ["a", "term-1"],
      ["a", "term-2"],
    ]);
    expect(panel(server, "a")).toMatchObject({ Open: true, Height: 360 });
    expect(panel(server, "a").Shells["term-1"]!.FocusOnMount).toBe(false);
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    await settled();
    expect(attached(server)).toEqual([]);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await settled();
    expect(attached(server)).toHaveLength(2);
  });

  it("deleting the thread disposes the attachment and forgets the launch", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(server.terminals.has(THREAD_ID)).toBe(true);
    const gone = server.disposed(server.sessionId());
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("thread.deleted", {}),
    } as IWireThreadItem);
    await gone;
    expect(attached(server)).toEqual([]);
    await settled();
    expect(server.terminals.has(THREAD_ID)).toBe(false);
  });

  it("shows what the shell reports, and forgets it when the thread closes", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    const shellId = server.terminalShellId();
    const deliver = (message: { Status: ITerminalStatus; Error: string | null }) =>
      fireResource(server.runtime, shellId, "Terminal/Session", message);
    const shell = () => panel(server).Shells["term-1"]!;
    await deliver({ Status: "running", Error: null });
    expect(shell().Status).toBe("running");
    await deliver({ Status: "exited", Error: null });
    expect(shell().Status).toBe("exited");
    await server.runtime.dispatch(closeThread, server.envId(), THREAD_ID);
    await settled();
    expect(shell().Status).toBeNull();
  });

  it("holds its attachment in the shell's own plain fields", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    const shellId = server.terminalShellId();
    await fireResource(server.runtime, shellId, "Terminal/Session", {
      Status: "running",
      Error: "lost a line",
    });
    expect(JSON.parse(JSON.stringify(panel(server).Shells["term-1"]))).toEqual({
      $Id: shellId,
      EnvironmentId: ENV,
      ThreadId: THREAD_ID,
      TerminalId: "term-1",
      Launch: { Cwd: "/root", WorktreePath: null, ProjectRoot: "/root" },
      Error: "lost a line",
      Status: "running",
      FocusOnMount: true,
    });
  });

  const summary = (terminalId: string, more: Partial<TerminalSummary> = {}): TerminalSummary => ({
    threadId: THREAD_ID,
    terminalId,
    cwd: "/root/agent",
    worktreePath: null,
    status: "running",
    pid: 1,
    exitCode: null,
    exitSignal: null,
    hasRunningSubprocess: false,
    label: terminalId.replace("term-", "Terminal "),
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...more,
  });
  const listed = (managerId: string, ...terminals: TerminalSummary[]) =>
    ({ type: "snapshot", managerId, terminals }) as const;

  it("gives a shell another client opened a tab, without starting it again", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.sendTerminals({ type: "upsert", terminal: summary("term-1") });
    await server.sendTerminals({ type: "upsert", terminal: summary("term-2") });
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-9", { threadId: "other" }),
    });
    expect(panel(server).Layout).toMatchObject({
      TerminalIds: ["term-1", "term-2"],
      ActiveTerminalId: "term-1",
    });
    expect(attached(server)).toMatchObject([
      { TerminalId: "term-1", Cwd: "/root", Adopted: false },
      { TerminalId: "term-2", Cwd: "/root/agent", ProjectRoot: "/root", Adopted: true },
    ]);
    await server.runtime.dispatch(restartShell, server.terminalShellId("term-2"));
    expect(attached(server).find((row) => row.TerminalId === "term-2")).toMatchObject({
      Adopted: false,
    });
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-1" });
    expect(panel(server).Layout).toMatchObject({
      TerminalIds: ["term-2"],
      ActiveTerminalId: "term-2",
    });
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    expect(panel(server)).toMatchObject({ Open: false, Shells: {} });
    expect(attached(server)).toEqual([]);
  });

  it("opens onto the shells the thread already has, and starts one only when it has none", async () => {
    const server = await connect();
    await server.sendTerminals(listed("manager-1", summary("term-1")));
    await server.open();
    await withProject(server, null);
    await settled();
    expect(panel(server)).toMatchObject({ Open: false, Layout: { TerminalIds: ["term-1"] } });
    expect(attached(server)).toEqual([]);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(attached(server)).toMatchObject([{ TerminalId: "term-1", Adopted: true }]);
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-2"]);
  });

  it("keeps its tabs over a server restart, and drops those closed while it was away", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.sendTerminals(listed("manager-1", summary("term-1"), summary("term-2")));
    await server.sendTerminals(listed("manager-2"));
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-2"]);
    await server.sendTerminals(listed("manager-2", summary("term-1"), summary("term-2")));
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-2"]);
    await server.open();
    await settled();
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1"]);
    expect(server.terminals.get(THREAD_ID)).toMatchObject({
      Observed: { SnapshotId: "manager-2", TerminalIds: ["term-1"] },
    });
  });

  it("a shell ended here stays gone while the server still lists it, and its id can come back", async () => {
    const server = await connect({ commands: { closeTerminal: () => {} } });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.sendTerminals(listed("manager-1", summary("term-1"), summary("term-2")));
    await server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
    await settled();
    await server.sendTerminals({ type: "upsert", terminal: summary("term-3") });
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-3"]);
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    await server.sendTerminals({ type: "upsert", terminal: summary("term-2") });
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-3", "term-2"]);
  });

  it("ends cleanly when the server drops the shell from its list before it answers", async () => {
    let server!: ITestServer;
    let answer!: () => void;
    server = await connect({
      commands: {
        closeTerminal: () => new Promise<void>((resolve) => (answer = resolve)),
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.sendTerminals({ type: "upsert", terminal: summary("term-1") });
    const ending = server.runtime.dispatch(endShell, server.terminalShellId());
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-1" });
    answer();
    await ending;
    await settled();
    expect(panel(server)).toMatchObject({ Open: false, Shells: {} });
    expect(server.takeFailures()).toEqual([]);
  });

  it("names a new shell apart from ones the server hasn't listed yet", async () => {
    const server = await connect({ terminals: null });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    const [own] = panel(server).Layout.TerminalIds;
    expect(own).toMatch(/^term-1-./);
    await server.sendTerminals(listed("manager-1", summary("term-1")));
    expect(panel(server).Layout).toMatchObject({
      TerminalIds: [own, "term-1"],
      ActiveTerminalId: own,
    });
  });

  it("the previous and next commands move through the tabs and wrap, taking focus", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), "horizontal");
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    const step = async (direction: "previous" | "next") => {
      await server.runtime.dispatch(cycleShell, server.terminalId(), direction);
      const { Layout, Shells } = panel(server);
      expect(Object.values(Shells).filter((shell) => shell.FocusOnMount)).toEqual([
        Shells[Layout.ActiveTerminalId],
      ]);
      return Layout.ActiveTerminalId;
    };
    expect(await step("next")).toBe("term-1");
    expect(await step("next")).toBe("term-2");
    expect(await step("previous")).toBe("term-1");
    expect(await step("previous")).toBe("term-3");
  });

  it("names a tab after the process it runs", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    const label = () => server.runtime.select(shellLabel, panel(server).Shells["term-1"]!);
    expect(label()).toBe("Terminal 1");
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-1", { hasRunningSubprocess: true, label: "vite" }),
    });
    expect(label()).toBe("vite");
    await server.sendTerminals({ type: "upsert", terminal: summary("term-1") });
    expect(label()).toBe("Terminal 1");
  });

  it("another client's changes to the tabs never take the keyboard", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    await server.sendTerminals(listed("manager-1", summary("term-1"), summary("term-2")));
    const focuses = server.device.ShellFocuses;
    await server.sendTerminals({ type: "upsert", terminal: summary("term-3") });
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-2", { hasRunningSubprocess: true, label: "vite" }),
    });
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
    const { Layout, Shells } = panel(server);
    expect(Layout.TerminalIds).toEqual(["term-1", "term-3"]);
    expect(Object.values(Shells).map((shell) => shell.FocusOnMount)).toEqual([false, false]);
    expect(server.device.ShellFocuses).toBe(focuses);
  });

  it.each([
    { listDropsFirst: false, typing: false },
    { listDropsFirst: true, typing: false },
    { listDropsFirst: false, typing: true },
    { listDropsFirst: true, typing: true },
  ])(
    "a tab closed here passes the keyboard on, unless a message is being typed: %o",
    async ({ listDropsFirst, typing }) => {
      let answer!: () => void;
      const server = await connect({
        commands: {
          closeTerminal: () => new Promise<void>((resolve) => (answer = resolve)),
          typingElsewhere: () => typing,
        },
      });
      await server.open();
      await withProject(server, null);
      await server.runtime.dispatch(openTerminal, server.terminalId());
      await server.runtime.dispatch(addTerminal, server.terminalId(), null);
      await server.sendTerminals(listed("manager-1", summary("term-1"), summary("term-2")));
      const ending = server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
      if (listDropsFirst)
        await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-2" });
      await vi.waitFor(() => expect(answer).toBeDefined());
      answer();
      await ending;
      await settled();
      expect(panel(server)).toMatchObject({
        Layout: { TerminalIds: ["term-1"] },
        Shells: { "term-1": { FocusOnMount: !typing } },
      });
    },
  );

  it("another client's shell keeps its tab when it exits, and loses it when closed there", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.sendTerminals(
      listed("manager-1", summary("term-1"), summary("term-2"), summary("term-3")),
    );
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-2", { status: "exited", pid: null, exitCode: 0 }),
    });
    await fireResource(server.runtime, server.terminalShellId("term-2"), "Terminal/Session", {
      Status: "exited",
      Error: null,
    });
    await server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId: "term-3" });
    expect(panel(server).Layout.TerminalIds).toEqual(["term-1", "term-2"]);
    expect(panel(server).Shells["term-2"]).toMatchObject({ Status: "exited" });
  });

  it("a project script runs in the thread's terminal and shows it, unless the server refuses", async () => {
    const ran: Array<{ TerminalId: string; Command: string; Cwd: string }> = [];
    let refuse = true;
    const server = await connect({
      commands: {
        runScript: (effect: { TerminalId: string; Command: string; Cwd: string }) => {
          if (refuse) throw serverFailure("no shell");
          ran.push(effect);
        },
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await withProject(server, null);
    const script = { id: "dev", name: "Dev", command: "vp dev", icon: "play" as const };
    await server.runtime.dispatch(runScript, server.sessionId(), script as never);
    await settled();
    expect(server.session().ScriptError).toBe("no shell");
    expect(panel(server).Open).toBe(false);
    refuse = false;
    await server.runtime.dispatch(runScript, server.sessionId(), script as never);
    await settled();
    expect(server.session().ScriptError).toBeUndefined();
    expect(ran).toMatchObject([{ TerminalId: "term-1", Command: "vp dev", Cwd: "/root" }]);
    expect(panel(server)).toMatchObject({
      Open: true,
      Shells: { "term-1": { FocusOnMount: true } },
    });
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1"]);
    refuse = true;
    await server.runtime.dispatch(runScript, server.sessionId(), script as never);
    await settled();
    expect(server.session().ScriptError).toBe("no shell");
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(server.session().ScriptError).toBeUndefined();
  });

  it("a reply's command runs in the main thread's terminal, unless a page covers it", async () => {
    const ran: Array<{ Command: string; KeepInHistory: boolean }> = [];
    const server = await connect({
      commands: {
        runScript: (effect: { Command: string; KeepInHistory: boolean }) => void ran.push(effect),
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await withProject(server, null);
    const run = () => server.runtime.dispatch(runReplyCommand, server.sessionId(), "ls");
    expect(await run()).toBeNull();
    expect(ran).toMatchObject([{ Command: "ls", KeepInHistory: true }]);
    expect(panel(server).Open).toBe(true);
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings" } as never);
    expect(await run()).not.toBeNull();
    expect(ran).toHaveLength(1);
  });

  it("a script takes an idle shell, another client's included, and opens a tab when none is free", async () => {
    const ran: Array<{ TerminalId: string; NewShell: boolean }> = [];
    let refuse = false;
    const server = await connect({
      commands: {
        runScript: (effect: { TerminalId: string; NewShell: boolean }) => {
          if (refuse) throw serverFailure("no shell");
          ran.push(effect);
        },
      },
    });
    await server.sendTerminals(
      listed("manager-1", summary("term-1", { hasRunningSubprocess: true }), summary("term-2")),
    );
    await server.open();
    await withProject(server, null);
    const run = async (more: object = {}) => {
      const script = { id: "dev", name: "Dev", command: "vp dev", icon: "play", ...more };
      await server.runtime.dispatch(runScript, server.sessionId(), script as never);
      await settled();
      return ran.splice(0).map(({ TerminalId, NewShell }) => [TerminalId, NewShell]);
    };
    expect(await run()).toEqual([["term-2", false]]);
    expect(panel(server)).toMatchObject({ Open: true, Layout: { ActiveTerminalId: "term-2" } });
    expect(attached(server).find((row) => row.TerminalId === "term-2")).toMatchObject({
      Cwd: "/root",
      Adopted: false,
    });
    expect(await run({ stopOnSettle: true })).toEqual([["term-3", true]]);
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-2", { hasRunningSubprocess: true }),
    });
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-3", { hasRunningSubprocess: true }),
    });
    expect(await run()).toEqual([["term-4", true]]);
    await server.sendTerminals({
      type: "upsert",
      terminal: summary("term-4", { hasRunningSubprocess: true }),
    });
    await server.runtime.dispatch(activateShell, server.terminalId(), "term-1", false);
    refuse = true;
    await run();
    expect(panel(server).Layout).toMatchObject({
      TerminalIds: ["term-1", "term-2", "term-3", "term-4"],
      ActiveTerminalId: "term-1",
    });
  });

  it("a script started before a switch away leaves the drawer open for the return", async () => {
    let start = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const server = await connect({ commands: { runScript: () => started } });
    await server.open();
    await withProject(server, null);
    const script = { id: "dev", name: "Dev", command: "vp dev", icon: "play" };
    const running = server.runtime.dispatch(runScript, server.sessionId(), script as never);
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    start();
    await running;
    await settled();
    expect(panel(server).Open).toBe(true);
    expect(attached(server)).toEqual([]);
    await server.open();
    await settled();
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1"]);
  });

  it("opens in a new thread's draft, and carries on in the thread it becomes", async () => {
    const server = await connect();
    const sendShell = (threads: unknown[]) =>
      server.sendShell({
        kind: "snapshot",
        snapshot: {
          snapshotSequence: 1,
          projects: [{ id: "p-1", title: "One", workspaceRoot: "/root", scripts: [] }],
          threads,
          archivedThreads: [],
        },
      } as unknown as IWireShellItem);
    await sendShell([]);
    await server.runtime.dispatch(newThread, server.envId(), "p-1");
    await settled();
    const threadId = server.environment().Local.SelectedThreadId!;
    const shown = server.runtime.select(panelShortcuts, server.environment());
    const ran = runPanelShortcut("terminal.toggle", shown, (action, target, ...args) =>
      server.runtime.dispatch(action, target as never, ...args),
    );
    expect(ran).toBe(true);
    await settled();
    const shells = [{ ThreadId: threadId, TerminalId: "term-1", Cwd: "/root" }];
    expect(attached(server)).toMatchObject(shells);
    const { id: _id, ...row } = emptyProjection().thread;
    await sendShell([{ ...row, id: threadId, projectId: "p-1", latestRunId: "run-1" }]);
    await settled();
    expect(server.session(threadId).NewThreadProjectId).toBeNull();
    expect(panel(server, threadId).Open).toBe(true);
    expect(attached(server)).toMatchObject(shells);
  });

  describe("in a right panel tab", () => {
    /** The drawer open on `term-1`, and a tab for each of `shells` from `term-2` on. */
    const withTabs = async (count: number, commands: Record<string, unknown> = {}) => {
      const server = await connect({ commands: commands as never });
      await server.open();
      await withProject(server, null);
      await server.runtime.dispatch(openTerminal, server.terminalId());
      const run = async (work: Promise<unknown>) => {
        await work;
        await settled();
      };
      const right = () => server.session().Panels.Right;
      for (let index = 0; index < count; index += 1)
        await run(server.runtime.dispatch(openTerminalTab, server.sessionId()));
      const ids = Array.from({ length: count + 1 }, (_, index) => `term-${index + 1}`);
      await server.sendTerminals(listed("manager-1", ...ids.map((id) => summary(id))));
      await settled();
      return {
        server,
        right,
        tabs: () => right().Surfaces.map(surfaceId),
        front: () => terminalOf(right())!,
        attached: () => attached(server).map((row) => row.TerminalId),
        show: (id: string) => run(server.runtime.dispatch(showSurface, server.sessionId(), id)),
        close: (...held: string[]) =>
          run(server.runtime.dispatch(closeSurfaces, server.sessionId(), held)),
        split: () =>
          run(server.runtime.dispatch(addTerminal, terminalOf(right())!.$Id, "vertical")),
        press: async (command: KeybindingCommand) => {
          const shown = server.runtime.select(panelShortcuts, server.environment());
          runPanelShortcut(
            command,
            shown,
            (action, target, ...args) => server.runtime.dispatch(action, target as never, ...args),
            "right-panel",
          );
          await settled();
        },
      };
    };

    it("holds its own shells, which the drawer leaves out, attached only while it's on screen", async () => {
      const held = await withTabs(2);
      expect(held.tabs()).toEqual(["terminal:term-2", "terminal:term-3"]);
      expect(panel(held.server).Layout.TerminalIds).toEqual(["term-1"]);
      expect(held.attached()).toEqual(["term-1", "term-3"]);
      expect(held.front().Shells["term-3"]).toMatchObject({ FocusOnMount: true });
      const focuses = held.server.device.ShellFocuses;
      await held.show("terminal:term-2");
      expect(held.attached()).toEqual(["term-1", "term-2"]);
      expect(held.server.device.ShellFocuses).toBe(focuses + 1);
      await held.server.runtime.dispatch(selectThread, held.server.envId(), "other");
      await settled();
      expect(held.attached()).toEqual([]);
      await held.server.open();
      await settled();
      expect(held.attached()).toEqual(["term-1", "term-2"]);
      expect(held.server.device.ShellFocuses).toBe(focuses + 1);
      await held.server.runtime.dispatch(toggleRightPanel, held.server.sessionId());
      await settled();
      expect(held.attached()).toEqual(["term-1"]);
    });

    it("comes back after a reload with its split, and starts its shells only once shown", async () => {
      const before = await withTabs(1);
      await before.split();
      await before.server.runtime.dispatch(openTerminalTab, before.server.sessionId());
      await settled();
      const after = await connect({ stored: before.server.stored });
      await after.open();
      await withProject(after, null);
      await settled();
      const { Surfaces } = after.session().Panels.Right;
      expect(Surfaces.map(surfaceId)).toEqual(["terminal:term-2", "terminal:term-4"]);
      expect(attached(after).map((row) => row.TerminalId)).toEqual(["term-4"]);
      await after.runtime.dispatch(showSurface, after.sessionId(), "terminal:term-2");
      await settled();
      expect(terminalOf(after.session().Panels.Right)?.Layout.Groups).toMatchObject([
        { TerminalIds: ["term-2", "term-3"], SplitDirection: "vertical" },
      ]);
      expect(attached(after).map((row) => row.TerminalId)).toEqual(["term-2", "term-3"]);
    });

    it("closing it ends every shell in it", async () => {
      const closes: string[] = [];
      const held = await withTabs(1, {
        closeTerminal: (effect: { TerminalId: string }) => void closes.push(effect.TerminalId),
      });
      await held.split();
      await held.close("terminal:term-2");
      expect(closes).toEqual(["term-2", "term-3"]);
      expect(held.tabs()).toEqual([]);
      expect(held.right().Open).toBe(false);
      expect(held.server.environment().Local.ClosedTabs).toEqual([]);
      expect(panel(held.server).Layout.TerminalIds).toEqual(["term-1"]);
    });

    it("loses a shell another client closed, and goes with its last, without taking the keyboard", async () => {
      const held = await withTabs(2);
      await held.split();
      await held.server.sendTerminals({ type: "upsert", terminal: summary("term-4") });
      const focuses = held.server.device.ShellFocuses;
      const drop = async (terminalId: string) => {
        await held.server.sendTerminals({ type: "remove", threadId: THREAD_ID, terminalId });
        await settled();
      };
      await drop("term-3");
      expect(held.tabs()).toEqual(["terminal:term-2", "terminal:term-3"]);
      expect(held.front().Layout.TerminalIds).toEqual(["term-4"]);
      await drop("term-4");
      expect(held.tabs()).toEqual(["terminal:term-2"]);
      expect(held.attached()).toEqual(["term-1", "term-2"]);
      expect(held.server.device.ShellFocuses).toBe(focuses);
    });

    it("takes the terminal commands while it has the keyboard, and leaves the drawer alone", async () => {
      const held = await withTabs(1);
      await held.press("terminal.split");
      await held.press("terminal.new");
      expect(held.tabs()).toEqual(["terminal:term-2", "terminal:term-4"]);
      const active = () => held.front().Layout.ActiveTerminalId;
      const seen: string[] = [];
      for (const command of ["next", "next", "next", "previous"] as const) {
        await held.press(`terminal.${command}`);
        seen.push(active());
      }
      expect(seen).toEqual(["term-2", "term-3", "term-4", "term-3"]);
      expect(panel(held.server).Layout.TerminalIds).toEqual(["term-1"]);
    });
  });
});
