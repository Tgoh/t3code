import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import { fireResource, fireTimer, settled } from "treflex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Keep, Reopen, shellSynchronized } from "../Shell";
import { connect, copy } from "../testing/server";
import { ENVIRONMENT_ID, sessionSwap, startResource } from "../testing/sessionSwap";
import { checkedShellCopy, type IShellCopy, type IShellItem, type IShellOrigin } from "./shellCopy";
import { shellStream } from "./shellStream";
import type { IWireThreadShell } from "./wire";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
const device = vi.hoisted(() => ({ copy: null as unknown }));
vi.mock("./deviceCache", () => ({
  readCopy: async () => device.copy,
}));
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse(AT);
beforeEach(() => {
  device.copy = null;
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const LONG_AGO = "2025-01-01T00:00:00.000Z";

const row = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    id,
    projectId: "p-1",
    title: id,
    status: "completed",
    latestRunId: null,
    updatedAt: AT,
    settledOverride: null,
    settledAt: null,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...overrides,
  }) as unknown as IWireThreadShell;

const origin = (overrides: Partial<IShellOrigin> = {}): IShellOrigin => ({
  ServerVersion: "1.0.0",
  DatabaseMigration: null,
  OmitIdleSubagents: false,
  OmitOlderSettled: false,
  SnapshotAt: NOW,
  ...overrides,
});

const copyOf = (threads: IWireThreadShell[], snapshotSequence: number): IShellCopy => ({
  Origin: origin(),
  Snapshot: { snapshotSequence, projects: [], threads },
});

const rowsOf = (threads: IWireThreadShell[], sequence: number, more = {}): IShellItem => {
  const { Origin, Snapshot } = copyOf(threads, sequence);
  const snapshot = { schemaVersion: 1, archivedThreads: [], ...Snapshot, ...more };
  return { kind: "snapshot", snapshot, Origin };
};

async function keeping() {
  const kept: IShellCopy[] = [];
  let dropped = 0;
  const server = await connect({
    commands: {
      keepShell: (effect) => void kept.push(copy(effect.Copy)),
      dropShellCopy: () => void (dropped += 1),
    },
  });
  const send = (message: object) =>
    fireResource(server.runtime, server.shellId(), "Shell/Stream", message as never);
  const timer = (action: string) =>
    server.runtime.timers(server.shellId()).find((held) => held.action === action);
  return {
    ...server,
    kept,
    dropped: () => dropped,
    send,
    timer,
    threads: () => Object.keys(server.environment().Replica.Shell.Threads),
  };
}

describe("keeping the shell on the device", () => {
  it("keeps it soon after it's caught up, then at most every ten seconds", async () => {
    const server = await keeping();
    await server.send({ Item: rowsOf([row("t-1")], 5) });
    expect(server.timer("Shell/Keep")).toBeUndefined();
    await server.send({ Item: { kind: "synchronized" } });
    expect(server.timer("Shell/Keep")).toMatchObject({ afterMs: 500 });
    await fireTimer(server.runtime, server.shellId(), Keep);
    expect(server.kept).toMatchObject([{ Snapshot: { snapshotSequence: 5 } }]);
    expect(server.timer("Shell/Keep")).toBeUndefined();
    for (const sequence of [6, 7])
      await server.send({
        Item: { kind: "thread.updated", sequence, location: "active", thread: row("t-2") },
      });
    expect(server.timer("Shell/Keep")).toMatchObject({ afterMs: 10_000 });
    await fireTimer(server.runtime, server.shellId(), Keep);
    expect(server.kept[1]!.Snapshot.threads.map((thread) => thread.id)).toEqual(["t-1", "t-2"]);
  });

  it("leaves out older settled threads, as the server's snapshot does", async () => {
    const server = await keeping();
    const olderSettled = {
      before: AT,
      asOfSequence: 5,
      counts: [{ projectId: "p-1", count: 1 }],
    };
    const threads = [
      row("t-new", { settledOverride: "settled", settledAt: AT }),
      row("t-old", { settledOverride: "settled", settledAt: LONG_AGO }),
    ];
    await server.send({ Item: rowsOf(threads, 5, { olderSettled }) });
    await server.send({ Item: { kind: "synchronized" } });
    await fireTimer(server.runtime, server.shellId(), Keep);
    expect(server.kept[0]!.Snapshot).toMatchObject({ olderSettled, threads: [{ id: "t-new" }] });
    expect(server.kept[0]!.Snapshot.threads).toHaveLength(1);
  });

  it("doesn't keep rows whose server isn't known", async () => {
    const server = await keeping();
    const { Origin: _origin, ...item } = rowsOf([row("t-1")], 5);
    await server.send({ Item: item });
    await server.send({ Item: { kind: "synchronized" } });
    expect(server.timer("Shell/Keep")).toBeUndefined();
  });
});

