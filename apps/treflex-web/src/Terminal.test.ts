import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { closeThread, selectThread } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { readRememberedTerminal } from "./Infrastructure/terminalMemory";
import type { ITerminalStatus } from "./Infrastructure/terminalSession";
import type { IWireShellItem, IWireThreadItem } from "./Infrastructure/wire";
import {
  activateShell,
  addTerminal,
  closeTerminal,
  endShell,
  openTerminal,
  restartShell,
  setTerminalHeight,
} from "./Terminal";
import { runScript } from "./ThreadSession";
import { connect, ENV, type ITestServer } from "./testing/server";
import { emptyProjection, event, snapshotOf, THREAD_ID } from "./testing/threadFixture";

describe("the terminal", () => {
  const withProject = async (server: ITestServer, worktree: string | null) => {
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/root" }],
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

  it("starts in the worktree when the thread has one, and a shell keeps where it started", async () => {
    const server = await connect();
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(attached(server)[0]).toMatchObject({ Cwd: "/root", TerminalId: "term-1" });
    await server.runtime.dispatch(closeTerminal, server.terminalId());
    await withProject(server, "/root/wt");
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(attached(server)[0]).toMatchObject({ Cwd: "/root", TerminalId: "term-1" });
    await server.runtime.dispatch(addTerminal, server.terminalId(), null);
    expect(attached(server)[1]).toMatchObject({ Cwd: "/root/wt", WorktreePath: "/root/wt" });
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
    await server.runtime.dispatch(activateShell, server.terminalId(), "term-1");
    expect(server.terminals.get(THREAD_ID)).toMatchObject({
      Open: true,
      Layout: { ActiveTerminalId: "term-1", ActiveGroupId: "group-term-1" },
      Launches: { "term-1": { Cwd: "/root" }, "term-3": { Cwd: "/root" } },
    });
  });

  it("ending a shell tells the server and closes its tab; the last one hides the drawer", async () => {
    const closes: Array<{ TerminalId: string }> = [];
    let refuse = true;
    const server = await connect({
      commands: {
        closeTerminal: (effect: { TerminalId: string }) => {
          if (refuse) throw serverFailure("server said no");
          closes.push(effect);
        },
      },
    });
    await server.open();
    await withProject(server, null);
    await server.runtime.dispatch(openTerminal, server.terminalId());
    await server.runtime.dispatch(addTerminal, server.terminalId(), "horizontal");
    await server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
    expect(panel(server).Shells["term-2"]).toMatchObject({ Error: "server said no" });
    expect(attached(server)).toHaveLength(2);
    refuse = false;
    await server.runtime.dispatch(endShell, server.terminalShellId("term-2"));
    await settled();
    expect(panel(server)).toMatchObject({
      Open: true,
      Layout: { TerminalIds: ["term-1"], ActiveTerminalId: "term-1" },
    });
    expect(Object.keys(panel(server).Shells)).toEqual(["term-1"]);
    expect(attached(server).map((row) => row.TerminalId)).toEqual(["term-1"]);
    await server.runtime.dispatch(endShell, server.terminalShellId("term-1"));
    await settled();
    expect(closes.map((close) => close.TerminalId)).toEqual(["term-2", "term-1"]);
    expect(panel(server).Open).toBe(false);
    expect(attached(server)).toEqual([]);
    expect(server.terminals.size).toBe(0);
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
});
