import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { createEffect, createMemo, createRoot } from "solid-js";
import {
  action,
  type ActionGenerator,
  fireResource,
  fireTimer,
  settled,
  TreflexRefusal,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { closeThread, ConfigReopen, type IEnvironment } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type {
  IWireProjection,
  IWireShellItem,
  IWireThreadItem,
  IWireTurnItem,
} from "./Infrastructure/wire";
import { lineageTitles } from "./lineageTitles";
import {
  type IOpenThread,
  isRowVisible,
  latestRun,
  Reopen as reopenThread,
  threadSynchronized,
  timelineEntries,
  timelineIds,
} from "./OpenThread";
import { reconcile } from "./rows";
import { Reopen as reopenShell } from "./Shell";
import { setDraft } from "./ThreadSession";
import { connect, copy } from "./testing/server";
import {
  assistantItem,
  commandItem,
  emptyProjection,
  event,
  localRow,
  longThread,
  message,
  run,
  snapshotOf,
  THREAD_ID,
  thread,
} from "./testing/threadFixture";

function projectionOf(thread: IOpenThread) {
  return {
    thread: thread.Thread,
    runs: sorted(Object.values(thread.Runs)),
    messages: sorted(Object.values(thread.Messages)),
    turnItems: sorted(Object.values(thread.TurnItems)),
    providerTurns: sorted(Object.values(thread.ProviderTurns)),
    rows: timelineEntries(thread),
  };
}

const sorted = <T extends { id: string }>(rows: T[]) =>
  [...rows].sort((a, b) => a.id.localeCompare(b.id));

describe("thread events", () => {
  it("matches the immutable reducer over a run's worth of events", async () => {
    const server = await connect();
    await server.open();
    const first = assistantItem("a-1", "run-1", 1, "one", "m-1");
    const start = {
      ...emptyProjection(),
      runs: [run("run-1", 1)],
      messages: [message("m-1", "run-1", "one")],
      turnItems: [first],
      visibleTurnItems: [localRow(first, 0)],
    };
    await server.sendThread(snapshotOf(copy(start), 1));

    const providerTurn = { id: "pt-1", status: "running", tokenUsage: { usedTokens: 5 } };
    const events = [
      event("run.created", run("run-2", 2, "running"), "2026-06-20T01:00:00.000Z"),
      event("message.updated", message("m-2", "run-2", "he", true)),
      event("turn-item.updated", assistantItem("a-2", "run-2", 4, "he", "m-2", true)),
      event("message.updated", message("m-2", "run-2", "hello", true)),
      event("turn-item.updated", {
        ...assistantItem("a-2", "run-2", 4, "", "m-2", true),
        textOmitted: true,
      }),
      event("turn-item.updated", commandItem("c-1", "run-2", 3)),
      event("turn-item.updated", commandItem("c-2", "run-2", 4)),
      event("turn-item.updated", commandItem("c-1", "run-2", 9)),
      event("provider-turn.updated", providerTurn),
      event("provider-turn.updated", { id: "pt-1", status: "completed" }),
      event("provider-turn.updated", {
        id: "pt-2",
        status: "running",
        tokenUsage: { usedTokens: 9 },
      }),
      event("provider-turn.updated", {
        id: "pt-2",
        status: "completed",
        completedAt: "2026-06-20T01:30:00.000Z",
        nativeTurnRef: { driver: "opencode" },
        turnTokenUsage: { usedTokens: 4 },
      }),
      event("thread.visited", { ...start.thread, title: "Visited" }, "2026-06-20T09:00:00.000Z"),
      event("thread.visit-recorded", { lastVisitedAt: "2026-06-20T09:30:00.000Z" }),
      event("thread.visit-recorded", {
        lastVisitedAt: "2026-06-20T09:45:00.000Z",
        opens: { openedAt: 1, score: 2, picks: [{ query: "vis", at: 1 }] },
      }),
      event("run.updated", run("run-2", 2, "rolled_back")),
      event("turn-item.updated", commandItem("c-3", "run-2", 10)),
      event("turn-item.updated", commandItem("c-4", "run-1", 2)),
      event("run.created", run("run-3", 3, "cancelled")),
      event("turn-item.updated", {
        ...commandItem("queued", "run-3", 11),
        type: "user_message",
        inputIntent: "queued_turn",
        text: "never sent",
        attachments: [],
      }),
      event("run.created", run("run-4", 4, "running")),
      event("turn-item.updated", {
        ...commandItem("interrupted", "run-4", 12),
        type: "run_interrupt_result",
        nodeId: "node-4",
        message: "stopped",
      }),
      event("run-attempt.created", {
        id: "attempt-4",
        runId: "run-4",
        rootNodeId: "node-4",
        status: "running",
      }),
      event("run-attempt.updated", {
        id: "attempt-4",
        runId: "run-4",
        rootNodeId: "node-4",
        status: "superseded",
      }),
      event("run.created", run("run-5", 5, "running")),
      event("turn-item.updated", {
        ...commandItem("request", "run-5", 13),
        type: "run_interrupt_request",
        message: "stop",
      }),
      event("turn-item.updated", {
        ...commandItem("paired", "run-5", 14),
        type: "run_interrupt_result",
        nodeId: "node-5",
        message: "stopped",
      }),
      event("run-attempt.created", {
        id: "attempt-5",
        runId: "run-5",
        rootNodeId: "node-5",
        status: "superseded",
      }),
    ];

    let expected = copy(start) as unknown as OrchestrationV2ThreadProjection;
    let sequence = 1;
    for (const next of events) {
      expected = applyOrchestrationV2ProjectionEvent(expected, copy(next) as never)!;
      sequence += 1;
      await server.sendThread({ kind: "event", sequence, event: copy(next) } as IWireThreadItem);
      const wire = expected as unknown as typeof start;
      expect(copy(projectionOf(server.thread()))).toEqual(
        copy({
          thread: wire.thread,
          runs: sorted(wire.runs),
          messages: sorted(wire.messages),
          turnItems: sorted(wire.turnItems),
          providerTurns: sorted((expected.providerTurns as unknown as { id: string }[]) ?? []),
          rows: wire.visibleTurnItems.map(
            ({ position, visibility, sourceThreadId, sourceItemId, item }) => ({
              position,
              sourceItemId,
              visibility,
              sourceThreadId,
              item,
            }),
          ),
        }),
      );
    }
  });

  it.each([
    ["starts", "starting", false],
    ["fails in a partial window", "failed", true],
  ])(
    "matches the immutable reducer when a queued run %s and a provider thread takes over",
    async (_, to, partial) => {
      const server = await connect();
      await server.open();
      const queued = {
        ...commandItem("queued", "run-1", 1),
        type: "user_message",
        inputIntent: "queued_turn",
        text: "later",
        attachments: [],
      } as IWireTurnItem;
      const start = {
        ...emptyProjection(),
        runs: [run("run-1", 1, "queued")],
        turnItems: [queued],
      };
      const window = { partialTimeline: true, latestLocalTurnOrdinal: 1 };
      await server.sendThread({
        ...snapshotOf(copy(start), 1),
        ...(partial
          ? { historyCursor: "c0", hasMoreHistory: true, latestLocalTurnOrdinal: 1 }
          : {}),
      });
      const providerThread = {
        id: "pt-1",
        appThreadId: start.thread.id,
        status: "loaded",
        firstRunOrdinal: 1,
        nativeThreadRef: null,
        providerSessionId: null,
      };
      const events = [
        event("provider-thread.updated", {
          ...providerThread,
          id: "pt-0",
          status: "not_loaded",
          firstRunOrdinal: null,
        }),
        event("provider-thread.updated", providerThread),
        event("run.updated", run("run-1", 1, to)),
      ];
      let expected = copy(start) as unknown as OrchestrationV2ThreadProjection;
      let sequence = 1;
      for (const next of events) {
        expected = applyOrchestrationV2ProjectionEvent(
          expected,
          copy(next) as never,
          partial ? window : undefined,
        )!;
        sequence += 1;
        await server.sendThread({ kind: "event", sequence, event: copy(next) } as IWireThreadItem);
        const wire = expected as unknown as IWireProjection;
        expect(copy(server.thread().Thread)).toEqual(copy(wire.thread));
        expect(timelineEntries(server.thread()).map((row) => row.item.id)).toEqual(
          wire.visibleTurnItems.map((row) => row.item.id),
        );
      }
    },
  );

  it("applies the visibility rule per row, so a hidden row comes back when the rule allows", async () => {
    const server = await connect();
    await server.open();
    const result = {
      ...commandItem("result", "run-1", 1),
      type: "run_interrupt_result",
      nodeId: "node-1",
      message: "stopped",
    };
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1), run("run-2", 2)],
          attempts: [{ id: "attempt", runId: "run-1", rootNodeId: "node-1", status: "superseded" }],
        } as never,
        1,
      ),
    );
    const send = (sequence: number, type: IWireThreadItem["kind"] | string, payload: unknown) =>
      server.sendThread({
        kind: "event",
        sequence,
        event: event(type as never, payload),
      } as IWireThreadItem);
    await send(2, "turn-item.updated", result);
    await send(3, "turn-item.updated", commandItem("command", "run-2", 2));
    expect(server.thread().Timeline).toEqual(["result", "command"]);
    expect(isRowVisible(server.thread(), "result")).toBe(false);
    expect(isRowVisible(server.thread(), "command")).toBe(true);

    await send(4, "turn-item.updated", {
      ...commandItem("request", "run-1", 3),
      type: "run_interrupt_request",
      message: "stop",
    });
    expect(isRowVisible(server.thread(), "result")).toBe(true);

    await send(5, "run.updated", run("run-2", 2, "rolled_back"));
    expect(isRowVisible(server.thread(), "command")).toBe(false);
    await send(6, "run.updated", run("run-2", 2, "completed"));
    expect(isRowVisible(server.thread(), "command")).toBe(true);
  });

  it("keeps a run's submitted output through lifecycle updates that don't carry it", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1)] } as never, 1),
    );
    const output = { value: { ok: true }, submittedAt: "2026-01-01T00:00:00.000Z" };
    const send = (sequence: number, type: string, payload: unknown) =>
      server.sendThread({
        kind: "event",
        sequence,
        event: event(type as never, payload),
      } as IWireThreadItem);
    await send(2, "run.output-submitted", { runId: "run-1", output });
    expect(server.thread().Runs["run-1"]).toMatchObject({ output });
    await send(3, "run.updated", run("run-1", 1, "completed"));
    expect(server.thread().Runs["run-1"]).toMatchObject({ status: "completed", output });
  });

  it("drops a live update to history outside a bounded window", async () => {
    const server = await connect();
    await server.open();
    const held = commandItem("c-5", "run-1", 5);
    const item = {
      ...snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          turnItems: [held],
          visibleTurnItems: [localRow(held, 0)],
        },
        1,
      ),
      historyCursor: "older",
      hasMoreHistory: true,
      latestLocalTurnOrdinal: 5,
    };
    await server.sendThread(item);
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", commandItem("c-2", "run-1", 2)),
    } as IWireThreadItem);
    expect(server.thread().TurnItems["c-2"]).toBeUndefined();
    expect(server.thread().Timeline).toEqual(["c-5"]);
  });

  it("carries turn items as a union: a new type's fields replace the old type's", async () => {
    const server = await connect();
    await server.open();
    const before = assistantItem("x", "run-1", 1, "text");
    await server.sendThread(snapshotOf({ ...emptyProjection(), turnItems: [before] }, 1));
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", commandItem("x", "run-1", 1)),
    } as IWireThreadItem);
    const after = server.thread().TurnItems["x"]!;
    expect(after.type).toBe("command_execution");
    expect("text" in after).toBe(false);
  });

  it("a delta re-runs only the reads of what it changed", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(snapshotOf(longThread(9), 1));
    const thread = server.thread();
    const runs = { changed: 0, other: 0, selector: 0, ids: 0 };
    const dispose = createRoot((disposeRoot) => {
      createEffect(
        () => {
          runs.selector += 1;
          timelineEntries(thread);
        },
        () => {},
      );
      createEffect(
        () => {
          runs.ids += 1;
          server.runtime.select(timelineIds, thread);
        },
        () => {},
      );
      createEffect(
        () => {
          runs.changed += 1;
          void (thread.TurnItems["item-6"] as { text?: string }).text;
        },
        () => {},
      );
      createEffect(
        () => {
          runs.other += 1;
          void (thread.TurnItems["item-0"] as { text?: string }).text;
        },
        () => {},
      );
      return disposeRoot;
    });
    expect(runs).toEqual({ changed: 1, other: 1, selector: 1, ids: 1 });
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event(
        "turn-item.updated",
        assistantItem("item-6", "run-2", 6, "changed", "message-2"),
      ),
    } as IWireThreadItem);
    await Promise.resolve();
    expect(runs).toEqual({ changed: 2, other: 1, selector: 1, ids: 1 });
    dispose();
  });
});

