import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IStartTurn } from "./Infrastructure/commandEffects";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProjection, IWireShellItem } from "./Infrastructure/wire";
import { sideThreadOf } from "./RightPanel";
import { slashOffers } from "./slashCommands";
import { addAttachments, send, setDraft, setFreshSession, setRuntimeMode } from "./ThreadSession";
import { configSnapshot, connect, type ITestServer, replayProvider } from "./testing/server";
import {
  emptyProjection,
  run,
  snapshotOf,
  THREAD_ID,
  waitingOnApprovals,
} from "./testing/threadFixture";

const capable = (capabilities: Record<string, boolean>) => {
  const snapshot = configSnapshot([replayProvider()]);
  return { ...snapshot, config: { ...snapshot.config, environment: { capabilities } } };
};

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
  } = {},
) {
  const turns: IStartTurn[] = [];
  const server: ITestServer = await connect({
    commands: {
      startTurn: (effect: IStartTurn) => {
        turns.push(effect);
        options.startTurn?.(effect);
      },
      forkThread: async (effect: { TargetThreadId: string }) => {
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
  await server.sendThread(
    snapshotOf(
      options.projection ??
        ({ ...emptyProjection(), runs: [run("run-1", 1)] } as unknown as IWireProjection),
      1,
    ),
  );
  await server.sendThread({ kind: "synchronized" });
  return {
    server,
    turns,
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
    expect((await opened()).offers()).toEqual({ SideChat: { Blocked: null }, Clear: true });
    expect((await opened({ capabilities: {} })).offers()).toEqual({ SideChat: null, Clear: false });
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
