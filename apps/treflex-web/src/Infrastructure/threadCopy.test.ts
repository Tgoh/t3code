import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
  ThreadId,
} from "@t3tools/contracts";
import { fireResource, fireTimer, settled } from "treflex";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { selectThread, threadCommand } from "../Environment";
import {
  Keep,
  pendingApprovalIds,
  Reopen,
  threadSynchronized,
  timelineEntries,
} from "../OpenThread";
import { answerRequest } from "../RuntimeRequest";
import { stopRun } from "../ThreadSession";
import { connect, copy, type IEffectStubs } from "../testing/server";
import { ENVIRONMENT_ID, sessionSwap, startResource } from "../testing/sessionSwap";
import {
  assistantItem,
  emptyProjection,
  event,
  longThread,
  run,
  snapshotOf,
  THREAD_ID,
  waitingOnApprovals,
} from "../testing/threadFixture";
import { checkedCopy, type IThreadCopy } from "./threadCopy";
import { threadStream } from "./threadStream";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
const device = vi.hoisted(() => ({ copy: null as unknown }));
vi.mock("./deviceCache", () => ({
  readCopy: async () => device.copy,
}));
const page = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("./boundedThread", () => ({ readBoundedThread: async () => page.answer }));
beforeEach(() => {
  device.copy = null;
  page.answer = null;
});

async function keeping(commands: IEffectStubs = {}) {
  const kept: IThreadCopy[] = [];
  const dropped: string[] = [];
  const server = await connect({
    commands: {
      keepThread: (effect) => void kept.push(copy(effect.Copy)),
      dropThreadCopy: (effect) => void dropped.push(effect.ThreadId),
      ...commands,
    },
  });
  await server.open();
  const keep = async () => {
    await fireTimer(server.runtime, server.openId(), Keep);
    await settled();
  };
  const showCopy = (Copy: IThreadCopy) =>
    fireResource(server.runtime, server.openId(), "Thread/Stream", { Copy });
  const settlings: string[] = [];
  server.runtime.on("record", (record) => {
    if (record.kind === "action:start" && record.label === "settleQuestions")
      settlings.push(record.actionId);
  });
  return { ...server, kept, dropped, keep, showCopy, settlings };
}

const copyOf = (projection: IThreadCopy["projection"], snapshotSequence: number): IThreadCopy => ({
  snapshotSequence,
  projection,
});

describe("keeping a thread on the device", () => {
  it("keeps a thread that reads back as it was", async () => {
    const first = await keeping();
    const history = { historyCursor: "older", hasMoreHistory: true, latestLocalTurnOrdinal: 8 };
    await first.sendThread({ ...snapshotOf(longThread(9), 5), ...history });
    await first.sendThread({
      kind: "event",
      sequence: 6,
      event: event("turn-item.updated", assistantItem("item-9", "run-2", 9, "last")),
    });
    await first.sendThread({ kind: "synchronized" });
    await first.keep();
    expect(first.kept).toHaveLength(1);
    expect(first.kept[0]).toMatchObject({
      ...history,
      snapshotSequence: 6,
      latestLocalTurnOrdinal: 9,
    });

    const second = await keeping();
    await second.showCopy(first.kept[0]!);
    expect(timelineEntries(second.thread())).toEqual(timelineEntries(first.thread()));
    expect(second.thread().LastSequence).toBe(6);
    expect(second.runtime.select(threadSynchronized, second.thread())).toBe(false);
  });

  it("keeps a working thread only when it's left", async () => {
    const server = await keeping();
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1, "running")] }, 5),
    );
    await server.sendThread({ kind: "synchronized" });
    await server.keep();
    expect(server.kept).toEqual([]);
    await server.runtime.dispatch(selectThread, server.envId(), "thread-2");
    await server.keep();
    expect(server.kept).toHaveLength(1);
    expect(server.runtime.timers().some((row) => row.action === "Thread/Keep")).toBe(false);
  });

  it("drops a deleted thread's copy, and doesn't keep the thread again as it's left", async () => {
    const server = await keeping();
    await server.sendThread(snapshotOf(longThread(3), 5));
    await server.sendThread({ kind: "synchronized" });
    await server.runtime.dispatch(threadCommand, server.envId(), THREAD_ID, { Kind: "delete" });
    await settled();
    expect(server.dropped).toEqual([THREAD_ID]);
    expect(server.runtime.timers().some((row) => row.action === "Thread/Keep")).toBe(false);
  });
});

