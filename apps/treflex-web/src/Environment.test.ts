import { AuthSettingsWriteScope, AuthTerminalReadScope } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  fireResource,
  fireTimer,
  publishToNearest,
  settled,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  addFolder,
  addProjectSettings,
  addSideChatToDraft,
  cloneControl,
  cloneProject,
  editors,
  keybindings,
  newProject,
  newThread,
  openInEditor,
  openSideThread,
  openThreadLink,
  openTurnDiff,
  preferEditor,
  projectCommand,
  removeProject,
  selectThread,
  ShellWait,
  startSideChat,
  threadCommand,
} from "./Environment";
import type { IAddressView } from "./Infrastructure/address";
import type {
  IStartClone,
  IStartTurn,
  IThreadCommand,
  IThreadDiff,
  IWireModelSelection,
} from "./Infrastructure/commandEffects";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { serverFailure, unansweredFailure } from "./Infrastructure/serverError";
import type { IWireShellItem, IWireThreadItem } from "./Infrastructure/wire";
import {
  Expire as expireThread,
  type IOpenThread,
  RETAIN_MS,
  threadLoadError,
  threadSynchronized,
} from "./OpenThread";
import { diffOf, fileOf, sideThreadOf } from "./RightPanel";
import { openView, writeSetting } from "./Settings";
import {
  addContextRecord,
  effectiveModel,
  effectiveRuntimeMode,
  openAttachment,
  openDiff,
  send,
  setDraft,
  setModelSelection,
  setRuntimeMode,
  toggleChangedFilesExpanded,
  toggleChangedFilesOpen,
  toggleDiffWhitespace,
} from "./ThreadSession";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  type ITestServer,
  replayProvider,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";
import { chipOf, commentOn } from "./testing/comments";
import {
  commandItem,
  emptyProjection,
  event,
  longThread,
  snapshotOf,
  thread,
  THREAD_ID,
} from "./testing/threadFixture";

describe("a changed session", () => {
  it("follows the server's shells and may bind script keys only while it's permitted to", async () => {
    const server = await connect();
    const grant = async (...permissions: string[]) => {
      await fireResource(server.runtime, server.environment(), "Session/Grant", {
        Session: { authenticated: true, permissions } as never,
      });
      await settled();
      return {
        Follows: server.runtime.resources().some((row) => row.key === "Terminal/List"),
        Listed: server.environment().Replica.Terminals !== null,
        MayBind: server.environment().Local.ScriptEdits.MayBind,
      };
    };
    expect(await grant("orchestration:read")).toEqual({
      Follows: false,
      Listed: false,
      MayBind: false,
    });
    expect(await grant(AuthTerminalReadScope, AuthSettingsWriteScope)).toEqual({
      Follows: true,
      Listed: false,
      MayBind: true,
    });
  });
});

const publishThread = action(function* publishThread(
  draft: IOpenThread,
  topic: "Thread/Expired" | "Thread/Missing",
): ActionGenerator {
  yield* publishToNearest(draft, topic, { ThreadId: draft.ThreadId });
});

function beside(server: ITestServer, hostId: string) {
  const { Right } = server.session(hostId).Panels;
  return { Diff: diffOf(Right), File: fileOf(Right), Side: sideThreadOf(Right) };
}

