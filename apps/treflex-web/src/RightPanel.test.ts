import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  openSideThread,
  openTurnDiff,
  panelShortcuts,
  selectThread,
  threadCommand,
} from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import type { IWireShellItem } from "./Infrastructure/wire";
import { diffOf, frontSurface, launcherShown } from "./RightPanel";
import { runPanelShortcut } from "./shortcuts";
import { connect } from "./testing/server";
import { emptyProjection, run, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import {
  chooseDiffScope,
  closeLauncher,
  closeRightPanel,
  followWorkspace,
  openAttachment,
  openFile,
  openLauncher,
  panels,
  toggleRightPanel,
} from "./ThreadSession";

const HOST = THREAD_ID;
const HOST_DIFF = `diff of ${HOST}`;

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
async function beside() {
  const deleted: string[] = [];
  const server = await connect({
    commands: {
      threadCommand: (effect: { ThreadId: string; Command: IThreadCommand }) => {
        if (effect.Command.Kind === "delete" && effect.Command.OnlyIfUnused === true)
          deleted.push(effect.ThreadId);
      },
      threadDiff: () => ({ Diff: "patch", Repositories: [] }),
      branchDiff: () => ({ Diff: "patch", HeadRef: null, BaseRef: null, Truncated: false }),
      readProjectFile: () => ({
        Kind: "text",
        Contents: "text",
        ByteLength: 4,
        Truncated: false,
      }),
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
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
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const { runtime } = server;
  const host = () => server.sessionId(HOST);
  const then = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return {
    server,
    deleted,
    shows: () => {
      const { Right } = server.session(HOST).Panels;
      const front = frontSurface(Right);
      expect(runtime.select(panels, server.session(HOST)).RightPanelOpen).toBe(
        launcherShown(Right) || front !== null,
      );
      if (front === null) return launcherShown(Right) ? "launcher" : null;
      if (front.Kind === "thread") return front.ThreadId;
      if (front.Kind === "diff") return `diff of ${front.Panel.ThreadId}`;
      const { Source } = front.Panel;
      return Source.Kind === "attachment" ? Source.Id : Source.Path;
    },
    scope: () => diffOf(server.session(HOST).Panels.Right)?.Scope,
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
    side: (threadId: string) =>
      then(runtime.dispatch(openSideThread, server.envId(), threadId, "primary")),
    launcher: () => then(runtime.dispatch(openLauncher, host())),
    toggle: () => then(runtime.dispatch(toggleRightPanel, host())),
    close: () => then(runtime.dispatch(closeRightPanel, host())),
    diffShortcut: () => {
      const shown = runtime.select(panelShortcuts, server.environment());
      runPanelShortcut("diff.toggle", shown, (action, target, ...args) =>
        runtime.dispatch(action, target as never, ...args),
      );
      return settled();
    },
  };
}

describe("the right panel", () => {
  it("toggles the launcher while nothing is open, and otherwise closes what's in front", async () => {
    const { shows, toggle, side, diff } = await beside();
    expect(shows()).toBeNull();
    await toggle();
    expect(shows()).toBe("launcher");
    await toggle();
    expect(shows()).toBeNull();

    await side("chat-1");
    await diff();
    await toggle();
    expect(shows()).toBe("chat-1");
    await toggle();
    expect(shows()).toBeNull();
  });

  it("covers any surface with the launcher, and shows it again when the launcher closes", async () => {
    const panel = await beside();
    const { server, shows, launcher, close } = panel;
    for (const [open, name] of [
      [() => panel.side("chat-1"), "chat-1"],
      [() => panel.diff(), HOST_DIFF],
      [() => panel.attachment(), "shot"],
    ] as const) {
      await open();
      await launcher();
      expect(shows()).toBe("launcher");
      await close();
      expect(shows()).toBe(name);
      await launcher();
      await server.runtime.dispatch(closeLauncher, server.sessionId(HOST));
      expect(shows()).toBe(name);
      await launcher();
      await open();
      expect(shows()).toBe(name);
    }
  });

  it("replaces a diff with a file and a file with a diff, both over the side thread", async () => {
    const { shows, side, diff, attachment, file, close } = await beside();
    await side("agent-1");
    await diff();
    await attachment();
    expect(shows()).toBe("shot");
    await file("src/one.ts");
    await file("src/two.ts");
    expect(shows()).toBe("src/two.ts");
    await diff();
    await diff("agent-1");
    expect(shows()).toBe("diff of agent-1");
    await close();
    expect(shows()).toBe("agent-1");
    await close();
    expect(shows()).toBeNull();
  });

  it("closes a diff or a file when a side thread opens, the one already beside included", async () => {
    const { shows, side, diff, attachment, close } = await beside();
    await diff();
    await side("agent-1");
    expect(shows()).toBe("agent-1");
    await attachment();
    await side("agent-1");
    expect(shows()).toBe("agent-1");
    await close();
    expect(shows()).toBeNull();
  });

  it("covers a side chat with another side thread, but closes a subagent", async () => {
    const { deleted, shows, side, close } = await beside();
    await side("chat-1");
    await side("agent-1");
    await side("agent-2");
    await side("chat-2");
    await side("chat-3");
    await side("chat-1");
    const order: Array<string | null> = [];
    while (shows() !== null) {
      order.push(shows());
      await close();
    }
    expect(order).toEqual(["chat-1", "chat-3", "chat-2"]);
    expect(deleted).toEqual(["chat-1", "chat-3", "chat-2"]);
  });

  it("keeps the thread under a diff or the launcher live, and no thread another one covers", async () => {
    const { server, side, diff, launcher } = await beside();
    const live = () =>
      server.runtime
        .resources()
        .filter((resource) => resource.key === "Thread/Stream")
        .map((resource) => (resource.params as unknown as { ThreadId: string }).ThreadId);
    await side("chat-1");
    await side("chat-2");
    await diff();
    await launcher();
    expect(live()).toEqual([HOST, "chat-2"]);
  });

  it("closes the diff under the launcher with the diff shortcut, and leaves the launcher", async () => {
    const { shows, side, diff, launcher, close, diffShortcut } = await beside();
    await side("chat-1");
    await diff();
    await launcher();
    await diffShortcut();
    expect(shows()).toBe("launcher");
    await close();
    expect(shows()).toBe("chat-1");
  });

  it("rereads the diff and the file under the launcher without bringing them forward", async () => {
    const { server, shows, scope, file, launcher, close } = await beside();
    const host = server.sessionId(HOST);
    await server.runtime.dispatch(chooseDiffScope, host, "latest");
    expect(scope()).toBe("branch");
    await launcher();
    const checkpoint = {
      id: "checkpoint-1",
      threadId: HOST,
      runId: "run-1",
      appRunOrdinal: 1,
      status: "ready",
      files: [],
    };
    const withTurn = { ...emptyProjection(), runs: [run("run-1", 1)], checkpoints: [checkpoint] };
    await server.sendThread(snapshotOf(withTurn as never, 2));
    await server.runtime.dispatch(followWorkspace, host);
    await settled();
    expect(scope()).toBe("turn");
    expect(shows()).toBe("launcher");
    await close();
    expect(shows()).toBe(HOST_DIFF);
    await file("src/one.ts");
    await launcher();
    await server.runtime.dispatch(followWorkspace, host);
    await settled();
    expect(shows()).toBe("launcher");
  });

  it("takes out a thread that's deleted or opened in the main view, with its diff", async () => {
    const { server, deleted, shows, side, diff, launcher, close } = await beside();
    const remove = (threadId: string) =>
      server.runtime.dispatch(threadCommand, server.envId(), threadId, { Kind: "delete" });
    await side("chat-1");
    await side("chat-2");
    await diff("chat-2");
    await remove("chat-2");
    expect(shows()).toBe("chat-1");

    await side("chat-3");
    await diff();
    await remove("chat-3");
    expect(shows()).toBe(HOST_DIFF);
    await launcher();
    await remove("chat-1");
    expect(shows()).toBe("launcher");
    await close();
    await close();
    expect(shows()).toBeNull();

    await side("agent-1");
    await diff("agent-1");
    await server.runtime.dispatch(openSideThread, server.envId(), "agent-1", "main");
    expect(shows()).toBeNull();
    expect(deleted).toEqual([]);
  });

  it("belongs to its thread, and is as it was left on return", async () => {
    const { server, deleted, shows, side, diff, close } = await beside();
    await side("chat-1");
    await diff();
    await server.runtime.dispatch(selectThread, server.envId(), "agent-1");
    await server.runtime.dispatch(openSideThread, server.envId(), "agent-2", "primary");
    await server.runtime.dispatch(selectThread, server.envId(), HOST);
    expect(shows()).toBe(HOST_DIFF);
    await close();
    expect(shows()).toBe("chat-1");
    expect(deleted).toEqual([]);
  });
});
