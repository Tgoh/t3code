import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { newThread, selectThread } from "./Environment";
import type { IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openView } from "./Settings";
import { type ISendFollow, send, setDraft } from "./ThreadSession";
import { connect } from "./testing/server";

const row = (id: string, createdAt: string) => ({
  id,
  projectId: "a",
  createdAt,
  updatedAt: createdAt,
  title: id,
  status: "idle",
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
});

const MODEL = { instanceId: "codex", model: "gpt-5.4", options: [] } as never;

async function setup() {
  const sent: IStartTurn[] = [];
  let answer: (failure?: string) => void = () => {};
  const server = await connect({
    commands: {
      startTurn: (effect: IStartTurn) => {
        sent.push(effect);
        return new Promise<void>((resolve, reject) => {
          answer = (failure) =>
            failure === undefined ? resolve() : reject(serverFailure(failure) as Error);
        });
      },
    },
  });
  // The sidebar lists them newest first: top, middle, last.
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a", defaultModelSelection: MODEL }],
      threads: [
        row("top", "2026-01-03T00:00:00.000Z"),
        row("middle", "2026-01-02T00:00:00.000Z"),
        row("last", "2026-01-01T00:00:00.000Z"),
      ],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  const local = () => server.environment().Local;
  const start = async (threadId: string, follow: ISendFollow) => {
    await server.runtime.dispatch(setDraft, server.sessionId(threadId), "go");
    const sending = server.runtime.dispatch(send, server.sessionId(threadId), "auto", [], follow);
    await settled();
    return {
      finish: async (failure?: string) => {
        answer(failure);
        await sending;
        await settled();
      },
    };
  };
  const select = (threadId: string) =>
    server.runtime.dispatch(selectThread, server.envId(), threadId);
  const freshIn = () => {
    const id = local().SelectedThreadId!;
    return { id, project: local().ThreadSessions[id]?.NewThreadProjectId };
  };
  return { server, sent, local, start, select, freshIn };
}

describe("a send that moves on", () => {
  it("goes to the thread below once the server answers, and to a new one from the last", async () => {
    const { local, start, select, freshIn } = await setup();
    await select("top");
    const first = await start("top", "next");
    expect(local().SelectedThreadId).toBe("top");
    await first.finish();
    expect(local().SelectedThreadId).toBe("middle");
    await select("last");
    await (await start("last", "next")).finish();
    expect(freshIn().project).toBe("a");
  });

  it("opens a new thread after a background send in a thread", async () => {
    const { server, start, select, freshIn } = await setup();
    await select("top");
    await (await start("top", "background")).finish();
    expect(freshIn().project).toBe("a");
    expect(server.takeToasts()).toEqual([]);
  });

  it("stays when the send fails, or when the person has gone elsewhere meanwhile", async () => {
    const { server, local, start, select } = await setup();
    await select("top");
    await (await start("top", "next")).finish("server said no");
    expect(local().SelectedThreadId).toBe("top");
    expect(server.session("top").SendError).toBe("server said no");
    const second = await start("top", "next");
    await select("last");
    await second.finish();
    expect(local().SelectedThreadId).toBe("last");
    await select("top");
    const third = await start("top", "next");
    await server.runtime.dispatch(openView, server.envId(), "settings" as never);
    await third.finish();
    expect(local().SelectedThreadId).toBe("top");
  });

  it("starts a new thread in the background, with a fresh one in its place at once", async () => {
    const { server, sent, start, freshIn } = await setup();
    await server.runtime.dispatch(newThread, server.envId(), "a");
    const started = freshIn().id;
    const sending = await start(started, "background");
    const fresh = freshIn();
    expect(fresh.id).not.toBe(started);
    expect(fresh.project).toBe("a");
    expect(server.session(fresh.id).Draft).toBe("");
    await sending.finish();
    expect(sent.map((turn) => [turn.ThreadId, turn.NewThread?.ProjectId])).toEqual([
      [started, "a"],
    ]);
    expect(freshIn().id).toBe(fresh.id);
    expect(server.takeToasts()).toEqual([
      {
        Kind: "success",
        Title: "Started in background",
        Open: { Label: "Open", ThreadId: started },
      },
    ]);
  });

  it("offers the draft back when a background start fails", async () => {
    const { server, start, freshIn } = await setup();
    await server.runtime.dispatch(newThread, server.envId(), "a");
    const started = freshIn().id;
    await (await start(started, "background")).finish("no room");
    expect(freshIn().id).not.toBe(started);
    expect(server.session(started)).toMatchObject({ Draft: "go", NewThreadProjectId: "a" });
    expect(server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Background task failed",
        Description: "no room",
        Open: { Label: "Open draft", ThreadId: started },
      },
    ]);
  });
});
