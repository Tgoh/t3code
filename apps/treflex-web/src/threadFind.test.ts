import { fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import type { IThreadMatches } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { connect, configSnapshot, replayProvider } from "./testing/server";
import {
  assistantItem,
  emptyProjection,
  event,
  localRow,
  run,
  snapshotOf,
} from "./testing/threadFixture";
import {
  canFind,
  closeFind,
  openFind,
  Refresh,
  retryFind,
  setFindQuery,
  stepFind,
  stepWithin,
} from "./threadFind";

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

const opened = async (searchThread: (input: any) => IThreadMatches | Promise<IThreadMatches>) => {
  const asked: any[] = [];
  const server = await connect({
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
  await server.open();
  const reply = assistantItem("a", "run-1", 1, "one two");
  await server.sendThread(
    snapshotOf(
      {
        ...emptyProjection(),
        runs: [run("run-1", 1)],
        turnItems: [reply],
        visibleTurnItems: [localRow(reply, 0)],
      },
      1,
    ),
  );
  await server.runtime.dispatch(openFind, server.session(), "light");
  const search = async (query: string) => {
    await server.runtime.dispatch(setFindQuery, server.session(), query, null);
    await settled();
  };
  return { server, asked, search, find: () => server.session().Find };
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
