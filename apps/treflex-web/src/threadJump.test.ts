import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { selectThread } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireHistoryPage } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import { assistantItem, emptyProjection, localRow, run, snapshotOf } from "./testing/threadFixture";
import { jumping, loadReply, stopJump } from "./threadJump";

const pageOf = (id: string, nextCursor: string | null) =>
  ({
    snapshotSequence: 1,
    items: [localRow(assistantItem(id, "run-1", 0, "text"), 0)],
    nextCursor,
    hasMoreHistory: nextCursor !== null,
  }) as unknown as IWireHistoryPage;

const opened = async (historyPage: (cursor: string) => Promise<IWireHistoryPage>) => {
  const server = await connect({ historyPage });
  await server.open();
  const reply = assistantItem("newest", "run-1", 9_999, "text");
  await server.sendThread({
    ...snapshotOf(
      {
        ...emptyProjection(),
        runs: [run("run-1", 1)],
        turnItems: [reply],
        visibleTurnItems: [localRow(reply, 0)],
      },
      1,
    ),
    historyCursor: "0",
    hasMoreHistory: true,
  });
  return server;
};

describe("loading back to a reply", () => {
  it("says so when the thread no longer has it", async () => {
    const server = await opened(async () => pageOf("oldest", null));
    expect(await server.runtime.dispatch(loadReply, server.session(), "gone")).toBe(false);
    expect(server.takeToasts()).toMatchObject([{ Title: "That response is unavailable" }]);
  });

  it("gives up on a long thread that never reaches it, and on a failed page", async () => {
    let pages = 0;
    const endless = await opened(async (cursor) => {
      pages += 1;
      return pageOf(`row-${cursor}`, String(Number(cursor) + 1));
    });
    expect(await endless.runtime.dispatch(loadReply, endless.session(), "gone")).toBe(false);
    expect(pages).toBe(20);
    expect(endless.takeToasts()).toMatchObject([{ Title: "Could not load that response" }]);

    const down = await opened(() => Promise.reject(serverFailure("down")));
    expect(await down.runtime.dispatch(loadReply, down.session(), "far")).toBe(false);
    expect(down.takeToasts()).toMatchObject([{ Title: "Could not load that response" }]);
  });

  it.each(["leaving the thread", "going to the end"])("stops quietly on %s", async (how) => {
    let release: ((page: IWireHistoryPage) => void) | undefined;
    const server = await opened(() => new Promise((resolve) => (release = resolve)));
    const session = server.session();
    const loading = server.runtime.dispatch(loadReply, session, "far");
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(server.runtime.select(jumping, session)).toBe(true);
    if (how === "going to the end") await server.runtime.dispatch(stopJump, session);
    else await server.runtime.dispatch(selectThread, server.environment(), "thread-2");
    expect(await loading).toBe(false);
    release!(pageOf("far", null));
    await settled();
    expect(server.runtime.select(jumping, session)).toBe(false);
    expect(server.thread().Timeline).toEqual(["newest"]);
    expect(server.takeToasts()).toEqual([]);
  });
});
