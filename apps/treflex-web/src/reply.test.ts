import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IForkThread, IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IStashEntry } from "./Infrastructure/stashMemory";
import type { IWireShellItem, IWireThreadEvent, IWireTurnItem } from "./Infrastructure/wire";
import { getDefaultOpenThread, type IOpenThread } from "./OpenThread";
import { promptLinkFor } from "./promptLink";
import { replyRecord, responseSubagents, withReply } from "./reply";
import { restoreStash, stashDraft } from "./Stash";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  type IEffectStubs,
  type IStoredDrafts,
  replayProvider,
} from "./testing/server";
import { commandItem, emptyProjection, run, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import { send, setDraft, setReplyTo } from "./ThreadSession";

const reply = (messageId = "m-1", threadId = THREAD_ID) =>
  replyRecord({
    EnvironmentId: ENV,
    ThreadId: threadId,
    MessageId: messageId,
    ItemId: `item-${messageId}`,
    Opening: { text: "The tests pass", start: 0, end: 14, prefix: "", suffix: "" },
    Subagents: [],
  });

describe("a reply's text", () => {
  it("starts with the response's reference, once", () => {
    const sent = withReply("run them again", reply());
    expect(sent).toMatch(/^\[.*\]\(.+\) run them again$/);
    expect(withReply(sent, reply())).toBe(sent);
    expect(withReply("alone", undefined)).toBe("alone");
  });

  it("cuts a long response's label without splitting an emoji", () => {
    const text = `${"a".repeat(63)}😀 and more`;
    const { label } = replyRecord({
      EnvironmentId: ENV,
      ThreadId: THREAD_ID,
      MessageId: "m-1",
      ItemId: "i",
      Opening: { text, start: 0, end: text.length, prefix: "", suffix: "" },
      Subagents: [],
    });
    expect(label).toBe("a".repeat(63));
  });
});

describe("the subagents a response reported on", () => {
  const notice = (id: string, child: string) =>
    ({
      ...commandItem(id, "run-1", 1),
      type: "notification",
      source: { kind: "subagent", childThreadId: child, taskIds: [] },
    }) as unknown as IWireTurnItem;
  const words = (id: string) =>
    ({
      ...commandItem(id, "run-1", 1),
      type: "assistant_message",
      messageId: `m-${id}`,
      text: id,
    }) as unknown as IWireTurnItem;
  const threadOf = (...items: IWireTurnItem[]) => {
    const open = getDefaultOpenThread(ENV, THREAD_ID) as IOpenThread;
    for (const item of items) {
      open.Timeline.push(item.id);
      open.Rows[item.id] = { visibility: "local", sourceThreadId: THREAD_ID };
      open.TurnItems[item.id] = item;
    }
    return open;
  };

  it("are those named by the run of notices just before it", () => {
    const open = threadOf(
      notice("old", "child-0"),
      words("first"),
      notice("a", "child-a"),
      notice("b", "child-b"),
      words("second"),
    );
    const titles: Record<string, string> = { "child-a": "Tests" };
    expect(responseSubagents(open, "second", (id) => titles[id])).toMatchObject([
      { threadId: "child-b", title: "Agent" },
      { threadId: "child-a", title: "Tests" },
    ]);
    expect(responseSubagents(open, "old", () => undefined)).toEqual([]);
  });
});

describe("replying", () => {
  async function drafting(commands: IEffectStubs = {}, stored?: IStoredDrafts) {
    const sent: IStartTurn[] = [];
    let stash: IStashEntry[] = [];
    const server = await connect({
      ...(stored === undefined ? {} : { stored }),
      commands: {
        startTurn: (turn: IStartTurn) => void sent.push(copy(turn)),
        storedStash: () => copy(stash),
        addToStash: ({ Entry }) => {
          stash = [copy(Entry), ...stash];
          return "kept";
        },
        takeFromStash: ({ Id }) => {
          const taken = stash.find((entry) => entry.Id === Id) ?? null;
          stash = stash.filter((entry) => entry !== taken);
          return copy(taken);
        },
        ...commands,
      },
      resources: {
        methods: {
          "Composer/Files": {
            stored: () => [],
            forget: () => {},
            stash: () => ({ Refused: null, Files: [], Oversized: [], Unreadable: [] }),
            unstash: () => ({ Picked: [], Expired: [], Unreadable: [], Skipped: [] }),
          },
        },
      },
    });
    await server.open();
    const { runtime } = server;
    return {
      server,
      sent,
      stash: () => stash,
      held: () => server.session().ReplyTo?.contextId,
      reply: (record: ReturnType<typeof reply> | null = reply()) =>
        runtime.dispatch(setReplyTo, server.sessionId(), record),
      write: (text: string) => runtime.dispatch(setDraft, server.sessionId(), text),
      post: () => runtime.dispatch(send, server.sessionId()),
      keep: () => runtime.dispatch(stashDraft, server.envId(), THREAD_ID),
      bring: (id: string) => runtime.dispatch(restoreStash, server.envId(), THREAD_ID, id),
    };
  }

  it("sends the response's reference and record with the next message only", async () => {
    const at = await drafting();
    await at.reply();
    await at.write("run them again");
    await at.post();
    await at.write("thanks");
    await at.post();
    expect(at.sent).toMatchObject([
      {
        Text: withReply("run them again", reply()),
        Context: { version: 1, records: [reply()] },
      },
      { Text: "thanks" },
    ]);
    expect(at.sent[1]).not.toHaveProperty("Context");
  });

  it("sends nothing for a reply without words, and an ordinary message once it's dropped", async () => {
    const at = await drafting();
    await at.reply();
    await at.post();
    expect(at.sent).toEqual([]);
    await at.reply(null);
    await at.write("hello");
    await at.post();
    expect(at.sent.map((turn) => turn.Text)).toEqual(["hello"]);
  });

  it("stays, with the words, when the send fails", async () => {
    const at = await drafting({
      startTurn: () => {
        throw serverFailure("no");
      },
    });
    await at.reply();
    await at.write("run them again");
    await at.post();
    expect(at.server.session()).toMatchObject({ Draft: "run them again", SendError: "no" });
    expect(at.held()).toBe(reply().contextId);
  });

  it("keeps a reply picked while the last one was sending", async () => {
    let answer = () => {};
    const at = await drafting({
      startTurn: () => new Promise<void>((resolve) => (answer = resolve)),
    });
    await at.reply();
    await at.write("one");
    const sending = at.post();
    await at.reply(reply("m-2"));
    answer();
    await sending;
    expect(at.held()).toBe(reply("m-2").contextId);
  });

  it("comes back with the draft after a reload", async () => {
    const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
    const before = await drafting({}, stored);
    await before.reply();
    const after = await drafting({}, stored);
    expect(after.held()).toBe(reply().contextId);
  });

  it("goes into the stash, and back only into its own thread", async () => {
    const at = await drafting();
    await at.reply();
    await at.write("later");
    await at.keep();
    await settled();
    expect(at.held()).toBeUndefined();
    const [entry] = at.stash();
    await at.bring(entry!.Id);
    await settled();
    expect(at.held()).toBe(reply().contextId);

    const elsewhere = { ...entry!, ReplyTo: reply("m-1", "thread-9") };
    const other = await drafting({
      storedStash: () => [copy(elsewhere)],
      takeFromStash: () => copy(elsewhere),
    });
    await other.bring(elsewhere.Id);
    await settled();
    expect(other.server.session().Draft).toBe("later");
    expect(other.held()).toBeUndefined();
  });

  it("goes to the side chat a /side question opens", async () => {
    const at = await drafting({
      forkThread: async (fork: IForkThread) => {
        await at.server.sendShell({
          kind: "thread.updated",
          sequence: 50,
          location: "active",
          thread: {
            id: fork.TargetThreadId,
            projectId: "p-1",
            title: "Side chat",
            status: "idle",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            lineage: { rootThreadId: THREAD_ID, parentThreadId: THREAD_ID, sideChat: true },
            latestUserMessageAt: null,
          },
        } as unknown as IWireShellItem);
      },
    });
    const snapshot = configSnapshot([replayProvider()]);
    await at.server.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, environment: { capabilities: { sideChats: true } } },
    } as never);
    await at.server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1)] } as never, 1),
    );
    await at.server.sendThread({ kind: "synchronized" } as unknown as IWireThreadEvent as never);
    await at.reply();
    await at.write("/side why?");
    await at.post();
    await settled();
    expect(at.sent).toMatchObject([
      { Text: withReply("why?", reply()), Context: { records: [reply()] } },
    ]);
    expect(at.sent[0]?.ThreadId).not.toBe(THREAD_ID);
    expect(at.held()).toBeUndefined();
  });
});

describe("a prompt's link", () => {
  it("holds the prompt, unless it's empty or too long for one", () => {
    const link = new URL(promptLinkFor(" fix it & go ")!);
    expect(link.pathname).toBe("/new");
    expect(link.searchParams.get("prompt")).toBe("fix it & go");
    expect(promptLinkFor("  ")).toBeNull();
    expect(promptLinkFor("a".repeat(8001))).toBeNull();
  });
});