describe("a thread shown from its copy", () => {
  it("shows its requests, but answers none until the server has caught the thread up", async () => {
    const answers: string[] = [];
    const server = await keeping({
      respondRequest: (effect) => void answers.push(effect.RequestId),
    });
    await server.showCopy(copyOf(waitingOnApprovals(["ask-1", "ask-2"]), 5));
    const approvals = () => server.runtime.select(pendingApprovalIds, server.thread());
    const accept = () =>
      server.runtime.dispatch(
        answerRequest,
        server.thread().RuntimeRequests["ask-2"]!.$Id,
        ENVIRONMENT_ID,
        THREAD_ID,
        "accept",
        null,
      );
    expect(approvals()).toEqual(["ask-1", "ask-2"]);
    await accept();
    expect(answers).toEqual([]);
    const answered = waitingOnApprovals(["ask-1"]).runtimeRequests[0]!;
    await server.sendThread({
      kind: "event",
      sequence: 6,
      event: event("runtime-request.updated", { ...answered, status: "resolved" }),
    });
    expect(approvals()).toEqual(["ask-2"]);
    await server.sendThread({ kind: "synchronized" });
    await accept();
    expect(answers).toEqual(["ask-2"]);
  });

  it("stops nothing until the server has caught the thread up", async () => {
    let stops = 0;
    const server = await keeping({ stopThread: () => void (stops += 1) });
    await server.showCopy(copyOf({ ...emptyProjection(), runs: [run("run-1", 1, "running")] }, 5));
    const stop = () => server.runtime.dispatch(stopRun, server.sessionId());
    await stop();
    expect(stops).toBe(0);
    await server.sendThread({ kind: "synchronized" });
    await stop();
    expect(stops).toBe(1);
  });

  it("settles work that ended with no event to say so", async () => {
    const projection = longThread(2);
    const working = projection.turnItems[1]!;
    working.status = "running";
    const asked: string[] = [];
    const server = await keeping({
      turnItem: (effect) => {
        asked.push(effect.ItemId);
        return { ...working, status: "completed" };
      },
    });
    await server.showCopy(copyOf(projection, 5));
    expect(asked).toEqual([]);
    await server.sendThread({ kind: "synchronized" });
    await settled();
    expect(asked).toEqual([working.id]);
    expect(server.thread().TurnItems[working.id]!.status).toBe("completed");
  });

  it("asks for a new snapshot when what follows its copy can't be applied", async () => {
    const server = await keeping();
    await server.showCopy(copyOf(longThread(3), 5));
    await fireResource(server.runtime, server.openId(), "Thread/Stream", {
      $Ended: { reason: "action-failed" },
    } as never);
    expect(server.dropped).toEqual([THREAD_ID]);
    expect(server.thread().LastSequence).toBe(0);
    expect(server.thread().Timeline).toHaveLength(3);
    const timers = () => server.runtime.timers(server.openId()).map((timer) => timer.action);
    expect(timers()).toContain("Thread/Reopen");
  });

  it("reopens once without the copy when nothing could be applied", async () => {
    const server = await keeping();
    const fail = () =>
      fireResource(server.runtime, server.openId(), "Thread/Stream", {
        $Ended: { reason: "action-failed" },
      } as never);
    const reopens = () =>
      server.runtime.timers(server.openId()).some((timer) => timer.action === "Thread/Reopen");
    await fail();
    expect(server.dropped).toEqual([THREAD_ID]);
    expect(reopens()).toBe(true);
    await fireTimer(server.runtime, server.openId(), Reopen);
    await fail();
    expect(server.dropped).toHaveLength(1);
    expect(reopens()).toBe(false);
  });

  it("drops a copy that's ahead of the server's own snapshot", async () => {
    const server = await keeping();
    await server.showCopy(copyOf(longThread(3), 9));
    await server.sendThread(snapshotOf(longThread(2), 4));
    expect(server.dropped).toEqual([THREAD_ID]);
  });

  it("settles stored answers only against what the server confirmed", async () => {
    const server = await keeping();
    await server.showCopy(copyOf(waitingOnApprovals(["ask-1"]), 5));
    const asked = waitingOnApprovals(["ask-1"]).runtimeRequests[0]!;
    await server.sendThread({
      kind: "event",
      sequence: 6,
      event: event("runtime-request.updated", { ...asked, status: "resolved" }),
    });
    await settled();
    expect(server.settlings).toEqual([]);
    await server.sendThread({ kind: "synchronized" });
    await settled();
    expect(server.settlings).toHaveLength(1);
  });

  it("gives way to a snapshot, and never replaces what the server sent", async () => {
    const server = await keeping();
    await server.showCopy(copyOf(longThread(3), 5));
    await server.sendThread(snapshotOf(longThread(6), 9));
    await server.showCopy(copyOf(longThread(3), 5));
    expect(server.thread().Timeline).toHaveLength(6);
    expect(server.thread().LastSequence).toBe(9);
  });
});

