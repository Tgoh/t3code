import { fireTimer, settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { openSearchResult, selectThread } from "./Environment";
import { loadTowards } from "./HistoryWindow";
import type { IThreadMatches } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireHistoryPage, IWireTurnItem } from "./Infrastructure/wire";
import {
  connect,
  configSnapshot,
  inFlightOf,
  type ITestServer,
  replayProvider,
} from "./testing/server";
import {
  assistantItem,
  emptyProjection,
  event,
  localRow,
  run,
  snapshotOf,
  THREAD_ID,
} from "./testing/threadFixture";
import {
  canFind,
  closeFind,
  loadingMatch,
  openFind,
  Refresh,
  retryFind,
  setFindQuery,
  stepFind,
  stepWithin,
} from "./threadFind";
import { rememberScroll } from "./ThreadSession";

const found = (more: Partial<IThreadMatches> = {}): IThreadMatches => ({
  Total: 4,
  Index: 0,
  Match: { EntryId: "a", Occurrence: 0 },
  Entries: [
    { EntryId: "a", First: 0, Count: 2 },
    { EntryId: "b", First: 2, Count: 1 },
  ],
  ...more,
});

describe("stepping between matches", () => {
  it.each([
    ["on within an entry", found(), 1, 1, { EntryId: "a", Occurrence: 1 }],
    ["on to the next entry", found({ Index: 1 }), 1, 2, { EntryId: "b", Occurrence: 0 }],
    ["back over the start", found({ Index: 2 }), -1, 1, { EntryId: "a", Occurrence: 1 }],
  ])("goes %s", (_, from, delta, index, match) => {
    expect(stepWithin(from, delta)).toMatchObject({ Index: index, Match: match });
  });

  it("leaves a match in an entry it wasn't told about to the server", () => {
    expect(stepWithin(found({ Index: 2 }), 1)).toBeNull();
    expect(stepWithin(found(), -1)).toBeNull();
  });
});

const searchable = async (
  searchThread: (input: any) => IThreadMatches | Promise<IThreadMatches>,
  historyPage?: (cursor: string) => Promise<IWireHistoryPage>,
) => {
  const asked: any[] = [];
  const server = await connect({
    ...(historyPage === undefined ? {} : { historyPage }),
    commands: {
      delay: () => {},
      searchThread: (input: any) => {
        asked.push(input);
        return searchThread(input);
      },
    } as never,
  });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({ ...snapshot, config: { ...snapshot.config, threadFind: true } });
  const reply = assistantItem("a", "run-1", 1, "one two");
  const sendMessages = () =>
    server.sendThread({
      ...snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          turnItems: [reply],
          visibleTurnItems: [localRow(reply, 0)],
        },
        1,
      ),
      ...(historyPage === undefined ? {} : { historyCursor: "older", hasMoreHistory: true }),
    });
  return { server, asked, sendMessages, find: () => server.session().Find };
};

const opened = async (...input: Parameters<typeof searchable>) => {
  const held = await searchable(...input);
  const { server } = held;
  await server.open();
  await held.sendMessages();
  await server.runtime.dispatch(openFind, server.session(), "light");
  const search = async (query: string) => {
    await server.runtime.dispatch(setFindQuery, server.session(), query, null);
    await settled();
  };
  return { ...held, search };
};

