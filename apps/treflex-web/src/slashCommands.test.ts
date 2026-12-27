import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IForkThread, IStartTurn } from "./Infrastructure/commandEffects";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { serverFailure } from "./Infrastructure/serverError";
import type {
  IWireHistoryPage,
  IWireProjection,
  IWireShellItem,
  IWireTurnItem,
} from "./Infrastructure/wire";
import { sideThreadOf } from "./RightPanel";
import { slashOffers } from "./slashCommands";
import {
  addAttachments,
  forkLatest,
  send,
  setDraft,
  setFreshSession,
  setRuntimeMode,
} from "./ThreadSession";
import { configSnapshot, connect, type ITestServer, replayProvider } from "./testing/server";
import {
  assistantItem,
  commandItem,
  emptyProjection,
  localRow,
  run,
  snapshotOf,
  THREAD_ID,
  waitingOnApprovals,
} from "./testing/threadFixture";

const capable = (capabilities: Record<string, boolean>) => {
  const snapshot = configSnapshot([replayProvider()]);
  return { ...snapshot, config: { ...snapshot.config, environment: { capabilities } } };
};

const userItem = (id: string, runId: string, ordinal: number, text: string) =>
  ({
    ...commandItem(id, runId, ordinal),
    type: "user_message",
    messageId: `message-${id}`,
    text,
    inputIntent: "turn_start",
    attachments: [],
    createdBy: "user",
  }) as unknown as IWireTurnItem;

const conversation = (turnItems: unknown[], runs: object[] = [run("run-1", 1)]) =>
  ({
    ...emptyProjection(),
    runs,
    turnItems,
    visibleTurnItems: (turnItems as IWireTurnItem[]).map(localRow),
  }) as unknown as IWireProjection;

const picture: IStoredAttachment = {
  Id: "pic",
  Kind: "image",
  Name: "pic.png",
  MimeType: "image/png",
  SizeBytes: 4,
  PastedText: false,
};

const sideRow = (id: string) =>
  ({
    kind: "thread.updated",
    sequence: 50,
    location: "active",
    thread: {
      id,
      projectId: "p-1",
      title: "Side chat",
      status: "idle",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lineage: { rootThreadId: THREAD_ID, parentThreadId: THREAD_ID, sideChat: true },
      latestUserMessageAt: null,
    },
  }) as unknown as IWireShellItem;

async function opened(
  options: {
    startTurn?: (effect: IStartTurn) => void;
    forkThread?: () => void;
    projection?: IWireProjection;
    capabilities?: Record<string, boolean>;
    heldFiles?: boolean;
    /** Where the thread's earlier history starts, when it has any. */
    cursor?: string;
    historyPage?: (cursor: string) => Promise<IWireHistoryPage>;
  } = {},
) {
  const turns: IStartTurn[] = [];
  const forks: IForkThread[] = [];
  const server: ITestServer = await connect({
    ...(options.historyPage === undefined ? {} : { historyPage: options.historyPage }),
    commands: {
      startTurn: (effect: IStartTurn) => {
        turns.push(effect);
        options.startTurn?.(effect);
      },
      forkThread: async (effect: IForkThread) => {
        forks.push(effect);
        options.forkThread?.();
        await server.sendShell(sideRow(effect.TargetThreadId));
      },
    },
    resources: {
      methods: {
        "Composer/Files": {
          stored: () => (options.heldFiles === false ? [] : [picture]),
          forget: () => undefined,
          remove: () => undefined,
          upload: (_ctx: unknown, id: string) => ({ type: "image", id }),
        },
      },
    },
  });
  await server.sendConfig(capable(options.capabilities ?? { sideChats: true, freshContext: true }));
  await server.open();
  await server.sendThread({
    ...snapshotOf(
      options.projection ??
        ({ ...emptyProjection(), runs: [run("run-1", 1)] } as unknown as IWireProjection),
      1,
    ),
    ...(options.cursor === undefined
      ? {}
      : { historyCursor: options.cursor, hasMoreHistory: true, latestLocalTurnOrdinal: 9 }),
  });
  await server.sendThread({ kind: "synchronized" });
  return {
    server,
    turns,
    forks,
    offers: () => server.runtime.select(slashOffers, server.session()),
    submit: async (text: string) => {
      await server.runtime.dispatch(setDraft, server.sessionId(), text);
      await server.runtime.dispatch(send, server.sessionId(), "auto");
      await settled();
    },
    side: () => sideThreadOf(server.session().Panels.Right),
  };
}

