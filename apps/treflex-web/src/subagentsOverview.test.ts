import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { subagentsHost } from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { SUBAGENTS_SURFACE, surfaceId } from "./RightPanel";
import { compactPreview, subagentsOverview, subagentsTab } from "./subagentsOverview";
import { configSnapshot, connect, type IStoredDrafts, replayProvider } from "./testing/server";
import { emptyProjection, run, snapshotOf, thread, THREAD_ID } from "./testing/threadFixture";
import { closeSurfaces, openSubagents, retryFamily } from "./ThreadSession";

const START = "2026-01-01T00:00:00.000Z";
const END = "2026-01-01T00:01:30.000Z";

const row = (id: string, parentThreadId: string | null = THREAD_ID, extra: object = {}) => ({
  ...thread(id),
  title: `Thread ${id}`,
  createdAt: START,
  updatedAt: END,
  status: "completed",
  archivedAt: null,
  latestRunId: null,
  activeRunId: null,
  pendingRuntimeRequest: null,
  lineage: {
    rootThreadId: THREAD_ID,
    parentThreadId,
    relationshipToParent: parentThreadId === null ? null : "subagent",
  },
  ...extra,
});

const task = (id: string, childThreadId: string | null, status: string, extra: object = {}) => ({
  id,
  threadId: THREAD_ID,
  runId: "run-1",
  childThreadId,
  origin: "app_owned",
  driver: "claudeAgent",
  providerInstanceId: "claudeAgent",
  status,
  title: null,
  prompt: `Prompt ${id}`,
  model: null,
  result: null,
  progress: null,
  startedAt: START,
  completedAt: status === "running" ? null : END,
  updatedAt: END,
  ...extra,
});

async function opened({
  shells = [],
  tasks = [],
  family = () => [],
  stored,
}: {
  shells?: object[];
  tasks?: object[];
  family?: () => object[];
  stored?: IStoredDrafts;
} = {}) {
  const asked: string[] = [];
  const reads = { Down: false };
  const server = await connect({
    ...(stored === undefined ? {} : { stored }),
    commands: {
      threadCommand: (_effect: { ThreadId: string; Command: IThreadCommand }) => {},
      threadFamily: (effect: { ThreadId: string }) => {
        asked.push(effect.ThreadId);
        if (reads.Down) throw serverFailure("down");
        return { SnapshotSequence: 1, Threads: family() };
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: { ...snapshot.config, shellThreadFamilies: true },
  });
  const sendShells = async () => {
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
        threads: [row(THREAD_ID, null), ...shells],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    await settled();
  };
  await sendShells();
  await server.open();
  await server.sendThread(
    snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1)], subagents: tasks } as never, 1),
  );
  await settled();
  const { runtime } = server;
  const then = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  const overview = () => runtime.select(subagentsOverview, server.session());
  return {
    server,
    asked,
    reads,
    sendShells,
    overview,
    listed: () => overview().Rows.map((held) => [held.ThreadId, held.Depth, held.ShownStatus]),
    tab: () => runtime.select(subagentsTab, server.session()),
    host: () => runtime.select(subagentsHost, server.environment()),
    tabs: () => server.session().Panels.Right.Surfaces.map(surfaceId),
    show: () => then(runtime.dispatch(openSubagents, server.sessionId())),
    retry: () => then(runtime.dispatch(retryFamily, server.sessionId())),
    close: () => then(runtime.dispatch(closeSurfaces, server.sessionId(), [SUBAGENTS_SURFACE])),
    remove: async (threadId: string) => {
      await server.sendShell({
        kind: "thread.removed",
        sequence: 2,
        threadId,
      } as unknown as IWireShellItem);
      await settled();
    },
  };
}

describe("the Subagents tab", () => {
  it("isn't offered for a thread without subagents", async () => {
    const app = await opened();
    expect(app.tab()).toEqual({ Available: false, Status: null });
    expect(app.host()).toBeNull();
  });

  it("adds the idle subagents the sidebar's list leaves out, nested under their parents", async () => {
    const app = await opened({
      shells: [row("busy", THREAD_ID, { status: "running", activityRunStatus: "running" })],
      tasks: [task("one", "busy", "running"), task("two", "done", "completed")],
      family: () => [row("done"), row("nested", "done")],
    });
    expect(app.tab()).toEqual({ Available: true, Status: "running" });
    expect(app.host()).toBe(app.server.sessionId());
    expect(app.asked).toEqual([]);

    await app.show();
    expect(app.asked).toEqual([THREAD_ID]);
    expect(app.tabs()).toEqual([SUBAGENTS_SURFACE]);
    expect(app.listed()).toEqual([
      ["busy", 0, "running"],
      ["done", 0, "completed"],
      ["nested", 1, "completed"],
    ]);
    expect(app.overview()).toMatchObject({ Read: "settled", Loading: false });
    expect(app.overview().Summary).toContain("3 subagents");
  });

  it("drops a subagent deleted after the read", async () => {
    const app = await opened({
      tasks: [task("one", "done", "completed"), task("two", "gone", "completed")],
      family: () => [row("done"), row("gone")],
    });
    await app.show();
    expect(app.listed()).toHaveLength(2);
    await app.remove("gone");
    expect(app.listed()).toEqual([["done", 0, "completed"]]);
  });

  it("keeps its rows when a later read fails, and reads again when asked", async () => {
    const app = await opened({
      tasks: [task("one", "done", "completed")],
      family: () => [row("done")],
    });
    await app.show();
    app.reads.Down = true;
    await app.sendShells();
    expect(app.asked).toHaveLength(2);
    expect(app.overview().Read).toBe("failed");
    expect(app.listed()).toEqual([["done", 0, "completed"]]);

    app.reads.Down = false;
    await app.retry();
    expect(app.overview().Read).toBe("settled");
  });

  it("reads again after a reconnect only once it's on screen", async () => {
    const app = await opened({ family: () => [row("done")] });
    await app.show();
    await app.close();
    await app.sendShells();
    expect(app.asked).toHaveLength(1);
    await app.show();
    expect(app.asked).toHaveLength(2);
  });

  it("comes back with its list after a reload", async () => {
    const before = await opened({ family: () => [row("done")] });
    await before.show();
    const after = await opened({ stored: before.server.stored, family: () => [row("done")] });
    expect(after.tabs()).toEqual([SUBAGENTS_SURFACE]);
    expect(after.listed()).toEqual([["done", 0, "completed"]]);
  });
});

it("previews an answer without its Markdown or the note about the model", () => {
  expect(
    compactPreview(
      "Requested model opus; the provider reported running haiku. **Read** [the docs](https://a.b) and `x[0]`",
    ),
  ).toBe("Read the docs and x[0]");
  expect(compactPreview("")).toBeNull();
});