describe("the shell shown from its copy", () => {
  it("lists its threads, but tells the app of them only once they're caught up", async () => {
    const server = await keeping();
    const told: string[] = [];
    server.runtime.on("record", (record) => {
      if (record.kind === "action:start" && record.label === "followPanels") told.push("panels");
    });
    await server.send({ Copy: copyOf([row("t-1")], 5) });
    await settled();
    expect(server.threads()).toEqual(["t-1"]);
    expect(told).toEqual([]);
    const shell = () => server.environment().Replica.Shell;
    expect(server.runtime.select(shellSynchronized, shell())).toBe(false);
    await server.send({ Item: { kind: "synchronized", throughSequence: 9 } });
    await settled();
    expect(told).not.toEqual([]);
    expect(shell().LastSequence).toBe(9);
  });

  it("drops a thread's copy as the thread leaves the list, also during the catch-up", async () => {
    const dropped: string[] = [];
    const server = await connect({
      commands: { dropThreadCopy: (effect) => void dropped.push(effect.ThreadId) },
    });
    const send = (message: object) =>
      fireResource(server.runtime, server.shellId(), "Shell/Stream", message as never);
    const removed = (threadId: string, sequence: number) => ({
      Item: { kind: "thread.removed", sequence, location: "active", threadId },
    });
    await send({ Copy: copyOf([row("t-1"), row("t-2"), row("t-3")], 5) });
    await send(removed("t-1", 6));
    await send({ Item: { kind: "synchronized" } });
    await send(removed("t-2", 7));
    expect(dropped).toEqual(["t-1", "t-2"]);
  });

  it("gives way to a snapshot, and never replaces what the server sent", async () => {
    const server = await keeping();
    await server.send({ Copy: copyOf([row("t-1"), row("t-2")], 5) });
    await server.send({ Item: rowsOf([row("t-2")], 9) });
    await server.send({ Copy: copyOf([row("t-1")], 5) });
    expect(server.threads()).toEqual(["t-2"]);
    expect(server.dropped()).toBe(0);
    await server.send({ Item: rowsOf([row("t-3")], 4) });
    expect(server.dropped()).toBe(1);
  });

  it("reopens once without its copy when the stream ends on it", async () => {
    const server = await keeping();
    const fail = () => server.send({ $Ended: { reason: "action-failed" } });
    await server.send({ Copy: copyOf([row("t-1")], 5) });
    await fail();
    expect(server.dropped()).toBe(1);
    expect(server.environment().Replica.Shell.LastSequence).toBe(0);
    expect(server.timer("Shell/Reopen")).toBeDefined();
    await fireTimer(server.runtime, server.shellId(), Reopen);
    await fail();
    expect(server.dropped()).toBe(1);
    expect(server.timer("Shell/Reopen")).toBeUndefined();
  });
});

describe("the shell stream", () => {
  const start = () => {
    const sessions = sessionSwap();
    const resource = startResource((r) => shellStream({ EnvironmentId: ENVIRONMENT_ID }, r));
    const opened = sessions.current.opened(ORCHESTRATION_V2_WS_METHODS.subscribeShell);
    return { resource, opened };
  };

  it("shows the copy first, then resumes from it", async () => {
    device.copy = copyOf([], 12);
    const { resource, opened } = start();
    expect(await opened).toMatchObject({ afterSequence: 12 });
    expect(resource.messages.map((message) => Object.keys(message as object)[0])).toEqual([
      "Copy",
      "Resubscribing",
    ]);
    resource.close();
  });

  it("asks for a snapshot behind a copy the server's replay can't bring up to date", async () => {
    const stale = [
      { ServerVersion: "0.9.0" },
      { DatabaseMigration: 3 },
      { OmitOlderSettled: true },
      { SnapshotAt: NOW - 13 * 60 * 60 * 1000 },
    ];
    for (const overrides of stale) {
      device.copy = { ...copyOf([], 12), Origin: origin(overrides) };
      const { resource, opened } = start();
      expect(await opened).not.toHaveProperty("afterSequence");
      expect(resource.messages).toHaveLength(2);
      resource.close();
    }
  });
});

it("refuses a copy that doesn't match the wire's schema", () => {
  expect(checkedShellCopy(copyOf([], 1))).toMatchObject({ Snapshot: { snapshotSequence: 1 } });
  expect(() => checkedShellCopy(copyOf([row("t-1")], 1))).toThrow();
  expect(() => checkedShellCopy({ Snapshot: copyOf([], 1).Snapshot })).toThrow();
});