describe("the commands a thread offers", () => {
  it("offers /side and /clear only where the server can run them", async () => {
    expect((await opened()).offers()).toMatchObject({ SideChat: { Blocked: null }, Clear: true });
    expect((await opened({ capabilities: {} })).offers()).toMatchObject({
      SideChat: null,
      Clear: false,
    });
  });

  it("lists the provider's /compact only for a conversation that can take it now", async () => {
    const asked = (text: string) => conversation([userItem("user-1", "run-1", 1, text)]);
    const compact = async (projection: IWireProjection) => {
      const { server, offers } = await opened({ projection });
      return { server, offered: () => offers().Compact };
    };
    expect((await compact(emptyProjection())).offered()).toBe(false);
    expect((await compact(asked("/compact"))).offered()).toBe(false);
    const { server, offered } = await compact(asked("Explain this"));
    expect(offered()).toBe(true);
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null);
    expect(offered()).toBe(false);
    expect((await compact(waitingOnApprovals(["r-1"]))).offered()).toBe(false);
  });

  it("holds /clear back from a thread with no runs, or with a request to answer", async () => {
    expect((await opened({ projection: emptyProjection() })).offers().Clear).toBe(false);
    expect((await opened({ projection: waitingOnApprovals(["r-1"]) })).offers().Clear).toBe(false);
  });
});

describe("/clear", () => {
  it("arms the next message only, and sends nothing itself", async () => {
    const { server, turns, submit } = await opened();
    await submit("/clear");
    expect(turns).toEqual([]);
    expect(server.session()).toMatchObject({ FreshSession: true, Draft: "" });
    await submit("start over");
    await submit("carry on");
    expect(turns.map((turn) => [turn.Text, turn.FreshContext])).toEqual([
      ["start over", true],
      ["carry on", undefined],
    ]);
    expect(server.session().FreshSession).toBe(false);
  });

  it("goes to the provider as text where the server can't start afresh", async () => {
    const { turns, submit } = await opened({ capabilities: {} });
    await submit("/clear");
    expect(turns.map((turn) => turn.Text)).toEqual(["/clear"]);
  });

  it("can be taken back, and stays armed when the message is refused", async () => {
    const { server, turns, submit } = await opened({
      startTurn: () => {
        throw serverFailure("Refused");
      },
    });
    await submit("/clear");
    await submit("start over");
    expect(server.session()).toMatchObject({ FreshSession: true, Draft: "start over" });
    await server.runtime.dispatch(setFreshSession, server.sessionId(), false);
    await submit("start over");
    expect(turns.map((turn) => turn.FreshContext)).toEqual([true, undefined]);
  });
});

