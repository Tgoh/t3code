import { fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { selectThread, settleThread, threadCommand } from "./Environment";
import type { IOlderCursor } from "./olderSettled";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem, IWireThreadShell } from "./Infrastructure/wire";
import { showMoreSettled, sidebarLayout, toggleProjectScope, toggleShelf } from "./Preferences";
import { holdOlderRows, Recount } from "./Shell";
import { connect } from "./testing/server";

const HOUR = 3_600_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");
const at = (hour: number) => new Date(START + hour * HOUR).toISOString();

const row = (id: string, extra: object = {}): IWireThreadShell =>
  ({
    id,
    projectId: "a",
    title: id,
    createdAt: at(0),
    updatedAt: at(0),
    status: "completed",
    latestRunId: null,
    activeRunId: null,
    pendingRuntimeRequest: null,
    settledOverride: null,
    settledAt: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...extra,
  }) as unknown as IWireThreadShell;

/** `s-0` settled first; even ones are in project a, odd ones in b. */
const settledRow = (index: number) =>
  row(`s-${index}`, {
    projectId: index % 2 === 0 ? "a" : "b",
    settledOverride: "settled",
    settledAt: at(index),
  });

/** A server with `total` settled threads, whose shell sends the newest 25 and pages the rest. */
async function serve(total: number, address: string | null = null) {
  const rows = new Map<string, IWireThreadShell>(
    Array.from({ length: total }, (_, index) => [`s-${index}`, settledRow(index)] as const),
  );
  rows.set("open", row("open"));
  const settledRows = () =>
    [...rows.values()]
      .filter((thread) => thread.settledOverride === "settled")
      .sort((left, right) => Date.parse(right.settledAt!) - Date.parse(left.settledAt!));
  const counts = (before: string) => {
    const found: Record<string, number> = {};
    for (const thread of settledRows())
      if (thread.settledAt! < before) found[thread.projectId] = (found[thread.projectId] ?? 0) + 1;
    return found;
  };
  const state = { Sequence: 1, Down: false, Reads: [] as number[], Families: [] as string[] };
  const waits: Array<() => void> = [];
  const hold = { On: false };
  const visits: string[] = [];
  const server = await connect({
    address,
    commands: {
      threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
        if (effect.Command.Kind === "visit") visits.push(effect.ThreadId);
      },
      olderSettled: async (effect: {
        Before: IOlderCursor;
        ProjectIds: string[] | null;
        Limit: number;
      }) => {
        state.Reads.push(effect.Limit);
        const { settledAt } = effect.Before;
        const answer = {
          SnapshotSequence: state.Sequence,
          Threads: settledRows()
            .filter(
              (thread) =>
                thread.settledAt! < settledAt &&
                (effect.ProjectIds === null || effect.ProjectIds.includes(thread.projectId)),
            )
            .slice(0, effect.Limit),
          Counts: effect.Limit === 0 ? counts(settledAt) : {},
        };
        if (hold.On) await new Promise<void>((resolve) => waits.push(resolve));
        if (state.Down) throw serverFailure("down");
        return answer;
      },
      threadFamily: (effect: { ThreadId: string }) => {
        state.Families.push(effect.ThreadId);
        const held = rows.get(effect.ThreadId);
        return { SnapshotSequence: state.Sequence, Threads: held === undefined ? [] : [held] };
      },
    },
  });
  const snapshot = async () => {
    const before = settledRows()[24]?.settledAt ?? settledRows().at(-1)!.settledAt!;
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: state.Sequence,
        projects: [
          { id: "a", title: "Alpha", workspaceRoot: "/a" },
          { id: "b", title: "Beta", workspaceRoot: "/b" },
        ],
        threads: [...rows.values()].filter(
          (thread) => thread.settledOverride !== "settled" || thread.settledAt! >= before,
        ),
        archivedThreads: [],
        olderSettled: {
          before,
          asOfSequence: state.Sequence,
          counts: Object.entries(counts(before)).map(([projectId, count]) => ({
            projectId,
            count,
          })),
        },
      },
    } as unknown as IWireShellItem);
    await server.sendShell({ kind: "synchronized" } as IWireShellItem);
    await settled();
  };
  const shelf = () => server.runtime.select(sidebarLayout, server.environment()).Settled;
  return {
    server,
    state,
    hold,
    visits,
    release: async () => {
      hold.On = false;
      for (const wake of waits.splice(0)) wake();
      await settled();
    },
    snapshot,
    held: (id: string) => server.environment().Replica.Shell.Threads[id] !== undefined,
    shelf,
    ids: () => shelf().Rows.map((thread) => thread.id),
    update: async (id: string, extra: object) => {
      const next = { ...rows.get(id)!, ...extra } as IWireThreadShell;
      rows.set(id, next);
      state.Sequence += 1;
      await server.sendShell({
        kind: "thread.updated",
        sequence: state.Sequence,
        location: "active",
        thread: next,
      } as unknown as IWireShellItem);
      await settled();
    },
    remove: async (id: string) => {
      rows.delete(id);
      state.Sequence += 1;
      await server.sendShell({
        kind: "thread.removed",
        sequence: state.Sequence,
        threadId: id,
      } as unknown as IWireShellItem);
      await settled();
    },
    /** Brings a removed thread back on the server, before the stream says so. */
    restore: (id: string) => {
      rows.set(id, settledRow(Number(id.slice(2))));
      state.Sequence += 1;
    },
    recount: async () => {
      await fireTimer(server.runtime, server.shellId(), Recount);
      await settled();
    },
    openShelf: async () => {
      await server.runtime.dispatch(toggleShelf, server.envId(), "Settled");
      await settled();
    },
    more: async () => {
      await server.runtime.dispatch(showMoreSettled, server.envId());
      await settled();
    },
  };
}

