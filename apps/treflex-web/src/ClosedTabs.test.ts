import { settled } from "treflex";
import { expect, it } from "vite-plus/test";

import { reopenClosedTab } from "./ClosedTabs";
import { openSideThread, selectThread, threadCommand } from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { surfaceId } from "./RightPanel";
import { connect, type IStoredDrafts } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import { closeSurfaces, hideRightPanel, openAttachment, openFile } from "./ThreadSession";

const row = (id: string) => ({
  id,
  projectId: "project-1",
  updatedAt: "2026-01-01T00:00:00.000Z",
  title: id,
  status: "idle",
  archivedAt: null,
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
});

/** `THREAD_ID` on screen, listed beside `other`. The server alone knows the threads in `family`. */
async function opened({
  stored,
  family = () => [],
}: { stored?: IStoredDrafts; family?: (threadId: string) => string[] } = {}) {
  const asked: string[] = [];
  const server = await connect({
    ...(stored === undefined ? {} : { stored }),
    commands: {
      threadCommand: (_effect: { ThreadId: string; Command: IThreadCommand }) => {},
      readProjectFile: () => ({
        Kind: "text",
        Contents: "text",
        ByteLength: 4,
        Truncated: false,
      }),
      threadFamily: (effect: { ThreadId: string }) => {
        asked.push(effect.ThreadId);
        return { Threads: family(effect.ThreadId).map(row), Sequence: 1 };
      },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
      threads: [row(THREAD_ID), row("other")],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await settled();
  const { runtime } = server;
  const then = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return {
    server,
    asked,
    tabs: (threadId = THREAD_ID) => server.session(threadId).Panels.Right.Surfaces.map(surfaceId),
    panel: (threadId = THREAD_ID) => server.session(threadId).Panels.Right,
    waiting: () => server.environment().Local.ClosedTabs.map((tab) => tab.SurfaceId),
    file: (path: string, line: number | null = null) =>
      then(runtime.dispatch(openFile, server.sessionId(), path, line)),
    attachment: (id: string, threadId: string) =>
      then(
        runtime.dispatch(openAttachment, server.sessionId(threadId), {
          Kind: "attachment",
          Id: id,
          Name: "shot.png",
          MimeType: "image/png",
          SizeBytes: 1,
        }),
      ),
    side: (threadId: string) =>
      then(runtime.dispatch(openSideThread, server.envId(), threadId, "primary")),
    select: (threadId: string) => then(runtime.dispatch(selectThread, server.envId(), threadId)),
    close: (ids: string[], threadId = THREAD_ID) =>
      then(runtime.dispatch(closeSurfaces, server.sessionId(threadId), ids)),
    hide: () => then(runtime.dispatch(hideRightPanel, server.sessionId())),
    reopen: () => then(runtime.dispatch(reopenClosedTab, server.envId())),
  };
}

it("brings closed tabs back newest first, the one that was in front before its neighbours", async () => {
  const { file, close, reopen, tabs, panel, waiting } = await opened();
  await file("one.ts", 12);
  await file("two.ts");
  await file("three.ts");
  await file("one.ts", 12);
  await close(["file:one.ts", "file:two.ts", "file:three.ts"]);
  expect(panel().Open).toBe(false);

  await reopen();
  expect(tabs()).toEqual(["file:one.ts"]);
  expect(panel().Open).toBe(true);
  expect(panel().Surfaces[0]).toMatchObject({ Panel: { RevealLine: 12 } });
  await reopen();
  await reopen();
  expect(tabs()).toEqual(["file:one.ts", "file:three.ts", "file:two.ts"]);
  expect(waiting()).toEqual([]);
  await reopen();
  expect(tabs()).toHaveLength(3);
});

it("opens the closed tab's own thread, after a reload too", async () => {
  const before = await opened();
  await before.file("here.ts");
  await before.close(["file:here.ts"]);
  await before.select("other");
  await before.attachment("theirs", "other");
  await before.close(["attachment:theirs"], "other");

  const after = await opened({ stored: before.server.stored });
  await after.reopen();
  expect(after.server.environment().Local.SelectedThreadId).toBe("other");
  expect(after.tabs("other")).toEqual(["attachment:theirs"]);
  await after.reopen();
  expect(after.server.environment().Local.SelectedThreadId).toBe(THREAD_ID);
  expect(after.tabs()).toEqual(["file:here.ts"]);
});

it("forgets a tab that's on screen again, and shows one kept in a hidden panel", async () => {
  const { file, close, hide, reopen, panel, waiting } = await opened();
  await file("older.ts");
  await file("newer.ts");
  await close(["file:older.ts"]);
  await close(["file:newer.ts"]);
  await file("newer.ts");
  await reopen();
  expect(waiting()).toEqual([]);
  expect(panel().FrontId).toBe("file:older.ts");

  await close(["file:newer.ts"]);
  await file("newer.ts");
  await hide();
  await reopen();
  expect(panel()).toMatchObject({ Open: true, FrontId: "file:newer.ts" });
});

it("asks the server about a thread the list leaves out, and passes over one that's gone", async () => {
  const { side, close, file, reopen, tabs, asked, waiting } = await opened({
    family: (threadId) => (threadId === "idle-agent" ? ["idle-agent"] : []),
  });
  await file("one.ts");
  await side("idle-agent");
  await side("gone");
  await close(["thread:idle-agent"]);
  await close(["thread:gone"]);
  asked.length = 0;
  await reopen();
  expect(asked).toEqual(["gone", "idle-agent"]);
  expect(tabs()).toEqual(["file:one.ts", "thread:idle-agent"]);
  expect(waiting()).toEqual(["thread:gone"]);
});

it("keeps the closed tab and says so when the server can't answer", async () => {
  const { server, side, close, reopen, tabs, waiting } = await opened({
    family: () => {
      throw serverFailure("offline");
    },
  });
  await side("idle-agent");
  await close(["thread:idle-agent"]);
  server.takeToasts();
  await reopen();
  expect(server.takeToasts()).toMatchObject([{ Kind: "error", Title: "Could not reopen view" }]);
  expect(tabs()).toEqual([]);
  expect(waiting()).toEqual(["thread:idle-agent"]);
});

it("forgets a deleted thread's tabs, and keeps the last 20", async () => {
  const { server, file, attachment, close, select, waiting } = await opened();
  await select("other");
  await attachment("theirs", "other");
  await close(["attachment:theirs"], "other");
  await select(THREAD_ID);
  await file("mine.ts");
  await close(["file:mine.ts"]);
  expect(waiting()).toEqual(["file:mine.ts", "attachment:theirs"]);
  await server.runtime.dispatch(threadCommand, server.envId(), "other", { Kind: "delete" });
  await settled();
  expect(waiting()).toEqual(["file:mine.ts"]);

  for (let index = 0; index < 20; index += 1) await file(`${index}.ts`);
  await close(Array.from({ length: 20 }, (_, index) => `file:${index}.ts`));
  expect(waiting()).toHaveLength(20);
  expect(waiting()[0]).toBe("file:19.ts");
  expect(waiting()).not.toContain("file:mine.ts");
});