describe("random event traces", () => {
  const RUNS = ["r1", "r2", "r3"];
  const ITEMS = ["i1", "i2", "i3", "i4", "i5", "i6", "i7", "i8"];
  const TERMINAL_RUN = ["completed", "rolled_back", "cancelled"];

  const randomOf = (seed: number) => {
    let state = seed >>> 0;
    return (limit: number) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * limit);
    };
  };

  // Statuses only move forward and a request never follows a superseded attempt, because this client
  // deliberately brings a row back in those cases where the reducer has already dropped it.
  function randomEvent(
    pick: (limit: number) => number,
    ended: Set<string>,
    superseded: Set<string>,
    canHide: boolean,
  ) {
    const runId = RUNS[pick(RUNS.length)]!;
    const kind = pick(7);
    if (kind === 0 && !ended.has(runId)) {
      const statuses = canHide ? ["running", "waiting", ...TERMINAL_RUN] : ["running", "completed"];
      const status = statuses[pick(statuses.length)]!;
      if (TERMINAL_RUN.includes(status)) ended.add(runId);
      return event("run.updated", run(runId, RUNS.indexOf(runId) + 1, status));
    }
    if (kind === 1 && canHide && !superseded.has(runId)) {
      const status = ["running", "superseded"][pick(2)]!;
      if (status === "superseded") superseded.add(runId);
      return event("run-attempt.updated", {
        id: `a-${runId}`,
        runId,
        rootNodeId: `n-${runId}`,
        status,
      });
    }
    if (kind === 2 && !superseded.has(runId)) {
      return event("turn-item.updated", {
        ...commandItem(`request-${runId}`, runId, 40 + pick(5)),
        type: "run_interrupt_request",
        message: "stop",
      });
    }
    const id = ITEMS[pick(ITEMS.length)]!;
    const itemRun = pick(6) === 0 ? null : runId;
    const base = commandItem(id, itemRun, 10 + pick(25), `v${pick(1000)}`);
    const variant = pick(5);
    if (variant === 0) {
      return event("turn-item.updated", {
        ...base,
        type: "run_interrupt_result",
        message: "stopped",
        nodeId: `n-${itemRun}`,
      });
    }
    if (variant === 1) {
      return event("turn-item.updated", {
        ...base,
        type: "user_message",
        text: "hi",
        messageId: `m-${id}`,
        inputIntent: "queued_turn",
        attachments: [],
      });
    }
    return event("turn-item.updated", base);
  }

  const rowOf = (row: {
    sourceItemId: string;
    visibility: string;
    item: { ordinal: number; type: string };
  }) => [row.sourceItemId, row.visibility, row.item.ordinal, row.item.type];

  async function runTrace(seed: number, partial: boolean) {
    const pick = randomOf(seed);
    const server = await connect();
    await server.open();
    const seedItem = commandItem("i0", "r1", 20);
    const inherited = { ...commandItem("p1", "r0", 1), threadId: "parent" } as IWireTurnItem;
    const start = {
      ...emptyProjection(),
      runs: [run("r1", 1, "running"), run("r2", 2, "running"), run("r3", 3, "running")],
      turnItems: [seedItem],
      visibleTurnItems: [
        { ...localRow(inherited, 0), visibility: "inherited" as const },
        localRow(seedItem, 1),
      ],
    };
    await server.sendThread({
      ...snapshotOf(copy(start), 1),
      ...(partial ? { historyCursor: "c0", hasMoreHistory: true, latestLocalTurnOrdinal: 20 } : {}),
    });
    let expected = copy(start) as unknown as OrchestrationV2ThreadProjection;
    const { ids, dispose } = createRoot((disposeRoot) => ({
      ids: createMemo(() => server.runtime.select(timelineIds, server.thread())),
      dispose: disposeRoot,
    }));
    let watermark: number | null = 20;
    const ended = new Set<string>();
    const superseded = new Set<string>();
    for (let step = 0; step < 40; step += 1) {
      const next = randomEvent(pick, ended, superseded, !partial);
      const before = expected;
      expected = applyOrchestrationV2ProjectionEvent(
        expected,
        copy(next) as never,
        partial ? { partialTimeline: true, latestLocalTurnOrdinal: watermark } : undefined,
      )!;
      if (partial && next.type === "turn-item.updated" && expected !== before) {
        watermark = Math.max(watermark ?? 0, (next.payload as { ordinal: number }).ordinal);
      }
      await server.sendThread({
        kind: "event",
        sequence: step + 2,
        event: copy(next),
      } as IWireThreadItem);
      const context = `seed ${seed}, partial ${partial}, step ${step}, ${next.type}`;
      expect(copy(timelineEntries(server.thread()).map(rowOf)), context).toEqual(
        copy((expected.visibleTurnItems as unknown as Parameters<typeof rowOf>[0][]).map(rowOf)),
      );
      expect(ids(), context).toEqual([...server.thread().Timeline]);
    }
    const orders = [
      ["a", "b", "c"],
      ["c", "a", "b"],
      ["c", "a", "d"],
    ];
    for (const [index, order] of orders.entries()) {
      const items = order.map((id, ordinal) => commandItem(id, "r1", ordinal));
      await server.sendThread(
        snapshotOf(
          copy({
            ...start,
            turnItems: items,
            visibleTurnItems: items.map((item, position) => localRow(item, position)),
          }),
          100 + index,
        ),
      );
      expect(server.thread().Timeline).toEqual(order);
      expect(ids(), `seed ${seed}, partial ${partial}, snapshot ${order}`).toEqual(order);
    }
    dispose();
  }

  it("match the immutable reducer", async () => {
    for (const partial of [false, true]) {
      for (let seed = 1; seed <= 15; seed += 1) await runTrace(seed, partial);
    }
  });

  it("keep a row in a partial window that the reducer loses after hiding it", async () => {
    const server = await connect();
    await server.open();
    const item = commandItem("x", "r1", 24);
    const start = {
      ...emptyProjection(),
      runs: [run("r1", 1, "running"), run("r2", 2, "completed")],
      turnItems: [item],
      visibleTurnItems: [localRow(item, 0)],
    };
    await server.sendThread({
      ...snapshotOf(copy(start), 1),
      historyCursor: "c0",
      hasMoreHistory: true,
      latestLocalTurnOrdinal: 30,
    });
    let expected = copy(start) as unknown as OrchestrationV2ThreadProjection;
    const events = [
      event("run.updated", run("r1", 1, "rolled_back")),
      event("turn-item.updated", commandItem("x", "r2", 24)),
    ];
    for (const [index, next] of events.entries()) {
      expected = applyOrchestrationV2ProjectionEvent(expected, copy(next) as never, {
        partialTimeline: true,
        latestLocalTurnOrdinal: 30,
      })!;
      await server.sendThread({
        kind: "event",
        sequence: index + 2,
        event: copy(next),
      } as IWireThreadItem);
    }
    expect(expected.visibleTurnItems).toEqual([]);
    expect(timelineEntries(server.thread()).map((row) => row.sourceItemId)).toEqual(["x"]);
  });
});

