import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IForceStop, IForceStopped } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import {
  commandItem,
  emptyProjection,
  localRow,
  run,
  snapshotOf,
  thread,
  THREAD_ID,
} from "./testing/threadFixture";
import { forceStop, threadNow } from "./threadNow";

const START = "2026-01-01T00:00:00.000Z";

const asking = (kind: string) => ({ id: "request", kind, createdAt: START });

const child = (id: string, lineage: object, extra: object = {}) => ({
  ...thread(id),
  title: id,
  status: "running",
  latestRunId: "run-1",
  activeRunId: "run-1",
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: THREAD_ID, parentThreadId: THREAD_ID, ...lineage },
  ...extra,
});
const subagent = { relationshipToParent: "subagent" };
const sideChat = { relationshipToParent: "fork", sideChat: true };

const interrupt = (id: string, runId: string, ordinal: number, extra: object = {}) =>
  ({
    ...commandItem(id, runId, ordinal),
    type: "run_interrupt_request",
    message: "stop",
    startedAt: START,
    ...extra,
  }) as never;

async function opened({
  children = [],
  parent = {},
  runs = [run("run-1", 1)],
  items = [],
  rows = items,
  forceStopped = () => ({ Outcome: "released", SharedWith: 0 }),
}: {
  children?: object[];
  parent?: object;
  runs?: ReturnType<typeof run>[];
  items?: ReturnType<typeof commandItem>[];
  rows?: ReturnType<typeof commandItem>[];
  forceStopped?: (effect: IForceStop) => IForceStopped;
} = {}) {
  const server = await connect({ commands: { forceStop: forceStopped } });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
      threads: [
        {
          ...thread(),
          status: "completed",
          latestRunId: "run-1",
          activeRunId: null,
          pendingRuntimeRequest: null,
          ...parent,
        },
        ...children,
      ],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(
    snapshotOf(
      {
        ...emptyProjection(),
        runs,
        turnItems: items,
        visibleTurnItems: rows.map((item, index) => localRow(item, index)),
      },
      1,
    ),
  );
  await settled();
  return {
    server,
    now: () => server.runtime.select(threadNow, server.session()),
    forceStop: async () => {
      await server.runtime.dispatch(forceStop, server.sessionId(), "run-1");
      await settled();
      return server.takeToasts();
    },
  };
}

describe("threadNow", () => {
  it("lists subagents at any depth and side chats that wait on the user", async () => {
    const at = await opened({
      children: [
        child(
          "grandchild",
          { ...subagent, parentThreadId: "quiet" },
          {
            pendingRuntimeRequest: asking("user_input"),
          },
        ),
        child("quiet", subagent),
        child("side", sideChat, { status: "idle", pendingRuntimeRequest: asking("command") }),
        child(
          "elsewhere",
          { ...subagent, parentThreadId: "other" },
          {
            pendingRuntimeRequest: asking("command"),
          },
        ),
      ],
    });
    expect(at.now().Children).toEqual([
      { ThreadId: "side", Title: "side", SideChat: true, Request: "approval" },
      { ThreadId: "grandchild", Title: "grandchild", SideChat: false, Request: "user_input" },
    ]);
  });

  it("leaves the children out while the thread itself waits on the user", async () => {
    const at = await opened({
      children: [child("agent", subagent, { pendingRuntimeRequest: asking("command") })],
      parent: { pendingRuntimeRequest: asking("user_input") },
    });
    expect(at.now().Children).toEqual([]);
  });

  it("follows a Stop from asked, to unanswered, to done", async () => {
    const runs = [run("run-0", 1), run("run-1", 2, "running")];
    const stop = (...items: ReturnType<typeof commandItem>[]) => opened({ runs, items });
    const asked = await stop(interrupt("old", "run-0", 1), interrupt("stop", "run-1", 2));
    expect(asked.now().Stop).toEqual({
      RunId: "run-1",
      RequestedAt: START,
      Unresponsive: false,
    });
    const unanswered = await stop(interrupt("stop", "run-1", 2, { unresponsiveAt: START }));
    expect(unanswered.now().Stop?.Unresponsive).toBe(true);
    const done = await stop(
      interrupt("stop", "run-1", 2, { unresponsiveAt: START }),
      interrupt("done", "run-1", 3, { type: "run_interrupt_result" }),
    );
    expect(done.now().Stop).toBeNull();
    const older = await stop(interrupt("old", "run-0", 1, { unresponsiveAt: START }));
    expect(older.now().Stop).toBeNull();
  });

  it("finds a Stop the snapshot sent outside its window", async () => {
    const at = await opened({
      runs: [run("run-1", 1, "running")],
      items: [interrupt("stop", "run-1", 1), commandItem("later", "run-1", 2)],
      rows: [commandItem("later", "run-1", 2)],
    });
    expect(at.now().Stop?.RunId).toBe("run-1");
  });

  it("shows an unanswered Stop of an ended run only while its background work goes on", async () => {
    const items = [interrupt("stop", "run-1", 1, { unresponsiveAt: START })];
    expect((await opened({ items })).now().Stop).toBeNull();
    const at = await opened({
      items,
      parent: { pendingBackgroundTasks: [{ taskId: "a", kind: "command" }] },
    });
    expect(at.now().Stop?.Unresponsive).toBe(true);
  });

  it("names the run it force stops, and says what became of the agent", async () => {
    const sent: IForceStop[] = [];
    const answering = (answer: IForceStopped) =>
      opened({
        forceStopped: (effect) => {
          sent.push(effect);
          return answer;
        },
      });
    const released = await answering({ Outcome: "released", SharedWith: 0 });
    expect(await released.forceStop()).toEqual([]);
    expect(sent).toMatchObject([{ ThreadId: THREAD_ID, RunId: "run-1" }]);
    const shared = await answering({ Outcome: "shared", SharedWith: 2 });
    expect(await shared.forceStop()).toEqual([
      {
        Kind: "info",
        Title: "Turn stopped; the agent process kept running",
        Description: "It is shared with 2 working threads. Stop those to free it.",
      },
    ]);
    const refused = await opened({
      forceStopped: () => {
        throw serverFailure("A new turn started, so nothing was force stopped.");
      },
    });
    expect(await refused.forceStop()).toEqual([
      {
        Kind: "error",
        Title: "Could not force stop the agent",
        Description: "A new turn started, so nothing was force stopped.",
      },
    ]);
  });
});
