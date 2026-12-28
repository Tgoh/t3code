import { BACKGROUND_WORK_STOP_RETRY_AFTER_MS } from "@t3tools/client-runtime/state/thread-execution";
import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  backgroundWork,
  outputKey,
  stopBackgroundWork,
  stoppingBackgroundWork,
  toggleBackgroundDetails,
} from "./backgroundWork";
import type { IStopThread } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect, streamingConfig } from "./testing/server";
import { emptyProjection, run, snapshotOf, thread, THREAD_ID } from "./testing/threadFixture";

const START = "2026-01-01T00:00:00.000Z";

const command = (id: string, input: string, status = "running", runId = "run-1") => ({
  id,
  threadId: THREAD_ID,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status,
  title: null,
  startedAt: START,
  completedAt: null,
  updatedAt: START,
  type: "command_execution",
  input,
});

const pending = (taskId: string, extra: object = {}) => ({ taskId, kind: "command", ...extra });

async function opened(
  tasks: object[],
  {
    items = [],
    live = false,
    refuse = false,
  }: { items?: object[]; live?: boolean; refuse?: boolean } = {},
) {
  const stops: string[] = [];
  const server = await connect({
    commands: {
      stopThread: (effect: IStopThread) => {
        if (refuse) throw serverFailure("no");
        stops.push(effect.ThreadId);
      },
    },
  });
  let sequence = 1;
  const sendTasks = async (pendingBackgroundTasks: object[]) => {
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: sequence++,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          {
            ...thread(),
            status: live ? "running" : "completed",
            latestRunId: "run-1",
            activeRunId: live ? "run-2" : null,
            pendingRuntimeRequest: null,
            pendingBackgroundTasks,
          },
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await settled();
  };
  await sendTasks(tasks);
  await server.open();
  const runs = live ? [run("run-1", 1), run("run-2", 2, "running")] : [run("run-1", 1)];
  await server.sendThread(snapshotOf({ ...emptyProjection(), runs, turnItems: items } as never, 1));
  await settled();
  const dispatched = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return {
    server,
    stops,
    sendTasks,
    work: () => server.runtime.select(backgroundWork, server.session()),
    stopping: () => server.runtime.select(stoppingBackgroundWork, server.session()),
    stop: () => dispatched(server.runtime.dispatch(stopBackgroundWork, server.sessionId())),
    toggle: () =>
      dispatched(server.runtime.dispatch(toggleBackgroundDetails, server.sessionId(), "work")),
    outputs: () => Object.keys(server.session().CommandOutputs),
  };
}

describe("backgroundWork", () => {
  it("shows nothing for a thread with nothing in the background", async () => {
    const at = await opened([]);
    expect(at.work()).toMatchObject({ User: null, Work: null });
  });

  it("gives work only the person can finish its own line", async () => {
    const at = await opened([
      pending("dev", { description: "vp run dev" }),
      pending("login", { description: "Wait for sign-in", awaited: true, needsUserAction: true }),
    ]);
    expect(at.work()).toMatchObject({
      User: { Title: "Waiting on you", Description: "Wait for sign-in" },
      Work: { Title: "Running · vp run dev" },
    });
  });

  it("lists an earlier turn's command, not the live turn's own, while a turn runs", async () => {
    const at = await opened([], {
      live: true,
      items: [command("old", "vp run dev"), command("new", "ls", "running", "run-2")],
    });
    expect(at.work().Work?.Others.map((task) => task.Id)).toEqual(["old"]);
    expect(at.work().TurnLive).toBe(true);
  });

  it("offers Details only for what the line leaves out", async () => {
    const plain = await opened([pending("a", { description: "sleep 9", command: "sleep 9" })]);
    expect(plain.work().Work?.Repeats).toBe(true);
    const described = await opened([
      pending("a", { description: "Wait a bit", command: "sleep 9" }),
    ]);
    expect(described.work().Work?.Repeats).toBe(false);
  });

  it("streams a running command's output while its details are open", async () => {
    const at = await opened([pending("a", { itemId: "a", description: "vp run dev" })], {
      items: [command("a", "vp run dev")],
    });
    await at.server.sendConfig(streamingConfig());
    expect(at.outputs()).toEqual([]);
    await at.toggle();
    expect(at.outputs()).toEqual([outputKey("a")]);
    await at.toggle();
    expect(at.outputs()).toEqual([]);
  });

  it("asks for no output from a server that doesn't stream it", async () => {
    const at = await opened([pending("a", { itemId: "a", description: "vp run dev" })], {
      items: [command("a", "vp run dev")],
    });
    await at.toggle();
    expect(at.outputs()).toEqual([]);
  });

  it("stays Stopping until the stopped work leaves the list", async () => {
    const at = await opened([pending("a")]);
    await at.stop();
    expect(at.stops).toEqual([THREAD_ID]);
    expect(at.stopping()).toBe(true);
    expect(at.server.runtime.timers(at.server.sessionId())).toMatchObject([
      { action: "BackgroundStop/Timeout", everyMs: BACKGROUND_WORK_STOP_RETRY_AFTER_MS },
    ]);
    await at.sendTasks([pending("b")]);
    expect(at.stopping()).toBe(false);
  });

  it("offers Stop again after a refusal", async () => {
    const at = await opened([pending("a")], { refuse: true });
    await at.stop();
    expect(at.stopping()).toBe(false);
    expect(at.server.takeToasts()).toEqual([
      { Kind: "error", Title: "Could not stop background work", Description: "no" },
    ]);
  });
});