describe("snapshots and identity", () => {
  it("treflex refuses a fresh node over a live $Id, so a reconnect snapshot merges in place", async () => {
    const replace = action(function* replace(draft: IEnvironment): ActionGenerator {
      draft.Replica.OpenThreads[THREAD_ID] = { ...copy(draft.Replica.OpenThreads[THREAD_ID]!) };
    });
    const server = await connect({ allowFailures: [replace] });
    await server.open();
    await expect(server.runtime.dispatch(replace, server.envId())).rejects.toSatisfy(
      TreflexRefusal.is,
    );
    expect(server.takeFailures().map((failure) => failure.label)).toEqual(["replace"]);

    const start = longThread(6);
    await server.sendThread(snapshotOf(copy(start), 1));
    const node = server.thread();
    const item = node.TurnItems["item-0"];
    const reconnect = longThread(3);
    await server.sendThread(snapshotOf(reconnect, 9));
    expect(server.thread()).toBe(node);
    expect(server.thread().TurnItems["item-0"]).toBe(item);
    expect(server.thread().TurnItems["item-5"]).toBeUndefined();

    const foldParsed = action(function* foldParsed(draft: IOpenThread): ActionGenerator {
      const parsed = JSON.parse(
        JSON.stringify(run("run-0", 1, "failed")).replace("{", '{"__proto__":{"x":1},'),
      );
      reconcile(draft.Runs["run-0"]!, parsed);
    });
    await server.runtime.dispatch(foldParsed, server.openId());
    expect(server.thread().Runs["run-0"]).toMatchObject({ id: "run-0", status: "failed" });
    expect("x" in server.thread().Runs["run-0"]!).toBe(false);
    expect(server.thread().Timeline).toEqual(["item-0", "item-1", "item-2"]);
    expect(server.thread().LastSequence).toBe(9);
  });

  it("holds an item shared by turnItems and a row once, and an inherited row's item apart", async () => {
    const server = await connect();
    await server.open();
    const local = commandItem("local", "run-1", 1);
    const parentItem = {
      ...commandItem("parent", "run-0", 0),
      threadId: "parent-thread",
    } as IWireTurnItem;
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          turnItems: [local],
          visibleTurnItems: [
            { ...localRow(parentItem, 0), visibility: "inherited" },
            localRow(local, 1),
          ],
        },
        1,
      ),
    );
    expect(Object.keys(server.thread().TurnItems)).toEqual(["local"]);
    expect(Object.keys(server.thread().InheritedItems)).toEqual(["parent"]);
    const entries = timelineEntries(server.thread());
    expect(entries.map((entry) => entry.sourceItemId)).toEqual(["parent", "local"]);
  });
});

