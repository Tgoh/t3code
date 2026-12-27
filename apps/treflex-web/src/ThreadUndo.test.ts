import { fireTimer } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { archiveThread, selectThread, threadCommand } from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import { Expire, undoLatest } from "./ThreadUndo";

const row = (id: string) => ({
  id,
  projectId: "a",
  updatedAt: "2026-01-01T00:00:00.000Z",
  title: id,
  status: "idle",
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
});

async function setup() {
  const sent: string[] = [];
  const refusals: Partial<Record<IThreadCommand["Kind"], string>> = {};
  const server = await connect({
    commands: {
      threadCommand: ({ ThreadId: id, Command: command }) => {
        if (command.Kind === "visit") return;
        const refusal = refusals[command.Kind];
        if (refusal !== undefined) throw serverFailure(refusal);
        sent.push(`${command.Kind} ${id}`);
      },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
      threads: [row("a1"), row("a2"), row("a3")],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  const envId = server.envId();
  const local = () => server.environment().Local;
  return {
    server,
    envId,
    sent,
    refusals,
    local,
    offered: () => local().ThreadUndo.Entries.map((entry) => entry.ThreadId),
    archive: (id: string) => server.runtime.dispatch(archiveThread, envId, id),
    undo: () => server.runtime.dispatch(undoLatest, envId),
  };
}

describe("undoing an archive", () => {
  it("brings back every thread on offer and reopens the one that was open", async () => {
    const { server, envId, sent, local, offered, archive, undo } = await setup();
    await server.runtime.dispatch(selectThread, envId, "a1");
    await archive("a2");
    await archive("a1");
    expect(offered()).toEqual(["a2", "a1"]);
    expect(local().SelectedThreadId).not.toBe("a1");
    sent.length = 0;
    await undo();
    expect(sent).toEqual(["unarchive a2", "unarchive a1"]);
    expect(local().SelectedThreadId).toBe("a1");
    expect(local().ThreadUndo).toMatchObject({
      Entries: [],
      Undone: { Action: "archive", Count: 2 },
    });
    await undo();
    expect(sent).toHaveLength(2);
  });

  it("leaves the person where they went after the archive", async () => {
    const { server, envId, local, archive, undo } = await setup();
    await server.runtime.dispatch(selectThread, envId, "a1");
    await archive("a1");
    await server.runtime.dispatch(selectThread, envId, "a3");
    await undo();
    expect(local().SelectedThreadId).toBe("a3");
  });

  it("offers it for a while, and not once the thread is back or deleted another way", async () => {
    const { server, envId, offered, archive } = await setup();
    await archive("a1");
    await archive("a2");
    await archive("a3");
    await server.runtime.dispatch(threadCommand, envId, "a1", { Kind: "unarchive" });
    await server.runtime.dispatch(threadCommand, envId, "a2", { Kind: "delete" });
    expect(offered()).toEqual(["a3"]);
    await fireTimer(server.runtime, envId, Expire);
    expect(offered()).toEqual([]);
  });

  it("offers nothing when the archive was refused, and says when the undo was", async () => {
    const { server, refusals, local, offered, archive, undo } = await setup();
    refusals.archive = "busy";
    await archive("a1");
    expect(offered()).toEqual([]);
    delete refusals.archive;
    await archive("a1");
    refusals.unarchive = "gone";
    server.takeToasts();
    await undo();
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to undo archive", Description: "gone" },
    ]);
    expect(local().ThreadUndo).toMatchObject({ Entries: [], Undone: null });
  });
});
