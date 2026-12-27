import { fireTimer } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  archiveThread,
  selectThread,
  settleThreads,
  snoozeThreads,
  threadCommand,
} from "./Environment";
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

async function setup(extra: Record<string, unknown> = {}) {
  const sent: string[] = [];
  const steps: IThreadCommand[] = [];
  const refusals: Partial<Record<IThreadCommand["Kind"], string>> = {};
  const server = await connect({
    commands: {
      threadCommand: ({ ThreadId: id, Command: command }) => {
        if (command.Kind === "visit") return;
        const refusal = refusals[command.Kind];
        if (refusal !== undefined) throw serverFailure(refusal);
        sent.push(`${command.Kind} ${id}`);
        steps.push(command);
      },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
      threads: [{ ...row("a1"), ...extra }, row("a2"), row("a3")],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  const envId = server.envId();
  const local = () => server.environment().Local;
  return {
    server,
    envId,
    sent,
    steps,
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

describe("undoing a settle, snooze or unpin", () => {
  const LATER = "2099-01-01T00:00:00.000Z";
  const LATEST = "2099-02-01T00:00:00.000Z";
  const PINNED = {
    pinnedAt: "2026-01-01T00:00:00.000Z",
    pinOrderKey: "p5",
    activeOrderKey: "k5",
    unsettledAt: "2026-01-01T00:00:00.000Z",
    snoozedUntil: LATER,
    snoozedAt: "2026-01-02T00:00:00.000Z",
  };

  it("puts a settled thread back where it was, leaving the person on the next one", async () => {
    const { server, envId, steps, local, undo } = await setup(PINNED);
    await server.runtime.dispatch(selectThread, envId, "a1");
    await server.runtime.dispatch(settleThreads, envId, ["a1"]);
    const next = local().SelectedThreadId;
    expect(next).not.toBe("a1");
    steps.length = 0;
    await undo();
    expect(steps).toEqual([
      { Kind: "unsettle", RestoreUnsettledAt: PINNED.unsettledAt },
      { Kind: "reorderActive", OrderKey: "k5" },
      { Kind: "pin", OrderKey: "p5" },
      { Kind: "snooze", Until: LATER },
    ]);
    expect(local().SelectedThreadId).toBe(next);
    expect(local().ThreadUndo).toMatchObject({
      Entries: [],
      Undone: { Action: "settle", Count: 1 },
    });
  });

  it("undoes a batch together, then the action before it", async () => {
    const { server, envId, sent, offered, undo } = await setup(PINNED);
    await server.runtime.dispatch(threadCommand, envId, "a1", { Kind: "unpin" });
    await server.runtime.dispatch(settleThreads, envId, ["a2", "a3"]);
    sent.length = 0;
    await undo();
    expect(sent).toEqual(["unsettle a2", "unsettle a3"]);
    expect(offered()).toEqual(["a1"]);
    sent.length = 0;
    await undo();
    expect(sent).toEqual(["pin a1", "snooze a1"]);
    expect(offered()).toEqual([]);
  });

  it("wakes a snoozed thread, or puts back the wake time it had", async () => {
    const awake = await setup();
    await awake.server.runtime.dispatch(snoozeThreads, awake.envId, ["a1"], LATER);
    await awake.undo();
    expect(awake.sent).toEqual(["snooze a1", "unsnooze a1"]);

    const asleep = await setup({ snoozedUntil: LATER, snoozedAt: PINNED.snoozedAt });
    await asleep.server.runtime.dispatch(snoozeThreads, asleep.envId, ["a1"], LATEST);
    await asleep.undo();
    expect(asleep.steps.at(-1)).toEqual({ Kind: "snooze", Until: LATER });
    expect(asleep.offered()).toEqual([]);
  });

  it("wakes the thread when the wake time it had has passed", async () => {
    const { server, envId, sent, refusals, undo } = await setup({
      snoozedUntil: LATER,
      snoozedAt: PINNED.snoozedAt,
    });
    await server.runtime.dispatch(snoozeThreads, envId, ["a1"], LATEST);
    refusals.snooze = "snoozedUntil is not in the future";
    sent.length = 0;
    server.takeToasts();
    await undo();
    expect(sent).toEqual(["unsnooze a1"]);
    expect(server.takeToasts()).toEqual([]);
  });

  it("drops an undo that a later command overtakes", async () => {
    const { server, envId, offered } = await setup(PINNED);
    const send = (command: IThreadCommand) =>
      server.runtime.dispatch(threadCommand, envId, "a1", command);
    await send({ Kind: "unpin" });
    await send({ Kind: "pin" });
    expect(offered()).toEqual([]);
    await send({ Kind: "snooze", Until: LATER });
    await send({ Kind: "settle" });
    expect(offered()).toEqual(["a1"]);
    await send({ Kind: "unsettle" });
    expect(offered()).toEqual([]);
  });

  it("stops at the first step refused, and says so", async () => {
    const { server, envId, sent, refusals, undo } = await setup(PINNED);
    await server.runtime.dispatch(settleThreads, envId, ["a1"]);
    refusals.reorderActive = "busy";
    sent.length = 0;
    server.takeToasts();
    await undo();
    expect(sent).toEqual(["unsettle a1"]);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to undo settle", Description: "busy" },
    ]);
  });
});