describe("lifetimes", () => {
  it("a row missing from the shell leaves the thread and its session alone", async () => {
    const server = await connect();
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "half a thought");
    await server.sendShell({
      kind: "snapshot",
      snapshot: { snapshotSequence: 1, projects: [], threads: [thread()], archivedThreads: [] },
    } as unknown as IWireShellItem);
    expect(server.environment().Replica.Shell.Threads[THREAD_ID]).toBeDefined();
    await server.sendShell({
      kind: "snapshot",
      snapshot: { snapshotSequence: 2, projects: [], threads: [], archivedThreads: [] },
    } as unknown as IWireShellItem);
    expect(server.environment().Replica.Shell.Threads[THREAD_ID]).toBeUndefined();
    expect(server.thread()).toBeDefined();
    expect(server.environment().Local.ThreadSessions[THREAD_ID]!.Draft).toBe("half a thought");
  });

  it("closing keeps the session and retires the stream; reopening resumes nothing stale", async () => {
    const server = await connect();
    await server.open();
    expect(server.runtime.resources().some((row) => row.key === "Thread/Stream")).toBe(true);
    await server.runtime.dispatch(setDraft, server.sessionId(), "kept");
    await server.runtime.dispatch(closeThread, server.envId(), THREAD_ID);
    expect(server.thread()).toBeUndefined();
    expect(server.runtime.resources().some((row) => row.key === "Thread/Stream")).toBe(false);
    expect(server.environment().Local.ThreadSessions[THREAD_ID]!.Draft).toBe("kept");
  });

  it("thread.deleted removes the replica row and the session", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const gone = server.disposed(server.sessionId());
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("thread.deleted", {}),
    } as IWireThreadItem);
    await gone;
    expect(server.thread()).toBeUndefined();
    expect(server.environment().Local.ThreadSessions[THREAD_ID]).toBeUndefined();
  });

  it("reopens a stream that ended on a timer, unless its own action failed", async () => {
    const server = await connect();
    await server.open();
    const opened: string[] = [];
    server.runtime.on("record", (record) => {
      if (record.kind === "effect" && record.type === "openResource")
        opened.push((record.descriptor as { key: string }).key);
    });
    const { runtime } = server;
    const failed = { $Ended: { reason: "failed" } };
    const actionFailed = { $Ended: { reason: "action-failed" } };
    await fireResource(runtime, server.openId(), "Thread/Stream", failed);
    expect(runtime.timers(server.openId())).toMatchObject([{ action: "Thread/Reopen" }]);
    await fireTimer(runtime, server.openId(), reopenThread);
    expect(runtime.timers(server.openId())).toEqual([]);
    expect(opened).toEqual(["Thread/Stream"]);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await fireResource(runtime, server.openId(), "Thread/Stream", actionFailed);
    expect(runtime.timers(server.openId())).toEqual([]);

    await fireResource(runtime, server.shellId(), "Shell/Stream", failed);
    expect(runtime.timers(server.shellId())).toMatchObject([{ action: "Shell/Reopen" }]);
    await fireTimer(runtime, server.shellId(), reopenShell);
    expect(runtime.timers(server.shellId())).toEqual([]);
    expect(opened).toEqual(["Thread/Stream", "Shell/Stream"]);
    await server.sendShell({
      kind: "snapshot",
      snapshot: { snapshotSequence: 1, projects: [], threads: [] },
    } as unknown as IWireShellItem);
    await fireResource(runtime, server.shellId(), "Shell/Stream", actionFailed);
    expect(runtime.timers(server.shellId())).toEqual([]);

    const configTimers = () =>
      runtime.timers(server.envId()).filter((row) => row.action === "Server/ConfigReopen");
    await fireResource(runtime, server.envId(), "Server/Config", failed);
    expect(configTimers()).toHaveLength(1);
    await fireTimer(runtime, server.envId(), ConfigReopen);
    expect(configTimers()).toEqual([]);
    expect(opened).toEqual(["Thread/Stream", "Shell/Stream", "Server/Config"]);
    await fireResource(runtime, server.envId(), "Server/Config", actionFailed);
    expect(configTimers()).toEqual([]);
  });
});