describe("/fork", () => {
  const reply = (id: string, runId: string, ordinal: number, status = "completed") =>
    ({ ...assistantItem(id, runId, ordinal, "Done"), status }) as IWireTurnItem;
  const history = (items: IWireTurnItem[], nextCursor: string | null) =>
    ({
      snapshotSequence: 1,
      items: items.map((item, index) => localRow(item, index)),
      nextCursor,
      hasMoreHistory: nextCursor !== null,
    }) as unknown as IWireHistoryPage;

  it("forks from the last finished response, not the one still coming", async () => {
    const { forks, submit, offers, server } = await opened({
      projection: conversation(
        [reply("a-1", "run-1", 2), reply("a-2", "run-2", 4, "running")],
        [run("run-1", 1), run("run-2", 2, "running")],
      ),
    });
    expect(offers().Fork).toBe(true);
    await submit("/fork");
    expect(forks).toMatchObject([{ SourceThreadId: THREAD_ID, RunId: "run-1" }]);
    expect(server.session().Draft).toBe("");
    expect(server.environment().Local.SelectedThreadId).toBe(forks[0]!.TargetThreadId);
  });

  it("says so, and keeps the message, when nothing can be forked", async () => {
    const { forks, turns, submit, offers, server } = await opened();
    expect(offers().Fork).toBe(false);
    await submit("/fork");
    expect([forks, turns]).toEqual([[], []]);
    expect(server.session().Draft).toBe("/fork");
    expect(server.takeToasts()).toMatchObject([
      { Kind: "info", Title: "Cannot fork from the last response." },
    ]);
  });

  it("goes to the provider as text with an attachment", async () => {
    const { server, forks, turns, submit } = await opened({
      projection: conversation([reply("a-1", "run-1", 2)]),
    });
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null);
    await submit("/fork");
    expect(forks).toEqual([]);
    expect(turns.map((turn) => turn.Text)).toEqual(["/fork"]);
  });

  it("loads earlier pages until one holds a response", async () => {
    const asked: string[] = [];
    const pages: Record<string, IWireHistoryPage> = {
      older: history([userItem("user-1", "run-1", 3, "Go on")], "oldest"),
      oldest: history([reply("a-1", "run-1", 1)], null),
    };
    const { forks, submit } = await opened({
      projection: conversation([commandItem("c-9", "run-1", 9)]),
      cursor: "older",
      historyPage: async (cursor) => {
        asked.push(cursor);
        return pages[cursor]!;
      },
    });
    await submit("/fork");
    expect(asked).toEqual(["older", "oldest"]);
    expect(forks).toMatchObject([{ RunId: "run-1" }]);
  });

  it("leaves a draft changed while a page loads", async () => {
    let answer!: (page: IWireHistoryPage) => void;
    const { server, forks } = await opened({
      projection: conversation([commandItem("c-9", "run-1", 9)]),
      cursor: "older",
      historyPage: () => new Promise((resolve) => (answer = resolve)),
    });
    await server.runtime.dispatch(setDraft, server.sessionId(), "/fork");
    const forking = server.runtime.dispatch(forkLatest, server.sessionId(), "/fork", "");
    await settled();
    await server.runtime.dispatch(setDraft, server.sessionId(), "never mind");
    answer(history([reply("a-1", "run-1", 1)], null));
    await forking;
    expect(forks).toEqual([]);
    expect(server.session().Draft).toBe("never mind");
    expect(server.takeToasts()).toHaveLength(1);
  });
});

describe("/side", () => {
  it("sends the question, its files and the thread's picks to a new side chat", async () => {
    const { server, turns, submit, side } = await opened();
    await server.runtime.dispatch(setRuntimeMode, server.sessionId(), "approval-required");
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null);
    await submit("/side why this way?");
    expect(side()).not.toBeNull();
    expect(turns).toMatchObject([
      { ThreadId: side(), Text: "why this way?", RuntimeMode: "approval-required" },
    ]);
    expect(server.session()).toMatchObject({ Draft: "", Attachments: [] });
    expect(server.session(side()!)).toMatchObject({ Draft: "", Attachments: [] });
  });

  it("opens an empty side chat when it asks nothing", async () => {
    const { server, turns, submit, side } = await opened();
    await submit("/btw");
    expect(side()).not.toBeNull();
    expect(turns).toEqual([]);
    expect(server.session().Draft).toBe("");
  });

  it("keeps the message when the side chat can't start", async () => {
    const { server, turns, submit } = await opened({
      forkThread: () => {
        throw serverFailure("Refused");
      },
    });
    await submit("/side why?");
    expect(server.session()).toMatchObject({ Draft: "/side why?", SideChatError: "Refused" });
    expect(turns).toEqual([]);
  });

  it("keeps the message, and starts nothing, when an attachment is gone", async () => {
    const { server, submit, side } = await opened({ heldFiles: false });
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null);
    await submit("/side look at this");
    expect(side()).toBeNull();
    expect(server.session()).toMatchObject({
      Draft: "/side look at this",
      Attachments: [{ Id: "pic" }],
    });
  });

  it("keeps the question in the side chat when its send is refused", async () => {
    const { server, submit, side } = await opened({
      startTurn: () => {
        throw serverFailure("Refused");
      },
    });
    await submit("/side why?");
    expect(server.session().Draft).toBe("");
    expect(server.session(side()!)).toMatchObject({ Draft: "why?", SendError: "Refused" });
  });

  it("says why and keeps the text where side chats aren't possible", async () => {
    const { server, turns, submit } = await opened({ capabilities: {} });
    await submit("/side why?");
    expect(server.takeToasts()).toMatchObject([{ Title: "Side chat not started" }]);
    expect(server.session().Draft).toBe("/side why?");
    expect(turns).toEqual([]);
  });
});
