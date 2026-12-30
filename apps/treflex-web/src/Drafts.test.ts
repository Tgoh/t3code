import { action, type ActionGenerator, fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { discardDraft, draftCards, draftPreview } from "./Drafts";
import { archiveThread, newThread, projectCommand, selectThread } from "./Environment";
import type { IStoredAttachment, IStoredDraft } from "./Infrastructure/draftMemory";
import { addPendingKeys, pendingKeys } from "./Infrastructure/pendingKeys";
import type { IWireShellItem } from "./Infrastructure/wire";
import { toggleProjectScope } from "./Preferences";
import { connect, type IStoredDrafts } from "./testing/server";
import {
  forgetPicks,
  type IThreadSession,
  removeAttachment,
  send,
  setDraft,
} from "./ThreadSession";
import { Expire, undoLatest } from "./ThreadUndo";

const forgetPicksOf = action(function* forgetPicksOf(draft: IThreadSession): ActionGenerator {
  yield* forgetPicks(draft);
});

const kept = (projectId: string, text: string, createdAt?: string): IStoredDraft => ({
  Text: text,
  NewThreadProjectId: projectId,
  ...(createdAt === undefined ? {} : { CreatedAt: createdAt }),
  ModelSelection: null,
  RuntimeMode: null,
});

const row = (id: string) => ({
  id,
  projectId: "a",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  title: id,
  status: "completed",
  latestRunId: "run-1",
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
});

async function open(drafts: Record<string, IStoredDraft> = {}, threads: string[] = ["t1"]) {
  const stored: IStoredDrafts = { Drafts: new Map(Object.entries(drafts)), Files: new Map() };
  const server = await connect({
    address: null,
    stored,
    commands: { projectCommand: () => {}, threadCommand: () => {}, startTurn: () => {} },
    resources: { methods: { "Composer/Files": { remove: () => undefined } } },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [
        { id: "a", title: "Alpha", workspaceRoot: "/a" },
        { id: "b", title: "Beta", workspaceRoot: "/b" },
      ],
      threads: threads.map(row),
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.sendShell({ kind: "synchronized" } as IWireShellItem);
  await settled();
  const envId = server.envId();
  const local = () => server.environment().Local;
  return {
    server,
    stored,
    envId,
    local,
    cards: () => server.runtime.select(draftCards, server.environment()),
    ids: () =>
      server.runtime.select(draftCards, server.environment()).map((draft) => draft.ThreadId),
    select: (id: string) => server.runtime.dispatch(selectThread, envId, id),
    type: (id: string, text: string) =>
      server.runtime.dispatch(setDraft, server.sessionId(id), text),
    discard: (id: string) => server.runtime.dispatch(discardDraft, envId, id),
    undo: () => server.runtime.dispatch(undoLatest, envId),
  };
}

describe("draft cards", () => {
  it("lists the drafts this browser kept, newest first, and opens one", async () => {
    const app = await open({
      old: kept("a", "An older idea"),
      first: kept("a", "First", "2026-01-01T00:00:00.000Z"),
      second: kept("b", "Second", "2026-01-02T00:00:00.000Z"),
      blank: kept("a", " \n"),
      gone: kept("removed", "Its project is gone"),
      reply: { ...kept("a", "A reply"), NewThreadProjectId: null },
    });
    expect(app.ids()).toEqual(["second", "first", "old"]);
    await app.select("first");
    expect(app.server.session("first")).toMatchObject({ Draft: "First", NewThreadProjectId: "a" });
    expect(app.server.address.newThreadIn).toBe("a");
    expect(app.ids()).toEqual(["second", "first", "old"]);
  });

  it("follows the project filter, and leaves out a draft whose thread has started", async () => {
    const app = await open({
      t1: kept("a", "Sent"),
      b1: kept("b", "Beta"),
      a1: kept("a", "Alpha"),
    });
    expect(app.ids()).toEqual(["a1", "b1"]);
    await app.server.runtime.dispatch(toggleProjectScope, app.envId, "b");
    expect(app.ids()).toEqual(["b1"]);
  });

  it("keeps the open draft's card as it was until the person leaves it", async () => {
    const app = await open();
    await app.server.runtime.dispatch(newThread, app.envId, "a");
    const id = app.local().SelectedThreadId!;
    await app.type(id, "A new idea");
    expect(app.ids()).toEqual([]);
    await app.select("t1");
    expect(app.cards()).toMatchObject([{ ThreadId: id, Text: "A new idea" }]);
    await app.select(id);
    await app.type(id, "");
    expect(app.cards()).toMatchObject([{ Text: "A new idea" }]);
    await app.select("t1");
    expect(app.ids()).toEqual([]);
  });

  it("previews the first line as plain text, or counts the files", () => {
    const draft = { ThreadId: "d", ProjectId: "a", CreatedAt: null, Text: "", Files: 2 };
    expect(draftPreview(draft)).toBe("2 attachments");
    expect(draftPreview({ ...draft, Files: 1 })).toBe("1 attachment");
    expect(draftPreview({ ...draft, Text: "\n Fix the build\nand the tests" })).toBe(
      "Fix the build",
    );
  });
});

describe("New thread", () => {
  const file: IStoredAttachment = {
    Id: "f1",
    Kind: "file",
    Name: "notes.txt",
    MimeType: "text/plain",
    SizeBytes: 3,
    PastedText: false,
    AttachmentId: "up-1",
  };
  const start = async (app: Awaited<ReturnType<typeof open>>, projectId = "a") => {
    await app.server.runtime.dispatch(newThread, app.envId, projectId);
    return app.local().SelectedThreadId!;
  };

  it("reuses an empty draft, and starts another beside one with text", async () => {
    const app = await open();
    const first = await start(app);
    expect(await start(app)).toBe(first);
    await app.type(first, " \n");
    await app.select("t1");
    expect(await start(app)).toBe(first);
    expect(await start(app, "b")).not.toBe(first);

    await app.type(first, "An idea");
    const second = await start(app);
    expect(second).not.toBe(first);
    expect(app.ids()).toEqual([first]);
    expect(app.server.session(second).Draft).toBe("");
    await app.type(second, "Another");
    const third = await start(app);
    expect([first, second]).not.toContain(third);
    expect(app.ids().toSorted()).toEqual([first, second].toSorted());
  });

  it("starts beside a draft kept from before each had its own address, and lists it", async () => {
    const app = await open({ old: kept("a", "From before") });
    const fresh = await start(app);
    expect(fresh).not.toBe("old");
    expect(app.ids()).toEqual(["old"]);
    await app.select("old");
    expect(app.server.session("old").Draft).toBe("From before");
  });

  it("starts beside a draft with only files, whose files come back with it after a reload", async () => {
    const app = await open({ d1: kept("a", "") });
    app.stored.Files.set("d1", [file]);
    const again = await connect({ address: null, stored: app.stored });
    await again.sendShell({ kind: "synchronized" } as IWireShellItem);
    await again.runtime.dispatch(newThread, again.envId(), "a");
    expect(again.environment().Local.SelectedThreadId).not.toBe("d1");
    await again.runtime.dispatch(selectThread, again.envId(), "d1");
    expect(again.session("d1").Attachments).toMatchObject([{ Id: "f1", Name: "notes.txt" }]);
  });

  it("keeps the project of a draft with only files until its last file goes", async () => {
    const app = await open({ d1: { ...kept("a", "x"), RuntimeMode: "approval-required" } });
    app.stored.Files.set("d1", [file]);
    await app.select("d1");
    await app.type("d1", "");
    const session = app.server.sessionId("d1");
    await app.server.runtime.dispatch(forgetPicksOf, session);
    expect(app.stored.Drafts.get("d1")).toMatchObject({ NewThreadProjectId: "a" });
    await app.server.runtime.dispatch(removeAttachment, session, "f1");
    await settled();
    expect(app.stored.Drafts.has("d1")).toBe(false);
    expect(app.stored.Files.has("d1")).toBe(false);
  });

  it("sends one draft and leaves the project's others alone", async () => {
    const app = await open({ d1: kept("a", "Send me"), d2: kept("a", "Keep me") });
    await app.select("d2");
    await app.select("d1");
    await app.server.runtime.dispatch(send, app.server.sessionId("d1"));
    expect(app.server.session("d1")).toMatchObject({ Draft: "", NewThreadProjectId: null });
    expect(app.server.session("d2")).toMatchObject({ Draft: "Keep me", NewThreadProjectId: "a" });
    expect([...app.stored.Drafts.keys()]).toEqual(["d2"]);
    expect(app.ids()).toEqual(["d2"]);
  });

  it("gives each draft its own address, which moves on to the thread once it's sent", async () => {
    const app = await open({ d1: kept("a", "One"), d2: kept("a", "Two") });
    await app.select("d1");
    await app.select("d2");
    await app.server.go(-1);
    expect(app.local().SelectedThreadId).toBe("d1");
    await app.server.go(1);
    expect(app.local().SelectedThreadId).toBe("d2");

    const { entries, index } = app.server.address.history;
    const again = await connect({
      stored: app.stored,
      commands: { address: () => ({ ...entries[index]! }) },
    });
    expect(again.environment().Local.SelectedThreadId).toBe("d2");

    await app.server.go(-1);
    await app.server.runtime.dispatch(newThread, app.envId, "b");
    await app.server.runtime.dispatch(send, app.server.sessionId("d1"));
    await app.server.go(-1);
    expect(app.local().SelectedThreadId).toBe("d1");
    expect(app.server.address.thread).toBe("d1");
    await app.server.go(1);
    expect(app.server.address.newThreadIn).toBe("b");
  });
});

describe("discarding a draft", () => {
  it("closes it if open, starts afresh in its project, and an undo brings it back", async () => {
    const app = await open({ d1: kept("a", "Idea") });
    await app.select("d1");
    await app.discard("d1");
    const fresh = app.local().SelectedThreadId!;
    expect(fresh).not.toBe("d1");
    expect(app.server.session(fresh)).toMatchObject({ Draft: "", NewThreadProjectId: "a" });
    expect(app.ids()).toEqual([]);
    expect(app.stored.Drafts.has("d1")).toBe(false);

    await app.undo();
    expect(app.local().ThreadUndo).toMatchObject({
      Entries: [],
      Undone: { Action: "discard", Count: 1 },
    });
    expect(app.ids()).toEqual(["d1"]);
    expect(app.stored.Drafts.get("d1")).toMatchObject({ Text: "Idea", NewThreadProjectId: "a" });
  });

  it("forgets it and its pasted keys once the undo lapses", async () => {
    const app = await open({ d1: kept("a", "Idea") });
    addPendingKeys("d1", [{ name: "KEY", value: "made-up", text: "KEY=made-up" }]);
    await app.discard("d1");
    expect(pendingKeys("d1")).toHaveLength(1);
    await fireTimer(app.server.runtime, app.envId, Expire);
    expect(app.local().ThreadSessions.d1).toBeUndefined();
    expect(pendingKeys("d1")).toEqual([]);
    await app.undo();
    expect(app.ids()).toEqual([]);
  });

  it("undoes the latest kind first, leaving the earlier one on offer", async () => {
    const app = await open({ d1: kept("a", "Idea") }, ["t1", "t2"]);
    await app.server.runtime.dispatch(archiveThread, app.envId, "t2");
    await app.discard("d1");
    await app.undo();
    expect(app.ids()).toEqual(["d1"]);
    expect(app.local().ThreadUndo.Entries).toMatchObject([{ Action: "archive", ThreadId: "t2" }]);
  });

  it("drops a removed project's drafts, opened or not", async () => {
    const app = await open({ d1: kept("a", "Idea"), d2: kept("a", "Other"), d3: kept("b", "B") });
    await app.select("d1");
    await app.server.runtime.dispatch(projectCommand, app.envId, "a", { Kind: "delete" });
    expect([...app.stored.Drafts.keys()]).toEqual(["d3"]);
    expect(app.ids()).toEqual(["d3"]);
  });
});
