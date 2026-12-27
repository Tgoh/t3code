import { action, type ActionGenerator, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { closeThread } from "./Environment";
import { loadEarlier } from "./HistoryWindow";
import { serverFailure } from "./Infrastructure/serverError";
import { threadHistoryPage } from "./Infrastructure/threadHistory";
import type { IWireHistoryPage, IWireThreadItem, IWireTurnItem } from "./Infrastructure/wire";
import type { IOpenThread } from "./OpenThread";
import { earlierPrompts, promptHistory } from "./ThreadSession";
import { connect, inFlightOf, type ITestServer } from "./testing/server";
import {
  commandItem,
  emptyProjection,
  event,
  localRow,
  run,
  snapshotOf,
  THREAD_ID,
} from "./testing/threadFixture";

describe("history pages", () => {
  const window = () => {
    const held = commandItem("c-9", "run-1", 9);
    return {
      ...snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          turnItems: [held],
          visibleTurnItems: [localRow(held, 0)],
        },
        1,
      ),
      historyCursor: "older",
      hasMoreHistory: true,
      latestLocalTurnOrdinal: 9,
    };
  };
  const pageOf = (id: string, nextCursor: string | null): IWireHistoryPage =>
    ({
      snapshotSequence: 1,
      items: [localRow(commandItem(id, "run-1", 1), 0)],
      nextCursor,
      hasMoreHistory: nextCursor !== null,
    }) as unknown as IWireHistoryPage;

  const gated = () => {
    let release!: (page: IWireHistoryPage) => void;
    const promise = new Promise<IWireHistoryPage>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  };

  const historyId = (server: ITestServer) => server.thread().History!.$Id;
  const loadingOf = (server: ITestServer) =>
    inFlightOf(server.runtime, loadEarlier, () => server.thread().History!);

  it("recall loads an earlier page and offers its prompts first", async () => {
    const prompt = {
      ...commandItem("u-1", "run-1", 1),
      type: "user_message",
      messageId: "message-old",
      text: "an older prompt",
      inputIntent: "turn_start",
      attachments: [],
      createdBy: "user",
    } as unknown as IWireTurnItem;
    const server = await connect({
      historyPage: async () =>
        ({
          snapshotSequence: 1,
          items: [localRow(prompt, 0)],
          nextCursor: null,
          hasMoreHistory: false,
        }) as unknown as IWireHistoryPage,
    });
    await server.open();
    await server.sendThread(window());
    const recall = () => server.runtime.select(promptHistory, server.session());
    const more = () => server.runtime.select(earlierPrompts, server.session());
    expect(recall()).toEqual([]);
    expect(more()).toBe(historyId(server));
    await server.runtime.dispatch(loadEarlier, more()!);
    expect(recall()).toEqual([{ Id: "message-old", Prompt: "an older prompt" }]);
    expect(more()).toBeNull();
  });

  it("prepends a page, and a live update made during the wait wins over it", async () => {
    const gate = gated();
    const server = await connect({ historyPage: () => gate.promise });
    await server.open();
    await server.sendThread(window());
    const loading = server.runtime.dispatch(loadEarlier, historyId(server));
    const busy = () => loadingOf(server);
    expect(busy()).toBe(true);
    expect(await server.runtime.dispatch(loadEarlier, historyId(server))).toBeUndefined();
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", commandItem("c-9", "run-1", 9, "newer")),
    } as IWireThreadItem);
    gate.release({
      ...pageOf("c-1", null),
      items: [
        localRow(commandItem("c-1", "run-1", 1), 0),
        localRow(commandItem("c-9", "run-1", 9, "older"), 1),
      ],
    } as unknown as IWireHistoryPage);
    await loading;
    await settled();
    expect(server.thread().Timeline).toEqual(["c-1", "c-9"]);
    expect((server.thread().TurnItems["c-9"] as { input: string }).input).toBe("newer");
    expect(server.thread().History).toMatchObject({ HasMore: false, Cursor: null });
    expect(busy()).toBe(false);
  });

  it("drops a fetch at once when a reconnect snapshot replaces the window, keeps it through the same window, and clears a failure", async () => {
    const gate = gated();
    let fetchPage = () => gate.promise;
    const server = await connect({ historyPage: () => fetchPage() });
    await server.open();
    await server.sendThread(window());
    const loading = server.runtime.dispatch(loadEarlier, historyId(server));
    await server.sendThread({ ...window(), snapshotSequence: 3 });
    expect(loadingOf(server)).toBe(true);
    await server.sendThread({ ...window(), snapshotSequence: 5, historyCursor: "fresher" });
    expect(loadingOf(server)).toBe(false);
    expect(await loading).toBeUndefined();
    gate.release(pageOf("c-1", null));
    await settled();
    expect(server.thread().Timeline).toEqual(["c-9"]);
    expect(server.thread().History!.Cursor).toBe("fresher");

    fetchPage = () => Promise.reject(serverFailure("socket closed"));
    await server.runtime.dispatch(loadEarlier, historyId(server));
    expect(server.thread().History!.Error).toBe("socket closed");
    await server.sendThread({ ...window(), snapshotSequence: 7, historyCursor: "fresher" });
    expect(server.thread().History!.Error).toBeUndefined();
  });

  it("drops a page that queued behind the snapshot replacing its window", async () => {
    const gate = gated();
    const held = gated();
    const server = await connect({
      historyPage: (cursor) => (cursor === "hold" ? held.promise : gate.promise),
    });
    await server.open();
    await server.sendThread(window());
    const loading = server.runtime.dispatch(loadEarlier, historyId(server));
    const hold = action(function* hold(draft: IOpenThread): ActionGenerator {
      yield* threadHistoryPage(draft.ThreadId, "hold");
    });
    const holding = server.runtime.dispatch(hold, server.openId());
    const replaced = server.sendThread({
      ...window(),
      snapshotSequence: 5,
      historyCursor: "fresher",
    });
    gate.release(pageOf("c-1", null));
    await loading;
    held.release(pageOf("unused", null));
    await Promise.all([holding, replaced]);
    await settled();
    expect(server.thread().Timeline).toEqual(["c-9"]);
    expect(server.thread().History!.Cursor).toBe("fresher");
  });

  it("stops without writing when the thread closes during the wait", async () => {
    const gate = gated();
    const server = await connect({ historyPage: () => gate.promise });
    await server.open();
    await server.sendThread(window());
    const loading = server.runtime.dispatch(loadEarlier, historyId(server));
    await server.runtime.dispatch(closeThread, server.envId(), THREAD_ID);
    gate.release(pageOf("c-1", null));
    await loading;
    expect(server.thread()).toBeUndefined();
  });
});