describe("find in thread", () => {
  it("finds a query, and steps to the match the server names when it doesn't know it", async () => {
    const { server, asked, search, find } = await opened(({ Offset }) =>
      Offset === 0 ? found() : found({ Index: 3, Match: { EntryId: "c", Occurrence: 0 } }),
    );
    await search(" two ");
    expect(asked).toMatchObject([{ Query: "two", Theme: "light", Start: null, Offset: 0 }]);
    expect(find()).toMatchObject({ Landed: 1, Found: { Index: 0 } });

    await server.runtime.dispatch(stepFind, server.session(), 1);
    expect(asked).toHaveLength(1);
    expect(find()).toMatchObject({ Landed: 2, Found: { Index: 1 } });

    await server.runtime.dispatch(stepFind, server.session(), -1);
    await server.runtime.dispatch(stepFind, server.session(), -1);
    await settled();
    expect(asked[1]).toMatchObject({ Start: { EntryId: "a", Occurrence: 0 }, Offset: -1 });
    expect(find()).toMatchObject({ Found: { Index: 3 }, Start: null, Offset: 0 });
  });

  it("opens the fold a match's message is behind", async () => {
    const { server, search } = await opened(() =>
      found({ Match: { EntryId: "message-prompt", Occurrence: 0 } }),
    );
    const prompt = {
      ...assistantItem("prompt", "run-1", 2, "two"),
      type: "user_message",
      inputIntent: "turn_start",
      attachments: [],
      createdBy: "user",
    } as unknown as IWireTurnItem;
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", prompt),
    });
    await search("two");
    expect(server.session().ExpandedRows).toEqual({ prompt: true });
  });

  it("says a search failed, and tries it again", async () => {
    let failing = true;
    const { server, search, find } = await opened(() => {
      if (failing) throw serverFailure("down");
      return found();
    });
    await search("two");
    expect(find()).toMatchObject({ Failed: true, Found: null });
    failing = false;
    await server.runtime.dispatch(retryFind, server.session());
    await settled();
    expect(find()).toMatchObject({ Failed: false, Found: { Total: 4 } });
  });

  it("counts again when the thread changes, without moving the reader", async () => {
    let total = 4;
    const { server, asked, search, find } = await opened(() => found({ Total: total }));
    await search("two");
    const tick = async () => {
      await fireTimer(server.runtime, server.session().$Id, Refresh);
      await settled();
    };
    await tick();
    expect(asked).toHaveLength(1);

    total = 5;
    const reply = assistantItem("b", "run-1", 2, "two");
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", reply),
    });
    await tick();
    expect(asked[1]).toMatchObject({ Start: { EntryId: "a", Occurrence: 0 } });
    expect(find()).toMatchObject({ Landed: 1, Found: { Total: 5 } });
  });

  const pageOf = (id: string, nextCursor: string | null) =>
    ({
      snapshotSequence: 1,
      items: [localRow(assistantItem(id, "run-1", 0, "two"), 0)],
      nextCursor,
      hasMoreHistory: nextCursor !== null,
    }) as unknown as IWireHistoryPage;
  const far = () =>
    found({
      Match: { EntryId: "far", Occurrence: 0 },
      Entries: [
        { EntryId: "far", First: 0, Count: 1 },
        { EntryId: "a", First: 1, Count: 3 },
      ],
    });

  it("loads back to an unloaded match on the first step, not while typing", async () => {
    const cursors: string[] = [];
    const { server, search, find } = await opened(far, async (cursor) => {
      cursors.push(cursor);
      return cursor === "older" ? pageOf("near", "oldest") : pageOf("far", null);
    });
    await search("two");
    expect(cursors).toEqual([]);
    expect(find()).toMatchObject({ Landed: 0, Found: { Index: 0 } });

    await server.runtime.dispatch(stepFind, server.session(), 1);
    await settled();
    expect(cursors).toEqual(["older", "oldest"]);
    expect(server.thread().Timeline).toEqual(["far", "near", "a"]);
    expect(find()).toMatchObject({ Landed: 1, Found: { Index: 0 } });
  });

  const stops = {
    "another step": (server: ITestServer) => server.runtime.dispatch(stepFind, server.session(), 1),
    "closing find": (server: ITestServer) => server.runtime.dispatch(closeFind, server.session()),
    "a new query": (server: ITestServer) =>
      server.runtime.dispatch(setFindQuery, server.session(), "", null),
    "leaving the thread": (server: ITestServer) =>
      server.runtime.dispatch(selectThread, server.environment(), "thread-2"),
  };
  it.each(Object.entries(stops))("stops loading on %s", async (_, stop) => {
    let release!: (page: IWireHistoryPage) => void;
    const { server, search } = await opened(
      far,
      () => new Promise<IWireHistoryPage>((resolve) => (release = resolve)),
    );
    await search("two");
    const session = server.session();
    const loading = () => inFlightOf(server.runtime, loadTowards, () => server.thread().History!);
    void server.runtime.dispatch(stepFind, session, 1);
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(loading()).toBe(true);
    expect(server.runtime.select(loadingMatch, session)).toBe(true);

    await stop(server);
    expect(loading()).toBe(false);
    release(pageOf("far", null));
    await settled();
    expect(server.thread().Timeline).toEqual(["a"]);
  });

  it("goes on to the next match when a step stops the load", async () => {
    let loads = 0;
    const { server, search, find } = await opened(far, () => {
      loads += 1;
      return new Promise<IWireHistoryPage>(() => {});
    });
    await search("two");
    void server.runtime.dispatch(stepFind, server.session(), 1);
    await vi.waitFor(() => expect(loads).toBe(1));
    await server.runtime.dispatch(stepFind, server.session(), 1);
    await settled();
    expect(find()).toMatchObject({ Landed: 1, Found: { Index: 1, Match: { EntryId: "a" } } });
  });

  it("says the messages failed to load, and tries them again", async () => {
    let failing = true;
    const { server, search, find } = await opened(far, async () => {
      if (failing) throw serverFailure("down");
      return pageOf("far", null);
    });
    await search("two");
    await server.runtime.dispatch(stepFind, server.session(), 1);
    await settled();
    expect(find()).toMatchObject({ Failed: true, Landed: 0, Found: { Total: 4 } });
    failing = false;
    await server.runtime.dispatch(retryFind, server.session());
    await settled();
    expect(find()).toMatchObject({ Failed: false, Landed: 1 });
  });

  const result = {
    Query: "two",
    Start: { EntryId: "far", Occurrence: 0, Near: { Before: "one ", After: "" } },
  };
  const openResult = async (server: ITestServer) => {
    await server.runtime.dispatch(openSearchResult, server.environment(), THREAD_ID, result);
    await settled();
  };

  it("opens a message result on its match, once the thread is in and loaded back to it", async () => {
    const { server, asked, sendMessages, find } = await searchable(far, async () =>
      pageOf("far", null),
    );
    await openResult(server);
    expect(asked).toMatchObject([{ Query: "two", Start: result.Start, Offset: 0 }]);
    expect(find()).toMatchObject({ Query: "two", Landed: 0, Found: { Index: 0 } });

    await sendMessages();
    await server.sendThread({ kind: "synchronized" });
    await settled();
    expect(server.thread().Timeline).toEqual(["far", "a"]);
    expect(find()).toMatchObject({ Landed: 1, Sought: false });
  });

  it("opens a message result in the open thread, over the query find holds", async () => {
    const { server, asked, search, find } = await opened(far, async () => pageOf("far", null));
    await search("one");
    await server.runtime.dispatch(rememberScroll, server.session(), {
      RowId: "a",
      EntryId: "a",
      Offset: 0,
    });
    await openResult(server);
    expect(asked[1]).toMatchObject({ Query: "two", Start: result.Start });
    expect(find()).toMatchObject({ Query: "two", Landed: 1 });
    expect(server.session().Scroll).toBeNull();
  });

  it("retries a message result's search to its match, loaded or not", async () => {
    let failing = true;
    const { server, find } = await opened(
      () => {
        if (failing) throw serverFailure("down");
        return far();
      },
      async () => pageOf("far", null),
    );
    await openResult(server);
    expect(find()).toMatchObject({ Failed: true, Found: null });
    failing = false;
    await server.runtime.dispatch(retryFind, server.session());
    await settled();
    expect(find()).toMatchObject({ Failed: false, Landed: 1 });
  });

  it("closes with its thread", async () => {
    const { server, find } = await opened(() => found());
    expect(find()).toBeDefined();
    await server.runtime.dispatch(selectThread, server.environment(), "thread-2");
    expect(find()).toBeUndefined();
  });

  it("closes on request, and drops a search still on its way", async () => {
    let release!: (value: IThreadMatches) => void;
    const { server, search, find } = await opened(
      () => new Promise<IThreadMatches>((resolve) => (release = resolve)),
    );
    const searching = search("two");
    await server.runtime.dispatch(closeFind, server.session());
    release?.(found());
    await searching;
    expect(find()).toBeUndefined();
  });

  it("isn't there on a server that can't search a thread", async () => {
    const server = await connect({});
    await server.open();
    expect(server.runtime.select(canFind, server.session())).toBe(false);
    await server.runtime.dispatch(openFind, server.session(), "light");
    expect(server.session().Find).toBeUndefined();
  });
});
