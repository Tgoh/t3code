import { type KeybindingCommand, T3_PROJECT_FILE_NAME } from "@t3tools/contracts";
import { settled } from "treflex";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import {
  openSideThread,
  openToolDiff,
  openTurnDiff,
  panelShortcuts,
  selectThread,
  threadCommand,
} from "./Environment";
import type { IThreadCommand, ITurnItemRequest } from "./Infrastructure/commandEffects";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openTreeFile } from "./Files";
import { diffOf, fileOf, isPreviewTab, movedOrder, shownSurface, surfaceId } from "./RightPanel";
import { runPanelShortcut } from "./shortcuts";
import { connect, type IStoredDrafts } from "./testing/server";
import { emptyProjection, run, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import {
  chooseDiffScope,
  closeSurfaces,
  followWorkspace,
  keepFile,
  moveSurfaces,
  openAttachment,
  openDiff,
  openFile,
  resizeRightPanel,
  restoreSize,
  showSurface,
  toggleMaximized,
  toggleRightPanel,
} from "./ThreadSession";

const HOST = THREAD_ID;

const row = (id: string, sideChat = false) => ({
  id,
  projectId: "project-1",
  updatedAt: "2026-01-01T00:00:00.000Z",
  title: id,
  status: "idle",
  archivedAt: null,
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: {
    rootThreadId: HOST,
    parentThreadId: id === HOST ? null : HOST,
    relationshipToParent: id === HOST || sideChat ? null : "subagent",
    ...(sideChat ? { sideChat: true } : {}),
  },
});

/** The host thread on screen, which has the side chats `chat-1` to `chat-3` and two subagents. */
async function beside(stored?: IStoredDrafts, shellLate = false) {
  const deleted: string[] = [];
  const reads: string[] = [];
  const server = await connect({
    ...(stored === undefined ? {} : { stored }),
    commands: {
      threadCommand: (effect: { ThreadId: string; Command: IThreadCommand }) => {
        if (effect.Command.Kind === "delete" && effect.Command.OnlyIfUnused === true)
          deleted.push(effect.ThreadId);
      },
      listEntries: () => ({ Entries: [], Truncated: false }),
      threadDiff: () => {
        reads.push("turn diff");
        return { Diff: "patch", Repositories: [] };
      },
      branchDiff: () => {
        reads.push("branch diff");
        return { Diff: "patch", HeadRef: null, BaseRef: null, Truncated: false };
      },
      turnItem: (effect: ITurnItemRequest) => {
        reads.push(`${effect.ThreadId} ${effect.ItemId}`);
        return null;
      },
      readProjectFile: (effect: { Path: string }) => {
        if (effect.Path !== T3_PROJECT_FILE_NAME) reads.push(effect.Path);
        return { Kind: "text", Contents: "text", ByteLength: 4, Truncated: false };
      },
    },
  });
  const sendShell = () =>
    server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/1", scripts: [] }],
        threads: [
          row(HOST),
          row("chat-1", true),
          row("chat-2", true),
          row("chat-3", true),
          row("agent-1"),
          row("agent-2"),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
  if (!shellLate) await sendShell();
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await settled();
  const { runtime } = server;
  const host = () => server.sessionId(HOST);
  const panel = () => server.session(HOST).Panels.Right;
  const then = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return {
    server,
    sendShell: () => then(sendShell()),
    deleted,
    reads,
    panel,
    tabs: () => panel().Surfaces.map(surfaceId),
    /** The tab on screen, "launcher" for an open panel without one, or null for a hidden panel. */
    shows: () => {
      const shown = shownSurface(panel());
      return shown !== null ? surfaceId(shown) : panel().Open ? "launcher" : null;
    },
    live: () =>
      runtime
        .resources()
        .filter((resource) => resource.key === "Thread/Stream")
        .map((resource) => (resource.params as unknown as { ThreadId: string }).ThreadId),
    diff: (threadId = HOST) =>
      then(runtime.dispatch(openTurnDiff, server.envId(), threadId, 1, null)),
    attachment: (id = "shot") =>
      then(
        runtime.dispatch(openAttachment, host(), {
          Kind: "attachment",
          Id: id,
          Name: "shot.png",
          MimeType: "image/png",
          SizeBytes: 1,
        }),
      ),
    file: (path: string) => then(runtime.dispatch(openFile, host(), path, null)),
    pick: (path: string, kept = false) => then(runtime.dispatch(openTreeFile, host(), path, kept)),
    keep: (id: string) => then(runtime.dispatch(keepFile, host(), id)),
    side: (threadId: string) =>
      then(runtime.dispatch(openSideThread, server.envId(), threadId, "primary")),
    remove: (threadId: string) =>
      then(runtime.dispatch(threadCommand, server.envId(), threadId, { Kind: "delete" })),
    show: (id: string) => then(runtime.dispatch(showSurface, host(), id)),
    toggle: () => then(runtime.dispatch(toggleRightPanel, host())),
    close: (...ids: string[]) => then(runtime.dispatch(closeSurfaces, host(), ids)),
    move: (ids: string[], targetId: string) =>
      then(runtime.dispatch(moveSurfaces, host(), ids, targetId)),
    maximize: () => then(runtime.dispatch(toggleMaximized, host())),
    shortcut: async (command: KeybindingCommand) => {
      const shown = runtime.select(panelShortcuts, server.environment());
      const applied = runPanelShortcut(command, shown, (action, target, ...args) =>
        runtime.dispatch(action, target as never, ...args),
      );
      await settled();
      return applied;
    },
  };
}

describe("the right panel", () => {
  it("opens the launcher while it has no tabs, and otherwise hides and shows its tabs", async () => {
    const { tabs, shows, toggle, side, diff } = await beside();
    expect(shows()).toBeNull();
    await toggle();
    expect(shows()).toBe("launcher");
    await toggle();
    expect(shows()).toBeNull();

    await side("chat-1");
    await diff();
    await toggle();
    expect(shows()).toBeNull();
    expect(tabs()).toEqual(["thread:chat-1", "diff"]);
    await toggle();
    expect(shows()).toBe("diff");
  });

  it("holds diffs, files, side chats and subagents side by side, in the order they opened", async () => {
    const { tabs, shows, side, diff, attachment, file } = await beside();
    await side("chat-1");
    await diff();
    await file("src/one.ts");
    await side("agent-1");
    await attachment();
    await side("agent-2");
    const order = [
      "thread:chat-1",
      "diff",
      "file:src/one.ts",
      "thread:agent-1",
      "attachment:shot",
      "thread:agent-2",
    ];
    expect(tabs()).toEqual(order);

    for (const [open, id] of [
      [() => side("chat-1"), "thread:chat-1"],
      [() => diff("agent-1"), "diff"],
      [() => file("src/one.ts"), "file:src/one.ts"],
    ] as const) {
      await open();
      expect(shows()).toBe(id);
      expect(tabs()).toEqual(order);
    }
  });

  it("shows the tab to the right of a closed front one, else the left, and closes with its last tab", async () => {
    const { tabs, shows, side, show, close, panel } = await beside();
    for (const id of ["agent-1", "agent-2", "chat-1", "chat-2"]) await side(id);
    await show("thread:agent-2");
    await close("thread:agent-2");
    expect(shows()).toBe("thread:chat-1");
    await close("thread:agent-1");
    expect(shows()).toBe("thread:chat-1");
    await show("thread:chat-2");
    await close("thread:chat-2");
    expect(shows()).toBe("thread:chat-1");
    await close("thread:chat-1");
    expect(tabs()).toEqual([]);
    expect(panel()).toMatchObject({ Open: false, FrontId: null });
  });

  it("closes several tabs at once, and deletes the unused side chats among them", async () => {
    const { deleted, tabs, shows, side, diff, show, close } = await beside();
    await side("chat-1");
    await side("agent-1");
    await diff();
    await side("chat-2");
    await side("chat-3");
    await show("thread:agent-1");
    await close("thread:chat-1", "thread:agent-1", "thread:chat-2");
    expect(tabs()).toEqual(["diff", "thread:chat-3"]);
    expect(shows()).toBe("diff");
    expect(deleted).toEqual(["chat-1", "chat-2"]);
  });

  it("keeps the side thread on screen live, and none behind it or in a hidden panel", async () => {
    const { live, side, diff, show, toggle, move } = await beside();
    await side("chat-1");
    await side("agent-1");
    expect(live()).toEqual([HOST, "agent-1"]);
    await move(["thread:agent-1"], "thread:chat-1");
    expect(live()).toEqual([HOST, "agent-1"]);
    await show("thread:chat-1");
    expect(live()).toEqual([HOST, "chat-1"]);
    await toggle();
    expect(live()).toEqual([HOST]);
    await toggle();
    expect(live()).toEqual([HOST, "chat-1"]);
    await diff();
    expect(live()).toEqual([HOST]);
  });

  it("reorders its tabs with the front one kept", async () => {
    const { tabs, shows, side, show, move } = await beside();
    for (const id of ["agent-1", "agent-2", "chat-1"]) await side(id);
    await show("thread:agent-2");
    await move(["thread:agent-1"], "thread:chat-1");
    expect(tabs()).toEqual(["thread:agent-2", "thread:chat-1", "thread:agent-1"]);
    expect(shows()).toBe("thread:agent-2");
  });

  it("drops a group past its target when it moves right and before it when it moves left", () => {
    const order = ["a", "b", "c", "d"];
    expect(movedOrder(order, ["a", "b"], "c")).toEqual(["c", "a", "b", "d"]);
    expect(movedOrder(order, ["c", "d"], "a")).toEqual(["c", "d", "a", "b"]);
    expect(movedOrder(order, ["a", "b"], "b")).toBeNull();
    expect(movedOrder(order, ["gone"], "b")).toBeNull();
  });

  it("maximizes, a hidden panel included, and is back at its size once hidden or restored", async () => {
    const { server, panel, diff, toggle, maximize } = await beside();
    await diff();
    await maximize();
    expect(panel().Maximized).toBe(true);
    await maximize();
    expect(panel()).toMatchObject({ Open: true, Maximized: false });
    await toggle();
    await maximize();
    expect(panel()).toMatchObject({ Open: true, Maximized: true });
    await toggle();
    expect(panel()).toMatchObject({ Open: false, Maximized: false });
    await maximize();
    await server.runtime.dispatch(restoreSize, server.sessionId(HOST));
    expect(panel()).toMatchObject({ Open: true, Maximized: false });
  });

  it("brings the diff forward with the diff shortcut, and hides the panel when it's already there", async () => {
    const { server, tabs, shows, side, diff, shortcut } = await beside();
    const withTurn = {
      ...emptyProjection(),
      runs: [run("run-1", 1)],
      checkpoints: [
        {
          id: "checkpoint-1",
          threadId: HOST,
          runId: "run-1",
          appRunOrdinal: 1,
          status: "ready",
          files: [],
        },
      ],
    };
    await server.sendThread(snapshotOf(withTurn as never, 2));
    await diff();
    await side("chat-1");
    await shortcut("diff.toggle");
    expect(shows()).toBe("diff");
    await shortcut("diff.toggle");
    expect(shows()).toBeNull();
    expect(tabs()).toEqual(["diff", "thread:chat-1"]);
  });

  it("closes the tab on screen with its shortcut, and leaves the key alone without one", async () => {
    vi.stubGlobal("window", new EventTarget());
    onTestFinished(() => void vi.unstubAllGlobals());
    const { shows, side, toggle, shortcut } = await beside();
    await side("agent-1");
    await side("agent-2");
    expect(await shortcut("rightPanel.close")).toBe(true);
    expect(shows()).toBe("thread:agent-1");
    await toggle();
    expect(await shortcut("rightPanel.close")).toBe(false);
    await toggle();
    expect(shows()).toBe("thread:agent-1");
  });

  it("rereads a diff or a file behind another tab only once it's shown", async () => {
    const { server, reads, panel, shows, file, show } = await beside();
    const host = server.sessionId(HOST);
    await server.runtime.dispatch(chooseDiffScope, host, "latest");
    await settled();
    await file("src/one.ts");
    await file("src/two.ts");
    reads.length = 0;
    await server.runtime.dispatch(followWorkspace, host);
    await settled();
    expect(reads).toEqual(["src/two.ts"]);
    expect(shows()).toBe("file:src/two.ts");
    await show("file:src/one.ts");
    expect(reads).toEqual(["src/two.ts", "src/one.ts"]);
    expect(fileOf(panel())?.Stale).toBe(false);
    await show("file:src/two.ts");
    expect(reads).toEqual(["src/two.ts", "src/one.ts"]);
    await show("diff");
    expect(reads).toEqual(["src/two.ts", "src/one.ts", "branch diff"]);
    expect(diffOf(panel())?.Stale).toBe(false);
  });

  it("takes out a thread that's deleted or opened in the main view, with its diff", async () => {
    const { server, deleted, tabs, shows, side, diff, remove } = await beside();
    await side("chat-1");
    await side("chat-2");
    await diff("chat-2");
    await remove("chat-2");
    expect(tabs()).toEqual(["thread:chat-1"]);
    expect(shows()).toBe("thread:chat-1");

    await diff();
    await remove("chat-1");
    expect(tabs()).toEqual(["diff"]);
    expect(shows()).toBe("diff");

    await side("agent-1");
    await diff("agent-1");
    await server.runtime.dispatch(openSideThread, server.envId(), "agent-1", "main");
    expect(shows()).toBeNull();
    expect(deleted).toEqual([]);
  });

  it("belongs to its thread, and is as it was left on return", async () => {
    const { server, deleted, tabs, shows, live, side, diff } = await beside();
    await diff();
    await side("chat-1");
    await server.runtime.dispatch(selectThread, server.envId(), "agent-1");
    await server.runtime.dispatch(openSideThread, server.envId(), "agent-2", "primary");
    expect(live()).toEqual(["agent-1", "agent-2"]);
    await server.runtime.dispatch(selectThread, server.envId(), HOST);
    expect(tabs()).toEqual(["diff", "thread:chat-1"]);
    expect(shows()).toBe("thread:chat-1");
    expect(live()).toEqual([HOST, "chat-1"]);
    expect(deleted).toEqual([]);
  });

  it("comes back after a reload with its tabs, size and front one, and reads only that one", async () => {
    const before = await beside();
    await before.diff("agent-1");
    await before.file("src/one.ts");
    await before.attachment();
    await before.side("chat-1");
    await before.move(["thread:chat-1"], "diff");
    await before.maximize();
    await before.server.runtime.dispatch(resizeRightPanel, before.server.sessionId(HOST), 700);
    const order = ["thread:chat-1", "diff", "file:src/one.ts", "attachment:shot"];

    const after = await beside(before.server.stored);
    expect(after.tabs()).toEqual(order);
    expect(after.shows()).toBe("thread:chat-1");
    expect(after.panel()).toMatchObject({ Open: true, Maximized: true, Width: 700 });
    expect(after.live()).toEqual([HOST, "chat-1"]);
    expect(after.reads).toEqual([]);
    await after.show("diff");
    expect(after.reads).toEqual(["turn diff"]);
    expect(diffOf(after.panel())).toMatchObject({ ThreadId: "agent-1", Text: "patch" });
    await after.show("file:src/one.ts");
    expect(fileOf(after.panel())?.Read).toMatchObject({ Contents: "text" });
    await after.toggle();

    const hidden = await beside(after.server.stored);
    expect(hidden.shows()).toBeNull();
    expect(hidden.tabs()).toEqual(order);
    expect(hidden.live()).toEqual([HOST]);
    await hidden.close(...order);
    expect((await beside(hidden.server.stored)).tabs()).toEqual([]);
  });

  it("shows files picked in the folder browser in one tab, in its place, until that tab is kept", async () => {
    const { server, tabs, shows, panel, file, pick, move, keep } = await beside();
    const previews = () => panel().Surfaces.filter(isPreviewTab).map(surfaceId);
    await pick("one.ts");
    await file("linked.ts");
    await pick("two.ts");
    expect(tabs()).toEqual(["file:two.ts", "file:linked.ts"]);
    expect(shows()).toBe("file:two.ts");
    expect(server.environment().Local.ClosedTabs).toEqual([]);

    await pick("linked.ts");
    expect(tabs()).toEqual(["file:two.ts", "file:linked.ts"]);
    expect(previews()).toEqual(["file:two.ts"]);

    await keep("file:two.ts");
    await pick("three.ts");
    await move(["file:three.ts"], "file:two.ts");
    await pick("four.ts");
    expect(tabs()).toEqual(["file:three.ts", "file:two.ts", "file:linked.ts", "file:four.ts"]);
    expect(previews()).toEqual(["file:four.ts"]);

    const after = await beside(server.stored);
    await after.pick("five.ts");
    expect(after.tabs().at(-1)).toBe("file:five.ts");
    expect(after.tabs()).toHaveLength(4);
    await after.pick("five.ts", true);
    await after.pick("six.ts");
    await after.file("six.ts");
    await after.pick("seven.ts");
    expect(after.tabs().slice(-3)).toEqual(["file:five.ts", "file:six.ts", "file:seven.ts"]);
  });

  it("opens a side thread's tool call in its host's panel, and reads it again after a reload", async () => {
    const before = await beside();
    await before.side("agent-1");
    const { server } = before;
    await server.runtime.dispatch(openToolDiff, server.envId(), "agent-1", "edit");
    await settled();
    expect(before.tabs()).toEqual(["thread:agent-1", "diff"]);

    const after = await beside(server.stored);
    expect(diffOf(after.panel())).toMatchObject({
      Scope: "tool-call",
      ThreadId: "agent-1",
      ToolCallId: "edit",
    });
    expect(after.reads).toEqual(["agent-1 edit"]);
  });

  it("keeps a restored diff loading until its project arrives", async () => {
    const before = await beside();
    await before.server.runtime.dispatch(openDiff, before.server.sessionId(HOST), "branch", null);
    await settled();

    const after = await beside(before.server.stored, true);
    expect(diffOf(after.panel())).toMatchObject({ Text: null });
    expect(diffOf(after.panel())?.Error).toBeUndefined();
    expect(after.reads).toEqual([]);
    await after.sendShell();
    expect(diffOf(after.panel())?.Text).toBe("patch");
  });

  it("opens the diff with its shortcut before the projects arrive, and reads it when they do", async () => {
    const at = await beside(undefined, true);
    expect(await at.shortcut("diff.toggle")).toBe(true);
    expect(at.shows()).toBe("diff");
    expect(at.reads).toEqual([]);
    await at.sendShell();
    expect(diffOf(at.panel())).toMatchObject({ Scope: "branch", Text: "patch" });
  });
});