describe("the thread stream", () => {
  const start = () => {
    const sessions = sessionSwap();
    const resource = startResource((r) =>
      threadStream({ EnvironmentId: ENVIRONMENT_ID, ThreadId: THREAD_ID }, r),
    );
    const opened = sessions.current.opened(ORCHESTRATION_V2_WS_METHODS.subscribeThread);
    return { resource, opened };
  };

  it("shows the copy first, then resumes from it", async () => {
    device.copy = copyOf(emptyProjection(), 12);
    const { resource, opened } = start();
    try {
      expect(await opened).toMatchObject({ afterSequence: 12 });
      expect(resource.messages.map((message) => Object.keys(message as object)[0])).toEqual([
        "Copy",
        "Resubscribing",
      ]);
    } finally {
      resource.close();
    }
  });

  it("asks for a snapshot without a copy, and behind one whose subagent was working", async () => {
    const subagents = [{ id: "sub-1", status: "running" }];
    const working = copyOf({ ...emptyProjection(), subagents } as never, 12);
    for (const held of [null, working]) {
      device.copy = held;
      const { resource, opened } = start();
      expect(await opened).not.toHaveProperty("afterSequence");
      expect(resource.messages).toHaveLength(held === null ? 1 : 2);
      resource.close();
    }
  });

  it.each([
    ["shows the page read over HTTP", copyOf(emptyProjection(), 9), ["Resubscribing", "Item"]],
    ["says the thread is missing", "missing", ["Resubscribing", "Missing"]],
    ["says it failed when HTTP can't be read either", null, ["Resubscribing", "Failed"]],
  ] as const)("%s when the socket refuses the thread", async (_name, answer, expected) => {
    page.answer = answer;
    const sessions = sessionSwap();
    sessions.current.refuse(
      ORCHESTRATION_V2_WS_METHODS.subscribeThread,
      new OrchestrationV2GetThreadProjectionError({
        threadId: ThreadId.make(THREAD_ID),
        message: "It could not be read.",
      }),
    );
    const resource = startResource((r) =>
      threadStream({ EnvironmentId: ENVIRONMENT_ID, ThreadId: THREAD_ID }, r),
    );
    try {
      await resource.until(() => resource.messages.length >= expected.length);
      expect(resource.messages.map((message) => Object.keys(message as object)[0])).toEqual(
        expected,
      );
      if (answer !== null && answer !== "missing")
        expect(resource.messages.at(-1)).toMatchObject({
          Item: { kind: "snapshot", snapshotSequence: 9 },
        });
    } finally {
      resource.close();
    }
  });
});

it("refuses a copy that doesn't match the wire's schema", () => {
  expect(checkedCopy(copyOf(emptyProjection(), 1), THREAD_ID)).toMatchObject({
    snapshotSequence: 1,
  });
  expect(() => checkedCopy(copyOf(emptyProjection(), 1), "thread-2")).toThrow();
  const { runs: _runs, ...partial } = emptyProjection();
  expect(() => checkedCopy({ snapshotSequence: 1, projection: partial }, THREAD_ID)).toThrow();
});