const newest = (total: number, count: number) =>
  Array.from({ length: count }, (_, index) => `s-${total - 1 - index}`);

describe("settled threads the shell leaves out", () => {
  it("counts them all, and reads a page only when the open shelf runs out of rows", async () => {
    const app = await serve(60);
    await app.snapshot();
    expect(app.shelf()).toMatchObject({ Count: 60, Listed: 25 });
    await app.openShelf();
    expect(app.ids()).toEqual(newest(60, 25));
    expect(app.state.Reads).toEqual([]);

    await app.more();
    expect(app.ids()).toEqual(newest(60, 50));
    expect(app.shelf()).toMatchObject({ Count: 60, Hidden: 10 });
    await app.more();
    expect(app.ids()).toEqual(newest(60, 60));
    expect(app.shelf()).toMatchObject({ Hidden: 0, Frontier: null });
    expect(app.state.Reads).toEqual([25, 25]);
  });

  it("offers to retry a page that failed, without asking for a page more", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.openShelf();
    app.state.Down = true;
    await app.more();
    const shelves = app.server.environment().Local.Shelves;
    expect(shelves).toMatchObject({ SettledFailed: true, SettledShown: 50 });
    expect(app.ids()).toEqual(newest(60, 25));

    app.state.Down = false;
    await app.more();
    expect(shelves).toMatchObject({ SettledFailed: false, SettledShown: 50 });
    expect(app.ids()).toEqual(newest(60, 50));
  });

  it("opens one from its address: reads its row, lists it, and visits it", async () => {
    const app = await serve(60, "s-3");
    await app.snapshot();
    expect(app.state.Families).toEqual(["s-3"]);
    expect(app.held("s-3")).toBe(true);
    expect(app.ids()).toEqual(["s-3"]);
    expect(app.shelf().Count).toBe(60);

    await app.openShelf();
    expect(app.ids()).toEqual([...newest(60, 25), "s-3"]);
    // The rows between it and the newest aren't read yet, so it can't stand for a loaded page.
    expect(app.shelf()).toMatchObject({ Listed: 25, Hidden: 34 });
    await app.more();
    await app.more();
    expect(app.ids()).toEqual(newest(60, 60));
  });

  it("visits one that's selected while the shell doesn't hold it", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.server.runtime.dispatch(selectThread, app.server.envId(), "s-4");
    await settled();
    expect(app.visits).toEqual(["s-4"]);
    await app.server.runtime.dispatch(selectThread, app.server.envId(), "open");
    await settled();
    expect(app.state.Families).toEqual(["s-4"]);
  });

  it("moves an un-settled one to the active list and counts again", async () => {
    const app = await serve(60, "s-3");
    await app.snapshot();
    await app.server.runtime.dispatch(threadCommand, app.server.envId(), "s-3", {
      Kind: "unsettle",
    });
    await app.update("s-3", { settledOverride: "active", settledAt: null });
    await app.recount();
    expect(app.shelf()).toMatchObject({ Count: 59 });
    expect(app.server.runtime.select(sidebarLayout, app.server.environment()).Order).toContain(
      "s-3",
    );

    // One never held here, un-settled on another client.
    await app.update("s-5", { settledOverride: "active", settledAt: null });
    await app.recount();
    expect(app.shelf().Count).toBe(58);
    await app.remove("s-7");
    await app.recount();
    expect(app.shelf().Count).toBe(57);
  });

  it("counts one brought back from the archive and opened before the shell hears of it", async () => {
    const app = await serve(60, "s-3");
    await app.snapshot();
    await app.server.runtime.dispatch(selectThread, app.server.envId(), "open");
    await app.remove("s-3");
    await app.recount();
    expect(app.shelf().Count).toBe(59);

    app.restore("s-3");
    await app.server.runtime.dispatch(selectThread, app.server.envId(), "s-3");
    await settled();
    await app.update("s-3", {});
    await app.recount();
    expect(app.shelf().Count).toBe(60);
  });

  it("holds back a row that changes below the pages read, so the order stays right", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.openShelf();
    await app.update("s-2", { title: "Renamed" });
    expect(app.held("s-2")).toBe(true);
    expect(app.ids()).toEqual(newest(60, 25));
    expect(app.shelf().Count).toBe(60);
    await app.more();
    await app.more();
    expect(app.ids()).toEqual(newest(60, 60));
  });

  it("refills the open shelf when rows leave it", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.openShelf();
    await app.update("s-59", { settledOverride: "active", settledAt: null });
    expect(app.ids()).toEqual(newest(59, 25));
    expect(app.state.Reads).toEqual([25]);
  });

  it("doesn't bring back a thread deleted while its page was read", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.openShelf();
    app.hold.On = true;
    const more = app.more();
    await settled();
    await app.remove("s-30");
    await app.release();
    await more;
    expect(app.held("s-30")).toBe(false);
    expect(app.held("s-31")).toBe(true);
  });

  it("drops a page read before a new snapshot, and reads it again", async () => {
    const app = await serve(60);
    await app.snapshot();
    await app.openShelf();
    app.hold.On = true;
    const more = app.more();
    await settled();
    app.state.Sequence = 9;
    await app.snapshot();
    expect(app.held("s-30")).toBe(false);
    await app.release();
    await more;
    expect(app.ids()).toEqual(newest(60, 50));
    expect(app.state.Reads).toEqual([25, 25]);
  });

  it("pages each project filter on its own", async () => {
    const app = await serve(120);
    await app.snapshot();
    await app.openShelf();
    await app.server.runtime.dispatch(toggleProjectScope, app.server.envId(), "a");
    await settled();
    expect(app.shelf()).toMatchObject({ Count: 60, Scope: { ProjectIds: ["a"] } });
    expect(app.ids()).toEqual(Array.from({ length: 25 }, (_, index) => `s-${118 - index * 2}`));
    await app.server.runtime.dispatch(toggleProjectScope, app.server.envId(), null);
    await settled();
    expect(app.ids()).toEqual(newest(120, 25));
    expect(app.shelf().Count).toBe(120);
  });

  it("keeps everything as it was with a server that sends every thread", async () => {
    const app = await serve(3);
    await app.server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: Array.from({ length: 40 }, (_, index) => ({
          ...settledRow(index),
          projectId: "a",
        })),
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await app.openShelf();
    expect(app.shelf()).toMatchObject({ Count: 40, Hidden: 15, Frontier: null });
    await app.server.runtime.dispatch(selectThread, app.server.envId(), "gone");
    await app.server.runtime.dispatch(settleThread, app.server.envId(), "s-1");
    await app.more();
    expect(app.ids()).toEqual(newest(40, 40));
    expect([app.state.Reads, app.state.Families]).toEqual([[], []]);
    expect(
      await app.server.runtime.dispatch(holdOlderRows, app.server.shellId(), {
        SnapshotSequence: 5,
        Threads: [row("stray")],
      }),
    ).toBe(false);
  });
});