describe("selection", () => {
  const streams = (server: ITestServer) =>
    server.runtime
      .resources()
      .filter((resource) => resource.key === "Thread/Stream")
      .map((resource) => (resource.params as unknown as { ThreadId: string }).ThreadId);

  it("opening a thread closes the previous one's stream and keeps its session", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(setDraft, server.sessionId("a"), "kept");
    expect(streams(server)).toEqual(["a"]);
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    expect(streams(server)).toEqual(["b"]);
    expect(server.environment().Local.SelectedThreadId).toBe("b");
    expect(server.environment().Local.ThreadSessions["a"]!.Draft).toBe("kept");
    expect(server.address.thread).toBe("b");
  });

  it("keeps a left thread's data, and a return resumes its stream from where it stopped", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(longThread(3), 5));
    await server.sendThread({ kind: "synchronized" });
    const node = server.thread();
    const synchronized = () => server.runtime.select(threadSynchronized, server.thread());

    await server.runtime.dispatch(selectThread, server.envId(), "b");
    expect(streams(server)).toEqual(["b"]);
    expect(server.thread()).toBe(node);
    expect(server.runtime.timers(server.openId())).toMatchObject([
      { action: "Thread/Keep", payload: { Left: true } },
      { action: "Thread/Expire", everyMs: RETAIN_MS },
    ]);
    expect(synchronized()).toBe(false);

    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(server.thread()).toBe(node);
    const expiry = () =>
      server.runtime.timers(server.openId()).filter((timer) => timer.action === "Thread/Expire");
    expect(expiry()).toEqual([]);
    const row = server.runtime
      .resources()
      .find((resource) => resource.key === "Thread/Stream" && resource.ownerId === node.$Id);
    expect(row?.resumeFrom).toBe("LastSequence");
    expect(server.thread().LastSequence).toBe(5);
    expect(server.thread().Timeline).toEqual(["item-0", "item-1", "item-2"]);
    await server.sendThread({
      kind: "event",
      sequence: 6,
      event: event("turn-item.updated", commandItem("missed", "run-0", 9)),
    } as IWireThreadItem);
    await server.sendThread({ kind: "synchronized" });
    expect(server.thread().Timeline).toEqual(["item-0", "item-1", "item-2", "missed"]);
    expect(synchronized()).toBe(true);
  });

  it("drops a left thread when its retention expires, but not the selected one", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(longThread(3), 5));
    // Dispatched, since the selected thread has no timer running to fire.
    const expire = () => server.runtime.dispatch(expireThread, server.openId());
    await expire();
    await settled();
    expect(server.thread()).toBeDefined();

    await server.runtime.dispatch(selectThread, server.envId(), "b");
    const gone = server.disposed(server.openId());
    await expire();
    await gone;
    expect(server.thread()).toBeUndefined();
    expect(server.environment().Local.ThreadSessions[THREAD_ID]).toBeDefined();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(server.thread().LastSequence).toBe(0);
  });

  const row = (id: string, lineage: object) => ({
    id,
    projectId: "p-1",
    updatedAt: "2026-01-01T00:00:00.000Z",
    title: id,
    status: "idle",
    archivedAt: null,
    latestRunId: null,
    activeProviderThreadId: null,
    pendingRuntimeRequest: null,
    lineage,
  });
  const sideChatShell = (server: ITestServer) =>
    server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          row("a", { rootThreadId: "a", parentThreadId: null, relationshipToParent: null }),
          row("side", {
            rootThreadId: "a",
            parentThreadId: "a",
            relationshipToParent: null,
            sideChat: true,
          }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);

  it("a side thread opens beside the selected one without a history step, and closing it retains it", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    expect(server.environment().Local.SelectedThreadId).toBe("a");
    expect(beside(server, "a").Side).toBe("s");
    expect(streams(server)).toEqual(["a", "s"]);
    expect(server.address.history.entries).toHaveLength(2);
    const side = server.environment().Replica.OpenThreads["s"]!;
    await server.closeFront("a");
    expect(beside(server, "a").Side).toBeNull();
    expect(streams(server)).toEqual(["a"]);
    expect(server.runtime.timers(side.$Id)).toMatchObject([{ action: "Thread/Expire" }]);
  });

  it("the modifier opens a side thread in the other place, and the setting swaps them", async () => {
    const server = await connect({ commands: { storeClientSettings: () => {} } });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "alternate");
    expect(server.environment().Local.SelectedThreadId).toBe("s");
    expect(server.address.thread).toBe("s");
    await server.go(-1);
    expect(beside(server, "a").Side).toBeNull();

    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { sideThreadOpenTarget: "main" },
    });
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "alternate");
    expect(beside(server, "a").Side).toBe("s");
    await server.runtime.dispatch(openSideThread, server.envId(), "t", "primary");
    expect(server.environment().Local.SelectedThreadId).toBe("t");
  });

  it("opens the thread's own parent in place, and moves a side thread to the main view without it staying beside", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "a", "primary");
    expect(beside(server, "a").Side).toBeNull();
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "main");
    expect(server.environment().Local.SelectedThreadId).toBe("s");
    expect(beside(server, "a").Side).toBeNull();
    expect(streams(server)).toEqual(["s"]);
  });

  it("leaving a thread retains its side thread, a return reopens both, and a shown one doesn't expire", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    expect(streams(server)).toEqual(["b"]);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    expect(streams(server)).toEqual(["a", "s"]);
    const side = server.environment().Replica.OpenThreads["s"]!;
    await server.runtime.dispatch(publishThread, side, "Thread/Expired");
    await settled();
    expect(server.environment().Replica.OpenThreads["s"]).toBeDefined();
  });

  it("deleting or losing a thread retains the side thread beside it", async () => {
    const server = await connect();
    const expiring = (threadId: string) =>
      server.runtime.timers(server.environment().Replica.OpenThreads[threadId]!.$Id);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    await server.runtime.dispatch(threadCommand, server.envId(), "a", { Kind: "delete" });
    expect(streams(server)).not.toContain("s");
    expect(expiring("s")).toMatchObject([{ action: "Thread/Expire" }]);

    await server.runtime.dispatch(selectThread, server.envId(), "c");
    await server.runtime.dispatch(openSideThread, server.envId(), "t", "primary");
    const missing = server.environment().Replica.OpenThreads["c"]!;
    await server.runtime.dispatch(publishThread, missing, "Thread/Missing");
    await settled();
    expect(streams(server)).not.toContain("t");
    expect(expiring("t")).toMatchObject([{ action: "Thread/Expire" }]);
  });

  let shellSequence = 10;
  const sideChatRow = (server: ITestServer, id: string) =>
    server.sendShell({
      kind: "thread.updated",
      sequence: shellSequence++,
      location: "active",
      thread: {
        ...row(id, {
          rootThreadId: "a",
          parentThreadId: "a",
          relationshipToParent: null,
          sideChat: true,
        }),
        latestUserMessageAt: null,
      },
    } as unknown as IWireShellItem);

  it("a side chat started just before leaving its thread is beside it on return", async () => {
    let release = () => {};
    const server: ITestServer = await connect({
      commands: {
        forkThread: (effect: { TargetThreadId: string }) =>
          new Promise<void>((resolve) => {
            release = () => void sideChatRow(server, effect.TargetThreadId).then(() => resolve());
          }),
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    const started = server.runtime.dispatch(startSideChat, server.envId());
    await settled();
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    release();
    await started;
    const sideId = beside(server, "a").Side;
    expect(sideId).toEqual(expect.any(String));
    expect(streams(server)).toEqual(["b"]);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    expect(streams(server)).toEqual(["a", sideId]);
  });

  it("a side chat that arrives after the person moved on leaves the thread now beside them live", async () => {
    let release = () => {};
    const server: ITestServer = await connect({
      commands: {
        forkThread: (effect: { TargetThreadId: string }) =>
          new Promise<void>((resolve) => {
            release = () => void sideChatRow(server, effect.TargetThreadId).then(() => resolve());
          }),
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    const started = server.runtime.dispatch(startSideChat, server.envId());
    await settled();
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    await server.runtime.dispatch(openSideThread, server.envId(), "s", "primary");
    release();
    await started;
    await settled();
    expect(beside(server, "a").Side).not.toBe("s");
    expect(beside(server, "b").Side).toBe("s");
    expect(streams(server)).toEqual(["b", "s"]);
    expect(server.runtime.timers(server.environment().Replica.OpenThreads["s"]!.$Id)).toEqual([]);
  });

  async function besideSideChat(commands: IEffectStubs = {}, files: IStoredAttachment[] = []) {
    const deleted: string[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: IThreadCommand }) => {
          if (effect.Command.Kind === "delete" && effect.Command.OnlyIfUnused === true)
            deleted.push(effect.ThreadId);
        },
        threadDiff: () => ({ Diff: "patch", Repositories: [] }),
        ...commands,
      },
      stored: { Drafts: new Map(), Files: new Map([["side", files]]) },
    });
    await sideChatShell(server);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "side", "primary");
    return {
      server,
      deleted,
      panels: () => beside(server, "a"),
      open: (threadId: string) =>
        server.runtime.dispatch(openSideThread, server.envId(), threadId, "primary"),
      close: async () => {
        await server.closeFront("a");
        await settled();
      },
    };
  }

  it("a diff or a file opens in front of a side chat, and closing it shows the side chat again", async () => {
    const { server, deleted, panels, close } = await besideSideChat();
    await server.runtime.dispatch(openDiff, server.sessionId("a"), "turn", 1);
    expect(panels()).toMatchObject({ Side: null, Diff: { TurnCount: 1 } });
    expect(streams(server)).toEqual(["a"]);
    await close();
    expect(panels()).toMatchObject({ Side: "side", Diff: null });

    await server.runtime.dispatch(openAttachment, server.sessionId("a"), {
      Kind: "attachment",
      Id: "file-1",
      Name: "shot.png",
      MimeType: "image/png",
      SizeBytes: 1,
    });
    expect(panels()).toMatchObject({ Side: null, File: { ThreadId: "a" } });
    await close();
    expect(panels()).toMatchObject({ Side: "side", File: null });
    expect(streams(server)).toEqual(["a", "side"]);
    expect(deleted).toEqual([]);
  });

  it("another side thread opens in front of a side chat, and an unused one is deleted only once it's closed itself", async () => {
    const { server, deleted, panels, open, close } = await besideSideChat();
    await sideChatRow(server, "later");
    await open("later");
    await settled();
    expect(panels().Side).toBe("later");
    expect(streams(server)).toEqual(["a", "later"]);
    expect(deleted).toEqual([]);

    await close();
    expect(deleted).toEqual(["later"]);
    expect(panels().Side).toBe("side");
    expect(streams(server)).toEqual(["a", "side"]);
    await close();
    expect(deleted).toEqual(["later", "side"]);
    expect(panels().Side).toBeNull();
    expect(streams(server)).toEqual(["a"]);
  });

  it("closing a side chat keeps it while it holds text, files or an unanswered send", async () => {
    const { server, deleted, open, close } = await besideSideChat({
      startTurn: () => {
        throw unansweredFailure();
      },
    });
    const side = () => server.sessionId("side");
    await server.runtime.dispatch(setDraft, side(), "half a question");
    await close();
    await open("side");
    expect(server.session("side").Draft).toBe("half a question");

    await server.runtime.dispatch(send, side());
    await server.runtime.dispatch(setDraft, side(), "");
    await close();
    await open("side");
    expect(deleted).toEqual([]);

    const withFile = await besideSideChat({}, [
      {
        Id: "file-1",
        Kind: "file",
        Name: "notes.txt",
        MimeType: "text/plain",
        SizeBytes: 1,
        PastedText: false,
      },
    ]);
    await withFile.close();
    expect(withFile.panels().Side).toBeNull();
    expect(withFile.deleted).toEqual([]);
  });

  it("a side chat deleted unused is forgotten once its row goes, and one the server kept isn't", async () => {
    const { server, open, close } = await besideSideChat();
    const held = () => server.environment().Local.ThreadSessions["side"];
    const rowGoes = () =>
      server.sendShell({
        kind: "thread.removed",
        sequence: shellSequence++,
        threadId: "side",
        location: "active",
      } as unknown as IWireShellItem);
    await close();
    expect(held()).toBeDefined();
    await open("side");
    await rowGoes();
    expect(held()).toBeDefined();

    await sideChatRow(server, "side");
    await close();
    await rowGoes();
    expect(held()).toBeUndefined();
  });

  it("adding a side chat to the main thread's draft puts its chip at the end, once", async () => {
    const { server } = await besideSideChat();
    await server.runtime.dispatch(setDraft, server.sessionId("a"), "compare with");
    await server.runtime.dispatch(addSideChatToDraft, server.envId(), "side");
    const draft = server.session("a").Draft;
    expect(draft).toMatch(/^compare with \S/);
    expect(Object.values(server.session("a").Contexts)).toMatchObject([
      { kind: "thread", threadId: "side" },
    ]);
    await server.runtime.dispatch(addSideChatToDraft, server.envId(), "side");
    expect(server.session("a").Draft).toBe(draft);
  });

  it("a deleted side chat gives way to the tab beside it, and one behind that's deleted loses its tab", async () => {
    const { server, panels, open, close } = await besideSideChat();
    await sideChatRow(server, "later");
    const remove = (threadId: string) =>
      server.runtime.dispatch(threadCommand, server.envId(), threadId, { Kind: "delete" });
    await open("later");
    await remove("later");
    expect(panels().Side).toBe("side");
    expect(streams(server)).toContain("side");

    await sideChatRow(server, "last");
    await open("last");
    await remove("side");
    await close();
    expect(panels().Side).toBeNull();
  });

  it("a side thread's turn diff opens in front of it, and closing the diff shows the side thread again", async () => {
    const asked: Array<[string, number]> = [];
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push([effect.ThreadId, effect.ToTurnCount]);
          return { Diff: "patch", Repositories: [] };
        },
      },
    });
    await sideChatShell(server);
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(openSideThread, server.envId(), "side", "primary");
    await server.runtime.dispatch(openTurnDiff, server.envId(), "side", 2, "src/hello.txt");
    await settled();
    const panels = () => beside(server, "a");
    expect(panels()).toMatchObject({
      Side: null,
      Diff: { ThreadId: "side", TurnCount: 2, File: "src/hello.txt", Text: "patch" },
    });
    expect(beside(server, "side").Diff).toBeNull();
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId("a"));
    await settled();
    expect(asked).toEqual([
      ["side", 2],
      ["side", 2],
    ]);

    await server.closeFront("a");
    expect(panels()).toMatchObject({ Side: "side", Diff: null });
    expect(streams(server)).toEqual(["a", "side"]);

    await server.runtime.dispatch(openTurnDiff, server.envId(), "side", 2, null);
    await server.runtime.dispatch(openSideThread, server.envId(), "side", "primary");
    expect(panels()).toMatchObject({ Side: "side", Diff: { ThreadId: "side" } });

    await server.runtime.dispatch(openTurnDiff, server.envId(), "side", 2, null);
    await server.runtime.dispatch(threadCommand, server.envId(), "side", { Kind: "delete" });
    expect(panels()).toMatchObject({ Side: null, Diff: null });

    await server.runtime.dispatch(openTurnDiff, server.envId(), "a", 1, null);
    expect(panels().Diff).toMatchObject({ ThreadId: "a", TurnCount: 1 });
  });

  it("a link to a side chat opens its parent with the side chat beside it", async () => {
    const server = await connect();
    await sideChatShell(server);
    await server.runtime.dispatch(openThreadLink, server.envId(), "side");
    expect(server.environment().Local.SelectedThreadId).toBe("a");
    expect(beside(server, "a").Side).toBe("side");
    await server.runtime.dispatch(openThreadLink, server.envId(), "b");
    expect(server.environment().Local.SelectedThreadId).toBe("b");
  });

  it("starting a side chat forks the latest stable point and opens it beside, with the parent's picks", async () => {
    const forks: unknown[] = [];
    const server: ITestServer = await connect({
      commands: {
        forkThread: async (effect: { TargetThreadId: string }) => {
          forks.push(effect);
          await sideChatRow(server, effect.TargetThreadId);
        },
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(setRuntimeMode, server.sessionId("a"), "approval-required");
    await server.runtime.dispatch(startSideChat, server.envId());
    const sideId = beside(server, "a").Side;
    expect(forks).toMatchObject([
      { SourceThreadId: "a", TargetThreadId: sideId, RunId: null, Title: "Side chat" },
    ]);
    expect(streams(server)).toEqual(["a", sideId]);
    expect(server.session(sideId!).RuntimeMode).toBe("approval-required");
  });

  it("a side chat sends the comments of the message that starts it", async () => {
    const sent: IStartTurn[] = [];
    const server: ITestServer = await connect({
      commands: {
        forkThread: (effect: { TargetThreadId: string }) =>
          sideChatRow(server, effect.TargetThreadId),
        startTurn: (turn: IStartTurn) => void sent.push(turn),
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    const comment = commentOn("review-comment_1");
    await server.runtime.dispatch(addContextRecord, server.sessionId("a"), comment);
    const Prompt = chipOf(comment);
    const Text = `/btw ${Prompt}`;
    await server.runtime.dispatch(setDraft, server.sessionId("a"), Text);
    await server.runtime.dispatch(startSideChat, server.envId(), { ThreadId: "a", Text, Prompt });
    await settled();
    expect(sent).toMatchObject([
      {
        ThreadId: beside(server, "a").Side,
        Text: Prompt,
        Context: { version: 1, records: [comment] },
      },
    ]);
    expect(server.session("a").Draft).toBe("");
  });

  it("a side chat retried after an unanswered fork resends the same ids, and a refused one starts afresh", async () => {
    const forks: Array<{ TargetThreadId: string; CommandId: string }> = [];
    const answers = [unansweredFailure(), serverFailure("Refused"), undefined];
    const server: ITestServer = await connect({
      commands: {
        forkThread: async (effect: { TargetThreadId: string; CommandId: string }) => {
          forks.push(effect);
          const answer = answers.shift();
          if (answer !== undefined) throw answer;
          await sideChatRow(server, effect.TargetThreadId);
        },
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(startSideChat, server.envId());
    expect(server.session("a").SideChatError).toBe(unansweredFailure().message);
    await server.runtime.dispatch(startSideChat, server.envId());
    expect(server.session("a").SideChatError).toBe("Refused");
    await server.runtime.dispatch(startSideChat, server.envId());
    const [first, second, third] = forks;
    expect(second).toMatchObject({
      TargetThreadId: first!.TargetThreadId,
      CommandId: first!.CommandId,
    });
    expect(third!.TargetThreadId).not.toBe(first!.TargetThreadId);
    expect(third!.CommandId).not.toBe(first!.CommandId);
    expect(beside(server, "a").Side).toBe(third!.TargetThreadId);
  });

  it("a side chat opens once its shell row arrives, and one whose row never does says so and keeps its ids", async () => {
    const forks: Array<{ TargetThreadId: string; CommandId: string }> = [];
    const server = await connect({
      commands: {
        forkThread: (effect: { TargetThreadId: string; CommandId: string }) =>
          void forks.push(effect),
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    const waiting = server.runtime.dispatch(startSideChat, server.envId());
    await settled();
    expect(beside(server, "a").Side).toBeNull();
    const shellWait = () =>
      server.runtime
        .timers(server.envId())
        .filter((timer) => timer.action === "SideChat/ShellWait");
    expect(shellWait()).toMatchObject([{ everyMs: 5_000 }]);
    await sideChatRow(server, forks[0]!.TargetThreadId);
    await waiting;
    expect(beside(server, "a").Side).toBe(forks[0]!.TargetThreadId);
    expect(shellWait()).toEqual([]);

    await server.closeFront("a");
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    const lost = server.runtime.dispatch(startSideChat, server.envId());
    await settled();
    await fireTimer(server.runtime, server.envId(), ShellWait);
    await lost;
    expect(server.session("b").SideChatError).toBe(
      "The side chat was created, but it did not reach this client.",
    );
    expect(beside(server, "b").Side).toBeNull();
    const retried = server.runtime.dispatch(startSideChat, server.envId());
    await settled();
    expect(forks[2]).toMatchObject({
      TargetThreadId: forks[1]!.TargetThreadId,
      CommandId: forks[1]!.CommandId,
    });
    await sideChatRow(server, forks[2]!.TargetThreadId);
    await retried;
    expect(beside(server, "b").Side).toBe(forks[1]!.TargetThreadId);
  });

  it("a reload returns to the thread in the address", async () => {
    const server = await connect({ address: "from-address" });
    expect(streams(server)).toEqual(["from-address"]);
    expect(server.environment().Local.SelectedThreadId).toBe("from-address");
  });

  it("each thread or page opened adds a history entry, and back and forward return to them", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "general" });
    expect(server.address.history.entries.map((entry) => [entry.Thread, entry.View?.Kind])).toEqual(
      [
        [null, undefined],
        ["a", undefined],
        ["b", undefined],
        ["b", "settings"],
      ],
    );
    await server.go(-1);
    expect(server.environment().Local.View).toBeNull();
    expect(server.environment().Local.SelectedThreadId).toBe("b");
    await server.go(-1);
    expect(server.environment().Local.SelectedThreadId).toBe("a");
    expect(streams(server)).toEqual(["a"]);
    await server.go(-1);
    expect(server.environment().Local.SelectedThreadId).toBeNull();
    expect(streams(server)).toEqual([]);
    await server.go(3);
    expect(server.environment().Local.View).toEqual({ Kind: "settings", Page: "general" });
    expect(server.environment().Local.SelectedThreadId).toBe("b");
    expect(server.address.history.entries).toHaveLength(4);
  });

  it("a new thread's draft is in the address, so back and a reload return to it", async () => {
    const server = await connect();
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    await server.runtime.dispatch(setDraft, server.sessionId(draftId), "Unsent");
    expect(server.address.newThreadIn).toBe("project-1");
    expect(server.address.thread).toBeNull();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.go(-1);
    expect(server.environment().Local.SelectedThreadId).toBe(draftId);

    const reloaded = await connect({
      commands: {
        address: () => ({ Thread: null, NewThreadIn: "project-1", View: null }),
      },
      stored: server.stored,
    });
    expect(reloaded.environment().Local.SelectedThreadId).toBe(draftId);
    expect(reloaded.session(draftId).NewThreadProjectId).toBe("project-1");
  });

  it("keeps a changed files card's open state and Expand all folders across a reload", async () => {
    const stored = { Drafts: new Map(), Files: new Map() };
    const server = await connect({ address: THREAD_ID, stored });
    await server.runtime.dispatch(toggleChangedFilesExpanded, server.sessionId(), "run-1");
    await server.runtime.dispatch(toggleChangedFilesExpanded, server.sessionId(), "run-2");
    await server.runtime.dispatch(toggleChangedFilesExpanded, server.sessionId(), "run-1");
    await server.runtime.dispatch(toggleChangedFilesOpen, server.sessionId(), "run-2");
    await server.runtime.dispatch(toggleChangedFilesOpen, server.sessionId(), "run-3");
    await server.runtime.dispatch(toggleChangedFilesOpen, server.sessionId(), "run-4");
    await server.runtime.dispatch(toggleChangedFilesOpen, server.sessionId(), "run-4");
    const reloaded = await connect({ address: THREAD_ID, stored });
    expect(reloaded.session(THREAD_ID).ChangedFiles).toEqual({
      "run-2": { Open: true, Expanded: true },
      "run-3": { Open: true, Expanded: false },
    });
    await reloaded.runtime.dispatch(toggleChangedFilesOpen, reloaded.sessionId(), "run-2");
    expect(reloaded.session(THREAD_ID).ChangedFiles["run-2"]).toEqual({
      Open: false,
      Expanded: true,
    });
  });

  it("a thread that fails to load shows the error until a retry loads it", async () => {
    const server = await connect({ address: THREAD_ID });
    const loadError = () => server.runtime.select(threadLoadError, server.thread());
    await fireResource(server.runtime, server.openId(), "Thread/Stream", {
      Failed: "Thread not readable",
    });
    expect(loadError()).toBe("Thread not readable");
    await server.sendThread({ kind: "synchronized" });
    expect(loadError()).toBe("Thread not readable");
    await server.sendThread(snapshotOf(longThread(1), 1));
    expect(loadError()).toBeNull();
  });

  it("a thread the server doesn't have closes, and its address goes without a history entry", async () => {
    const server = await connect({ address: THREAD_ID });
    const gone = server.disposed(server.openId());
    await fireResource(server.runtime, server.openId(), "Thread/Stream", { Missing: true });
    await gone;
    await settled();
    expect(server.environment().Local.SelectedThreadId).toBeNull();
    expect(server.environment().Replica.OpenThreads[THREAD_ID]).toBeUndefined();
    expect(server.address.history.entries).toEqual([
      { Thread: null, NewThreadIn: null, View: null },
    ]);
  });

  it("deleting the selected thread clears the selection and the address", async () => {
    const server = await connect({ address: THREAD_ID });
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const gone = server.disposed(server.sessionId());
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("thread.deleted", {}),
    } as IWireThreadItem);
    await gone;
    await settled();
    expect(server.address.thread).toBeNull();
    expect(server.address.history.entries).toHaveLength(1);
    expect(server.environment().Local.SelectedThreadId).toBeNull();
  });
});

describe("writing to the server", () => {
  const codex = (extra: Record<string, unknown> = {}) =>
    wireProvider("codex", [{ slug: "gpt-5.4", name: "GPT-5.4", isDefault: true }], extra);
  const replay = { instanceId: "devReplay", model: "showcase" };

  const codexWithEffort = configSnapshot([
    wireProvider("codex", [
      {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
              ],
            },
          ],
        },
      },
    ]),
  ]);
  const medium = {
    instanceId: "codex",
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "medium" }],
  } as unknown as IWireModelSelection;

  const draftProjectOf = (server: ITestServer) => {
    const selected = server.environment().Local.SelectedThreadId;
    return selected === null
      ? null
      : server.environment().Local.ThreadSessions[selected]?.NewThreadProjectId;
  };

  it("a new thread starts on the first ready provider and the project's permission mode", async () => {
    const server = await connect();
    await server.sendConfig(
      configSnapshot([codex({ status: "error" }), replayProvider()], {
        ...WIRE_SETTINGS,
        projectSettingsOverrides: { "project-1": { defaultRuntimeMode: "approval-required" } },
      }),
    );
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draft = () => server.session(server.environment().Local.SelectedThreadId!);
    expect(server.runtime.select(effectiveModel, draft())).toEqual(replay);
    expect(server.runtime.select(effectiveRuntimeMode, draft())).toBe("approval-required");
  });

  it("a new thread takes the project's default, else the open thread's model, over the last pick", async () => {
    const server = await connect();
    await server.sendConfig(
      configSnapshot([codex(), replayProvider()], {
        ...WIRE_SETTINGS,
        projectSettingsOverrides: { "project-2": { defaultModelSelection: replay } },
      }),
    );
    server.models.Last = replay as IWireModelSelection;
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const selected = () => server.session(server.environment().Local.SelectedThreadId!);
    expect(selected().SeededModel).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    server.models.Last = { instanceId: "codex", model: "gpt-5.4" } as IWireModelSelection;
    await server.runtime.dispatch(newThread, server.envId(), "project-2");
    expect(selected().SeededModel).toEqual(replay);
  });

  it("reopening a new thread without a pick seeds it again, and a pick is kept", async () => {
    const server = await connect();
    await server.sendConfig(configSnapshot([codex(), replayProvider()]));
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    expect(server.session(draftId).SeededModel).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    await server.runtime.dispatch(newThread, server.envId(), "project-2");
    await server.runtime.dispatch(
      setModelSelection,
      server.sessionId(server.environment().Local.SelectedThreadId!),
      replay as IWireModelSelection,
    );
    await server.go(-1);
    expect(server.environment().Local.SelectedThreadId).toBe(draftId);
    expect(server.session(draftId).SeededModel).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    await server.go(1);
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    expect(server.environment().Local.SelectedThreadId).toBe(draftId);
    expect(server.session(draftId).SeededModel).toEqual(replay);
    await server.runtime.dispatch(
      setModelSelection,
      server.sessionId(draftId),
      replay as IWireModelSelection,
    );
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    expect(server.session(draftId).ModelSelection).toEqual(replay);
    await server.runtime.dispatch(setDraft, server.sessionId(draftId), "kept");
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.go(-1);
    expect(server.environment().Local.SelectedThreadId).toBe(draftId);
    expect(server.session(draftId).ModelSelection).toEqual(replay);
    expect(server.session(draftId).SeededModel).toEqual(replay);
  });

  it("reopening an empty new thread from elsewhere drops its picks for the project's", async () => {
    const server = await connect();
    await server.sendConfig(configSnapshot([codex(), replayProvider()]));
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    await server.runtime.dispatch(
      setModelSelection,
      server.sessionId(draftId),
      replay as IWireModelSelection,
    );
    await server.runtime.dispatch(setRuntimeMode, server.sessionId(draftId), "approval-required");
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    expect(server.environment().Local.SelectedThreadId).toBe(draftId);
    expect(server.session(draftId).ModelSelection).toBeNull();
    expect(server.session(draftId).RuntimeMode).toBeNull();
    expect(server.session(draftId).SeededModel).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    expect(server.stored.Drafts.get(draftId)).toMatchObject({
      ModelSelection: null,
      SeededModel: { instanceId: "codex", model: "gpt-5.4" },
      RuntimeMode: null,
    });
  });

  describe("a new thread started from another thread's model", () => {
    const inherited = { instanceId: "codex", model: "gpt-5.4" };
    // Replay leads, so a seed worked out again without the source thread is the wrong one.
    const config = configSnapshot([replayProvider(), codex()]);

    async function started() {
      const server = await connect({ commands: { startTurn: () => {} } });
      await server.sendConfig(config);
      await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
      await server.sendThread(snapshotOf(emptyProjection(), 1));
      await server.runtime.dispatch(newThread, server.envId(), "project-1");
      const draftId = server.environment().Local.SelectedThreadId!;
      const reload = async (newThreadIn: string | null = "project-1") => {
        const reloaded = await connect({
          commands: { address: () => ({ Thread: null, NewThreadIn: newThreadIn, View: null }) },
          stored: server.stored,
        });
        await reloaded.sendConfig(config);
        return reloaded;
      };
      return { server, draftId, reload };
    }
    const modelOf = (server: ITestServer, threadId: string) =>
      server.runtime.select(effectiveModel, server.session(threadId));

    it("keeps that model across a reload with nothing typed", async () => {
      const { draftId, reload } = await started();
      const reloaded = await reload();
      expect(reloaded.environment().Local.SelectedThreadId).toBe(draftId);
      expect(modelOf(reloaded, draftId)).toEqual(inherited);
    });

    it("keeps a picked model over it across a reload", async () => {
      const { server, draftId, reload } = await started();
      await server.runtime.dispatch(
        setModelSelection,
        server.sessionId(draftId),
        replay as IWireModelSelection,
      );
      expect(modelOf(await reload(), draftId)).toEqual(replay);
    });

    it("works the model out again when New thread reopens the empty draft after a reload", async () => {
      const { draftId, reload } = await started();
      const reloaded = await reload(null);
      await reloaded.runtime.dispatch(newThread, reloaded.envId(), "project-1");
      expect(reloaded.environment().Local.SelectedThreadId).toBe(draftId);
      expect(modelOf(reloaded, draftId)).toEqual(replay);
      expect(reloaded.stored.Drafts.get(draftId)?.SeededModel).not.toEqual(inherited);
    });

    it("forgets it once the thread is sent", async () => {
      const { server, draftId } = await started();
      expect(server.stored.Drafts.get(draftId)?.SeededModel).toEqual(inherited);
      await server.runtime.dispatch(setDraft, server.sessionId(draftId), "go");
      await server.runtime.dispatch(send, server.sessionId(draftId));
      expect(server.session(draftId).NewThreadProjectId).toBeNull();
      expect(server.stored.Drafts.has(draftId)).toBe(false);
    });
  });

  it("a new thread starts on the last picked model while its provider still offers it", async () => {
    const server = await connect();
    await server.sendConfig(codexWithEffort);
    server.models.Last = medium;
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    expect(server.session(draftId).SeededModel).toEqual(medium);

    const fresh = await connect();
    await fresh.sendConfig(codexWithEffort);
    fresh.models.Last = { instanceId: "gone", model: "x" } as IWireModelSelection;
    await fresh.runtime.dispatch(newThread, fresh.envId(), "project-2");
    const otherId = fresh.environment().Local.SelectedThreadId!;
    expect(fresh.session(otherId).SeededModel).toBeNull();
  });

  it("sends a thread command and leaves the row to the stream, toasting a failure", async () => {
    const commands: { ThreadId: string; Command: object }[] = [];
    let refusal: string | null = null;
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: object }) => {
          if (refusal !== null) throw serverFailure(refusal);
          commands.push(effect);
        },
      },
    });
    const send = (command: IThreadCommand) =>
      server.runtime.dispatch(threadCommand, server.envId(), "t-1", command);
    expect(await send({ Kind: "settle" })).toBe(true);
    expect(commands).toMatchObject([{ ThreadId: "t-1", Command: { Kind: "settle" } }]);
    refusal = "server said no";
    expect(await send({ Kind: "pin" })).toBe(false);
    refusal = "still no";
    expect(await send({ Kind: "unpin" })).toBe(false);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to pin thread", Description: "server said no" },
      { Kind: "error", Title: "Failed to unpin thread", Description: "still no" },
    ]);
    expect(server.takeFailures()).toEqual([]);
  });

  it("marks the shown thread visited once per completion, and sends an open on each select", async () => {
    type IVisit = { Thread: string; Opened?: true; SearchQuery?: string };
    const visits: IVisit[] = [];
    let refuse = false;
    let hold = false;
    let release: (() => void) | undefined;
    const server = await connect({
      address: THREAD_ID,
      commands: {
        threadCommand: (effect: {
          ThreadId: string;
          Command: { Kind: string; Opened?: true; SearchQuery?: string };
        }) => {
          const { Kind, Opened, SearchQuery } = effect.Command;
          if (Kind !== "visit") return;
          visits.push({
            Thread: effect.ThreadId,
            ...(Opened ? { Opened } : {}),
            ...(SearchQuery ? { SearchQuery } : {}),
          });
          if (refuse) throw serverFailure("visit refused");
          if (hold) return new Promise<void>((resolve) => (release = resolve));
        },
      },
    });
    const take = () => visits.splice(0);
    const shown: IVisit = { Thread: THREAD_ID };
    let sequence = 1;
    const row = (id: string, completedAt: string, visitedAt: string | null) =>
      ({
        id,
        projectId: "project-1",
        title: id,
        updatedAt: completedAt,
        latestRunCompletedAt: completedAt,
        lastVisitedAt: visitedAt,
        pendingRuntimeRequest: null,
        lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
      }) as never;
    const deliver = (id: string, completedAt: string, visitedAt: string | null) =>
      server.sendShell({
        kind: "thread.updated",
        sequence: (sequence += 1),
        location: "active",
        thread: row(id, completedAt, visitedAt),
      } as unknown as IWireShellItem);
    const view = (next: IAddressView | null) =>
      server.runtime.dispatch(openView, server.envId(), next).then(settled);
    const select = (threadId: string, searchQuery?: string) =>
      server.runtime.dispatch(selectThread, server.envId(), threadId, searchQuery).then(settled);
    const resync = () => server.sendShell({ kind: "synchronized" } as IWireShellItem).then(settled);
    const reconnect = () => server.dropShell().then(resync);
    const T1 = "2026-01-01T01:00:00.000Z";
    const T2 = "2026-01-01T02:00:00.000Z";
    const T3 = "2026-01-01T03:00:00.000Z";
    const T4 = "2026-01-01T04:00:00.000Z";

    // A restored address isn't an open, and the first sync has nothing to retry.
    await reconnect();
    expect(take()).toEqual([]);

    // Settings covers the thread, so its completion waits until the page closes.
    await view({ Kind: "settings", Page: "general" });
    await deliver(THREAD_ID, T1, null);
    await settled();
    expect(take()).toEqual([]);
    await view(null);
    expect(take()).toEqual([shown]);
    await deliver(THREAD_ID, T1, null);
    await deliver("other", T1, null);
    await settled();
    expect(take()).toEqual([]);

    // A completion landing on the shown thread visits it; a refusal stays quiet and isn't repeated.
    refuse = true;
    await deliver(THREAD_ID, T2, T1);
    await settled();
    expect(take()).toEqual([shown]);
    expect(server.takeToasts()).toEqual([]);
    await deliver(THREAD_ID, T2, null);
    await settled();
    expect(take()).toEqual([]);

    // A refusal isn't retried after a reconnect.
    refuse = false;
    await reconnect();
    expect(take()).toEqual([]);

    // A visit lost while the stream is down is retried once it resyncs, and only that once.
    await server.dropShell();
    refuse = true;
    await deliver(THREAD_ID, T3, T2);
    await settled();
    expect(take()).toEqual([shown]);
    refuse = false;
    await resync();
    expect(take()).toEqual([shown]);
    await deliver(THREAD_ID, T3, T3);
    await reconnect();
    expect(take()).toEqual([]);

    // Marked unread while shown, it stays unread, across a reconnect too.
    await deliver(THREAD_ID, T3, T2);
    await settled();
    await reconnect();
    expect(take()).toEqual([]);

    // Selecting is an open, even for a thread that's already read, and the palette sends its query.
    await deliver("other", T1, T1);
    await select("other");
    expect(take()).toEqual([{ Thread: "other", Opened: true }]);
    await select(THREAD_ID, "fix the build");
    expect(take()).toEqual([{ ...shown, Opened: true, SearchQuery: "fix the build" }]);
    await select(THREAD_ID);
    expect(take()).toEqual([]);

    // Opening and closing a page over a read thread sends nothing; selecting from it is an open.
    await deliver(THREAD_ID, T3, T3);
    await view({ Kind: "usage" });
    await view(null);
    expect(take()).toEqual([]);
    await view({ Kind: "settings", Page: "general" });
    await select(THREAD_ID);
    expect(take()).toEqual([{ ...shown, Opened: true }]);

    // A visit still in flight doesn't hold back the next thread's.
    hold = true;
    await deliver(THREAD_ID, T4, T3);
    await settled();
    expect(take()).toEqual([shown]);
    hold = false;
    await select("other");
    expect(take()).toEqual([{ Thread: "other", Opened: true }]);
    release?.();
    await settled();
  });

  it("leaves a run that ends while the tab is hidden or unfocused unread until the user looks", async () => {
    const visits: string[] = [];
    const server = await connect({
      address: THREAD_ID,
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
          if (effect.Command.Kind === "visit") visits.push(effect.ThreadId);
        },
      },
    });
    const device = (Visible: boolean, Focused: boolean) =>
      fireResource(server.runtime, server.envId(), "Device/Activity", {
        Visible,
        Focused,
        RecentlyInteracted: false,
      }).then(settled);
    let sequence = 1;
    const complete = (completedAt: string) =>
      server
        .sendShell({
          kind: "thread.updated",
          sequence: (sequence += 1),
          location: "active",
          thread: {
            id: THREAD_ID,
            projectId: "project-1",
            title: "t",
            updatedAt: completedAt,
            latestRunCompletedAt: completedAt,
            lastVisitedAt: null,
            lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
          },
        } as unknown as IWireShellItem)
        .then(settled);

    await device(true, false);
    await complete("2026-01-01T01:00:00.000Z");
    expect(visits.splice(0)).toEqual([]);
    await device(false, false);
    await complete("2026-01-01T02:00:00.000Z");
    expect(visits.splice(0)).toEqual([]);
    await device(true, true);
    expect(visits.splice(0)).toEqual([THREAD_ID]);
    await device(true, true);
    expect(visits.splice(0)).toEqual([]);
  });

  it("adding a folder creates its project and opens a new thread there, or returns the refusal", async () => {
    const sent: { ProjectId: string; Command: object }[] = [];
    let refuse = false;
    const server = await connect({
      commands: {
        projectCommand: (effect: { ProjectId: string; Command: object }) => {
          if (refuse) throw serverFailure("no such folder");
          sent.push(effect);
        },
      },
    });
    const added = await server.runtime.dispatch(addFolder, server.envId(), "E:\\Tam\\Code");
    expect(added).toBeNull();
    expect(sent).toMatchObject([
      { Command: { Kind: "create", Title: "Code", WorkspaceRoot: "E:\\Tam\\Code" } },
    ]);
    expect(draftProjectOf(server)).toBe(sent[0]!.ProjectId);
    const selected = server.environment().Local.SelectedThreadId;
    refuse = true;
    expect(await server.runtime.dispatch(addFolder, server.envId(), "E:\\Elsewhere")).toBe(
      "no such folder",
    );
    expect(server.takeToasts()).toEqual([]);
    expect(server.environment().Local.SelectedThreadId).toBe(selected);
  });

  it("adding a folder leaves the user where they moved while it was being added", async () => {
    let moved: Promise<unknown> | undefined;
    const server = await connect({
      commands: {
        projectCommand: () => {
          moved = server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
        },
      },
    });
    expect(await server.runtime.dispatch(addFolder, server.envId(), "E:\\Tam\\Code")).toBeNull();
    await moved;
    expect(server.environment().Local.SelectedThreadId).toBe(THREAD_ID);
  });

  it("adding a folder already a project opens its latest unsettled thread, unarchiving it first", async () => {
    const sent: { ProjectId: string; Command: object }[] = [];
    const server = await connect({
      commands: {
        projectCommand: (effect: { ProjectId: string; Command: object }) => void sent.push(effect),
      },
    });
    const thread = (id: string, projectId: string, updatedAt: string, settled = false) => ({
      id,
      projectId,
      title: id,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt,
      archivedAt: null,
      settledOverride: settled ? "settled" : null,
      lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [
          { id: "p-live", title: "Live", workspaceRoot: "/code/live" },
          {
            id: "p-old",
            title: "Old",
            workspaceRoot: "/code/old",
            archivedAt: "2026-01-01T00:00:00.000Z",
          },
          { id: "p-busy", title: "Busy", workspaceRoot: "/code/busy" },
          { id: "p-done", title: "Done", workspaceRoot: "/code/done" },
        ],
        threads: [
          thread("t-older", "p-busy", "2026-02-01T00:00:00.000Z"),
          thread("t-busy", "p-busy", "2026-03-01T00:00:00.000Z"),
          thread("t-done", "p-done", "2026-03-01T00:00:00.000Z", true),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(addFolder, server.envId(), "/code/live/");
    expect(sent).toEqual([]);
    expect(draftProjectOf(server)).toBe("p-live");
    await server.runtime.dispatch(addFolder, server.envId(), "/code/old");
    expect(sent).toMatchObject([{ ProjectId: "p-old", Command: { Kind: "unarchive" } }]);
    expect(draftProjectOf(server)).toBe("p-old");
    await server.runtime.dispatch(addFolder, server.envId(), "/code/busy");
    expect(server.environment().Local.SelectedThreadId).toBe("t-busy");
    await server.runtime.dispatch(addFolder, server.envId(), "/code/done");
    expect(draftProjectOf(server)).toBe("p-done");
  });

  it("adding an archived folder whose project is removed during the unarchive opens nothing", async () => {
    const server = await connect({
      commands: {
        projectCommand: () =>
          server.sendShell({
            kind: "project.removed",
            sequence: 2,
            projectId: "p-old",
          } as unknown as IWireShellItem),
      },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [
          {
            id: "p-old",
            title: "Old",
            workspaceRoot: "/code/old",
            archivedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        threads: [],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    expect(await server.runtime.dispatch(addFolder, server.envId(), "/code/old")).toBe(
      "This project was removed while it was being added.",
    );
    expect(server.environment().Local.SelectedThreadId).toBeNull();
  });

  it("cloning opens the project as soon as the server takes the clone", async () => {
    const clones: IStartClone[] = [];
    let refuse = false;
    const server = await connect({
      commands: {
        startClone: (effect: IStartClone) => {
          if (refuse) return "destination exists";
          clones.push(effect);
          return null;
        },
      },
    });
    const url = "https://github.com/pingdotgg/t3code.git";
    expect(await server.runtime.dispatch(cloneProject, server.envId(), url, "/code/t3code")).toBe(
      null,
    );
    expect(clones).toMatchObject([
      { RemoteUrl: url, DestinationPath: "/code/t3code", Title: "t3code" },
    ]);
    expect(draftProjectOf(server)).toBe(clones[0]!.ProjectId);
    refuse = true;
    expect(await server.runtime.dispatch(cloneProject, server.envId(), url, "/code/t3code")).toBe(
      "destination exists",
    );
    expect(draftProjectOf(server)).toBe(clones[0]!.ProjectId);
  });

  it("a clone or a new project finishing after the person moved leaves them where they are", async () => {
    let finish!: () => void;
    const slow = <T>(value: T) => new Promise<T>((resolve) => (finish = () => resolve(value)));
    const server = await connect({
      commands: {
        startClone: () => slow(null),
        newProject: () => slow({ ProjectId: "p-made", WorkspaceRoot: "/made", CommitError: null }),
      },
    });
    const envId = server.envId();
    const starts = [
      () =>
        server.runtime.dispatch(
          cloneProject,
          envId,
          "https://github.com/pingdotgg/t3code.git",
          "/code/t3code",
        ),
      () => server.runtime.dispatch(newProject, envId, "Made"),
    ];
    for (const start of starts) {
      await server.runtime.dispatch(selectThread, envId, "a");
      const running = start();
      await settled();
      await server.runtime.dispatch(openView, envId, { Kind: "usage" });
      finish();
      await running;
      expect(server.environment().Local).toMatchObject({
        SelectedThreadId: "a",
        View: { Kind: "usage" },
      });
    }
  });

  it("cancelling a second clone is sent while the first's cancel is out", async () => {
    const controls: string[] = [];
    const releases: Array<() => void> = [];
    const server = await connect({
      commands: {
        cloneControl: (effect: { Kind: string; ProjectId: string }) => {
          controls.push(`${effect.Kind} ${effect.ProjectId}`);
          return new Promise<void>((resolve) => releases.push(resolve));
        },
      },
    });
    const cancelling = ["p-1", "p-2"].map((projectId) =>
      server.runtime.dispatch(cloneControl, server.envId(), projectId, "cancel"),
    );
    await settled();
    expect(controls).toEqual(["cancel p-1", "cancel p-2"]);
    for (const release of releases) release();
    await Promise.all(cancelling);
  });

  it("an editor picked while a file opens stays the one to open with", async () => {
    let finish!: (editor: string) => void;
    const server = await connect({
      commands: {
        openInEditor: () => new Promise<string>((resolve) => (finish = resolve)),
      },
    });
    const opening = server.runtime.dispatch(openInEditor, server.envId(), "/repo/a.ts", null);
    await settled();
    await server.runtime.dispatch(preferEditor, server.envId(), "zed");
    finish("vscode");
    await opening;
    expect(server.environment().Local.Editor).toBe("zed");
    expect(server.device.Editor).toBe("zed");
  });

  it("a new project opens a thread in the project the server made", async () => {
    const server = await connect({
      commands: {
        newProject: (effect: { Name: string }) => ({
          ProjectId: "p-new",
          WorkspaceRoot: `/projects/${effect.Name}`,
          CommitError: "no git identity",
        }),
      },
    });
    expect(await server.runtime.dispatch(newProject, server.envId(), "demo")).toMatchObject({
      WorkspaceRoot: "/projects/demo",
      CommitError: "no git identity",
    });
    expect(draftProjectOf(server)).toBe("p-new");
  });

  it("removing a project forgets its new-thread draft, and keeps it with a toast on failure", async () => {
    let refuse = true;
    const server = await connect({
      commands: {
        projectCommand: () => {
          if (refuse) throw serverFailure("busy");
        },
      },
    });
    await server.runtime.dispatch(newThread, server.envId(), "p-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    await server.runtime.dispatch(projectCommand, server.envId(), "p-1", { Kind: "delete" });
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to remove project", Description: "busy" },
    ]);
    expect(server.environment().Local.ThreadSessions[draftId]).toBeDefined();
    refuse = false;
    await server.runtime.dispatch(projectCommand, server.envId(), "p-1", { Kind: "delete" });
    expect(server.environment().Local.ThreadSessions[draftId]).toBeUndefined();
    expect(server.environment().Local.SelectedThreadId).toBeNull();
  });

  it("removing a project forces the delete and forgets its threads, or keeps them on failure", async () => {
    let failWith: string | null = "Project is in use";
    const sent: Array<{ ProjectId: string; Command: object }> = [];
    const server = await connect({
      address: THREAD_ID,
      commands: {
        projectCommand: (effect: { ProjectId: string; Command: object }) => {
          sent.push(effect);
          if (failWith !== null) throw serverFailure(failWith);
        },
      },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          { ...thread(), projectId: "project-1", title: "T" },
          { ...thread("other"), projectId: "project-2", title: "O" },
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(setDraft, server.sessionId(), "kept");

    const failure = await server.runtime.dispatch(removeProject, server.envId(), "project-1");
    expect(failure).toBe("Project is in use");
    expect(server.environment().Local.ThreadSessions[THREAD_ID]?.Draft).toBe("kept");
    expect(server.environment().Local.SelectedThreadId).toBe(THREAD_ID);

    failWith = null;
    const confirmed = { ExpectedThreadIds: [THREAD_ID], SnapshotSequence: 1 };
    expect(
      await server.runtime.dispatch(removeProject, server.envId(), "project-1", confirmed),
    ).toBeNull();
    expect(sent.map((effect) => effect.Command)).toEqual([
      { Kind: "delete", Force: true },
      { Kind: "delete", Force: true, ...confirmed },
    ]);
    expect(server.environment().Local.ThreadSessions[THREAD_ID]).toBeUndefined();
    expect(server.environment().Local.SelectedThreadId).toBeNull();
    expect(server.environment().Replica.Shell.Threads[THREAD_ID]).toBeDefined();
  });

  it("removing a project forgets threads the stream already removed during the request", async () => {
    let removeRows = () => Promise.resolve();
    const server = await connect({
      address: THREAD_ID,
      commands: {
        projectCommand: () => removeRows(),
      },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
        threads: [{ ...thread(), projectId: "project-1", title: "T" }],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(setDraft, server.sessionId(), "kept");
    removeRows = async () => {
      await server.sendShell({
        kind: "thread.removed",
        sequence: 2,
        threadId: THREAD_ID,
      } as unknown as IWireShellItem);
    };
    expect(await server.runtime.dispatch(removeProject, server.envId(), "project-1")).toBeNull();
    expect(server.environment().Replica.Shell.Threads[THREAD_ID]).toBeUndefined();
    expect(server.environment().Local.ThreadSessions[THREAD_ID]).toBeUndefined();
    expect(server.stored.Drafts.has(THREAD_ID)).toBe(false);
  });

  it("deleting forgets the session and selection on the reply, and closes the thread's stream", async () => {
    const server = await connect({
      address: THREAD_ID,
      commands: { threadCommand: () => undefined },
    });
    await server.runtime.dispatch(setDraft, server.sessionId(), "gone");
    await server.runtime.dispatch(threadCommand, server.envId(), THREAD_ID, { Kind: "delete" });
    expect(server.environment().Local.ThreadSessions[THREAD_ID]).toBeUndefined();
    expect(server.environment().Local.SelectedThreadId).toBeNull();
    expect(server.address.thread).toBeNull();
    expect(server.runtime.resources().some((row) => row.key === "Thread/Stream")).toBe(false);
    await fireTimer(server.runtime, server.openId(), expireThread);
    expect(server.environment().Replica.OpenThreads[THREAD_ID]).toBeUndefined();
  });
});

describe("work started by events", () => {
  it("lists the editors from the server config and keeps the one last opened with", async () => {
    const server = await connect();
    const listed = () => server.runtime.select(editors, server.environment());
    expect(listed()).toEqual({ Available: [], Preferred: null });
    await server.sendConfig({
      ...configSnapshot([replayProvider()]),
      config: {
        ...configSnapshot([replayProvider()]).config,
        availableEditors: ["zed", "vscode"],
      },
    });
    expect(listed()).toEqual({ Available: ["vscode", "zed"], Preferred: "vscode" });
    await server.runtime.dispatch(preferEditor, server.envId(), "zed");
    expect(listed().Preferred).toBe("zed");
    expect(server.device.Editor).toBe("zed");
  });

  it("takes editors and check times the server sends after its snapshot", async () => {
    const server = await connect();
    const windows = [{ usedPercent: 5 }];
    const limits = (checkedAt: string) => ({ usageLimits: { checkedAt, windows } });
    await server.sendConfig(configSnapshot([replayProvider(limits("2026-11-17T00:00:00.000Z"))]));
    await server.sendConfig({
      version: 1,
      type: "usageLimitSourcesUpdated",
      payload: {
        sources: [
          { id: "hub", checkedAt: "2026-11-17T00:00:00.000Z", accounts: [] },
          { id: "other", checkedAt: "2026-11-17T00:00:00.000Z", accounts: [] },
        ],
      },
    });
    await server.sendConfig({
      version: 1,
      type: "discoveryUpdated",
      payload: { availableEditors: ["vscode"] },
    });
    await server.sendConfig({
      version: 1,
      type: "checkStampsUpdated",
      payload: {
        providers: [
          {
            instanceId: replayProvider().instanceId,
            usageLimitsCheckedAt: "2026-11-18T00:00:00.000Z",
          },
        ],
        usageLimitSources: [{ id: "hub", checkedAt: "2026-11-18T00:00:00.000Z" }],
      },
    });
    expect(server.runtime.select(editors, server.environment()).Available).toEqual(["vscode"]);
    const config = server.environment().Replica.Config;
    expect(config?.providers[0]).toMatchObject(limits("2026-11-18T00:00:00.000Z"));
    expect(config?.usageLimitSources?.map((source) => source.checkedAt)).toEqual([
      "2026-11-18T00:00:00.000Z",
      "2026-11-17T00:00:00.000Z",
    ]);
  });

  it("takes Add project's folders and platform from the config it holds, and follows its settings", async () => {
    const server = await connect();
    const settings = () => server.runtime.select(addProjectSettings, server.environment());
    const base = configSnapshot([replayProvider()]);
    await server.sendConfig({
      ...base,
      config: {
        ...base.config,
        settings: {
          ...base.config.settings,
          addProjectBaseDirectory: "~/code",
          ghqCloneLayout: true,
        },
        newProjectsRoot: "~/new",
        environment: { platform: { os: "windows" } },
      },
    });
    expect(settings()).toEqual({
      BaseDirectory: "~/code",
      GhqCloneLayout: true,
      NewProjectsRoot: "~/new",
      Os: "windows",
    });
    await server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: { settings: { addProjectBaseDirectory: "~/src", ghqCloneLayout: false } },
    });
    expect(settings()).toMatchObject({ BaseDirectory: "~/src", GhqCloneLayout: false });
  });

  it("reads the keybindings from the config stream, with no stream of their own, and reports each snapshot's and reload's issues", async () => {
    const server = await connect();
    const bound = () => server.runtime.select(keybindings, server.environment());
    const binding = (key: string) => ({ command: "sidebar.toggle", shortcut: { key } });
    const issue = { kind: "keybindings.malformed-config", message: "Unexpected token" };
    const snapshot = configSnapshot([replayProvider()]);
    await server.sendConfig({
      ...snapshot,
      config: {
        ...snapshot.config,
        keybindings: [binding("b")],
        issues: [issue],
        keybindingsConfigPath: "/home/keybindings.json",
        availableEditors: ["vscode"],
      },
    });
    expect(bound()).toEqual([binding("b")]);
    expect(server.device.KeybindingReports.splice(0).at(-1)).toEqual([
      [issue],
      "snapshot",
      "/home/keybindings.json",
      true,
    ]);
    await server.sendConfig({
      version: 1,
      type: "keybindingsUpdated",
      payload: { keybindings: [binding("k")], issues: [issue] },
    });
    expect(bound()).toEqual([binding("k")]);
    expect(server.device.KeybindingReports).toEqual([
      [[issue], "update", "/home/keybindings.json", true],
    ]);
    const streams = server.runtime
      .resources()
      .filter((row) => row.key.startsWith("Server/"))
      .map((row) => row.key);
    expect(streams).toEqual(["Server/Config"]);
  });
});