describe("runs", () => {
  it("treats the active run as latest, past a later cancelled queued run", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("r5", 5, "running"), run("r6", 6, "cancelled"), run("r7", 7, "queued")],
        },
        1,
      ),
    );
    const latest = () => server.runtime.select(latestRun, server.thread())?.id;
    expect(latest()).toBe("r5");
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("r5", 5, "completed")),
    } as IWireThreadItem);
    expect(latest()).toBe("r6");
  });
});

describe("work started by events", () => {
  it("looks up related threads' titles once for each set the thread's lineage needs", async () => {
    const asked: string[][] = [];
    const server = await connect({
      commands: {
        threadTitles: (effect: { ThreadIds: string[] }) => {
          asked.push(effect.ThreadIds);
          return { Titles: Object.fromEntries(effect.ThreadIds.map((id) => [id, `Title ${id}`])) };
        },
      },
    });
    await server.open();
    const projection = emptyProjection();
    const forkOf = (parent: string) => ({
      ...projection.thread,
      lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent: "fork" },
      forkedFrom: { type: "run", threadId: parent, runId: "run-1" },
    });
    await server.sendThread(snapshotOf({ ...projection, thread: forkOf("gone") } as never, 1));
    await settled();
    expect(asked).toEqual([["gone"]]);
    expect(server.thread().LineageTitles).toEqual({ Key: "gone", Titles: { gone: "Title gone" } });

    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("message.updated", message("m-1", "run-1", "hi")),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("thread.metadata-updated", { ...forkOf("gone"), title: "Renamed" }),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual([["gone"]]);

    await server.sendThread({
      kind: "event",
      sequence: 4,
      event: event("thread.metadata-updated", forkOf("elsewhere")),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual([["gone"], ["elsewhere"]]);

    const shellSnapshot = (sequence: number, threads: unknown[]) =>
      ({
        kind: "snapshot",
        snapshot: { snapshotSequence: sequence, projects: [], threads, archivedThreads: [] },
      }) as unknown as IWireShellItem;
    await server.sendShell(shellSnapshot(1, [{ ...thread("kept"), title: "Kept" }]));
    await server.sendThread({
      kind: "event",
      sequence: 5,
      event: event("thread.metadata-updated", forkOf("kept")),
    } as IWireThreadItem);
    await settled();
    expect(asked).toHaveLength(2);
    await server.sendShell(shellSnapshot(2, []));
    await settled();
    expect(asked).toEqual([["gone"], ["elsewhere"], ["kept"]]);
  });

  it("keeps a related thread's looked-up title when the lookup starts again before the server answers", async () => {
    const answers: (() => void)[] = [];
    const server = await connect({
      commands: {
        threadTitles: (effect: { ThreadIds: string[] }) =>
          new Promise((resolve) =>
            answers.push(() =>
              resolve({
                Titles: Object.fromEntries(effect.ThreadIds.map((id) => [id, `Title ${id}`])),
              }),
            ),
          ),
      },
    });
    await server.open();
    const projection = emptyProjection();
    const forkOfGone = {
      ...projection.thread,
      lineage: { rootThreadId: "gone", parentThreadId: "gone", relationshipToParent: "fork" },
      forkedFrom: { type: "run", threadId: "gone", runId: "run-1" },
    };
    await server.sendThread(snapshotOf({ ...projection, thread: forkOfGone } as never, 1));
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("thread.metadata-updated", { ...forkOfGone, title: "Renamed" }),
    } as IWireThreadItem);
    for (const answer of answers) answer();
    await settled();
    expect(server.thread().LineageTitles).toEqual({ Key: "gone", Titles: { gone: "Title gone" } });
  });

  it("asks for a related thread's title again at the next lineage event after a failed lookup, and not before", async () => {
    let refused = true;
    let asked = 0;
    const server = await connect({
      commands: {
        threadTitles: () => {
          asked += 1;
          if (refused) throw serverFailure("The connection dropped.");
          return { Titles: { gone: "Title gone" } };
        },
      },
    });
    await server.open();
    const forkOfGone = {
      ...emptyProjection().thread,
      lineage: { rootThreadId: "gone", parentThreadId: "gone", relationshipToParent: "fork" },
      forkedFrom: { type: "run", threadId: "gone", runId: "run-1" },
    };
    const rename = (sequence: number, title: string) =>
      server.sendThread({
        kind: "event",
        sequence,
        event: event("thread.metadata-updated", { ...forkOfGone, title }),
      } as IWireThreadItem);
    await server.sendThread(snapshotOf({ ...emptyProjection(), thread: forkOfGone } as never, 1));
    await settled();
    expect(asked).toBe(1);
    expect(lineageTitles(server.thread(), ["gone"])).toBe("failed");

    refused = false;
    await rename(2, "Renamed");
    await settled();
    expect(asked).toBe(2);
    expect(lineageTitles(server.thread(), ["gone"])).toEqual({ gone: "Title gone" });
    await rename(3, "Renamed again");
    await settled();
    expect(asked).toBe(2);
  });
});

describe("reconnect", () => {
  it("keeps the data on screen, skips what it has, and applies what it missed", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(snapshotOf(longThread(3), 5));
    await server.sendThread({ kind: "synchronized" });
    const node = server.thread();
    await fireResource(server.runtime, server.openId(), "Thread/Stream", { Resubscribing: true });
    const synchronized = () => server.runtime.select(threadSynchronized, server.thread());
    expect(synchronized()).toBe(false);
    expect(server.thread().Timeline).toEqual(["item-0", "item-1", "item-2"]);

    await server.sendThread({
      kind: "event",
      sequence: 5,
      event: event("turn-item.updated", commandItem("stale", "run-0", 9)),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 6,
      event: event("turn-item.updated", commandItem("missed", "run-0", 9)),
    } as IWireThreadItem);
    await server.sendThread({ kind: "synchronized" });
    expect(server.thread()).toBe(node);
    expect(server.thread().Timeline).toEqual(["item-0", "item-1", "item-2", "missed"]);
    expect(server.thread().LastSequence).toBe(6);
    expect(synchronized()).toBe(true);
    const row = server.runtime.resources().find((resource) => resource.key === "Thread/Stream");
    expect(row?.resumeFrom).toBe("LastSequence");
  });
});
