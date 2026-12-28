import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import { openFileLink, openLinkedFile, openTreeFile, toggleExplorer } from "./Files";
import type { IWireThreadItem } from "./Infrastructure/wire";
import { fileOf, surfaceId } from "./RightPanel";
import { connect, type IEffectStubs } from "./testing/server";
import { emptyProjection, event, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import { closeFileDialog, openFile } from "./ThreadSession";

async function mount(commands: IEffectStubs = {}) {
  const asked: string[] = [];
  const server = await connect({
    commands: {
      listEntries: () => ({ Entries: [], Truncated: false }),
      readProjectFile: ({ Path }) => {
        asked.push(Path);
        return { Kind: "text", Contents: "one", ByteLength: 3, Truncated: false };
      },
      ...commands,
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
      threads: [],
    },
  } as never);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const { runtime } = server;
  const session = server.sessionId();
  const link = async (path: string, line: number | null = null) => {
    await runtime.dispatch(openFileLink, session, path, line, "Dialog");
    await settled();
  };
  return {
    server,
    runtime,
    session,
    link,
    asked: () => asked.filter((path) => path.startsWith("src/")),
    dialog: () => server.session().Panels.Dialog,
    right: () => server.session().Panels.Right,
  };
}

describe("a chat's file link in the dialog", () => {
  it("shows one file at a time and leaves the panel as it is", async () => {
    const at = await mount();
    await at.runtime.dispatch(openFile, at.session, "src/kept.ts", null);
    await at.runtime.dispatch(openTreeFile, at.session, "src/kept.ts", true);
    const before = at.right().Surfaces.map(surfaceId);
    await at.link("src/a.ts", 4);
    await at.link("src/a.ts", 9);
    expect(fileOf(at.dialog())).toMatchObject({
      Source: { Path: "src/a.ts" },
      RevealLine: 9,
      RevealId: 2,
      Read: { Contents: "one" },
    });
    expect(at.dialog()).toMatchObject({ Explorer: false, Tree: null });
    await at.runtime.dispatch(toggleExplorer, at.session, "Dialog");
    await at.runtime.dispatch(openTreeFile, at.session, "src/b.ts", false, "Dialog");
    expect(at.dialog()).toMatchObject({ Open: true, Explorer: true });
    expect(at.dialog().Surfaces.map(surfaceId)).toEqual(["file:src/b.ts"]);
    expect(at.right().Surfaces.map(surfaceId)).toEqual(before);

    await at.runtime.dispatch(closeFileDialog, at.session);
    await at.link("src/c.ts");
    expect(at.dialog()).toMatchObject({ Open: true, Explorer: false });
  });

  it("opens a folder in the panel, which closes the dialog", async () => {
    const at = await mount();
    await at.link("src/a.ts");
    await at.link("src/");
    expect(at.dialog().Open).toBe(false);
    expect(at.right()).toMatchObject({ Open: true, FrontId: "file:src" });
    await at.link(".");
    expect(at.right().FrontId).toBe("files");
  });

  it("stays closed when the file a link in it names is found after the close", async () => {
    let answer: (value: unknown) => void = () => {};
    const at = await mount({ fileKinds: () => new Promise((resolve) => (answer = resolve)) });
    await at.link("src/a.ts");
    const looking = at.runtime.dispatch(
      openLinkedFile,
      at.session,
      "b.ts",
      "b.ts",
      null,
      null,
      "Dialog",
    );
    await at.runtime.dispatch(closeFileDialog, at.session);
    answer(["directory"]);
    await looking;
    expect(at.dialog().Open).toBe(false);
  });

  it("closes when the person leaves the thread", async () => {
    const at = await mount();
    await at.link("src/a.ts");
    await at.runtime.dispatch(selectThread, at.server.envId(), "thread-2");
    await settled();
    expect(at.dialog().Open).toBe(false);
  });

  it("reads its file again when the workspace changes with no tab in the panel", async () => {
    const at = await mount();
    await at.link("src/a.ts");
    await at.server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("checkpoint.captured", {
        id: "checkpoint-1",
        threadId: THREAD_ID,
        runId: "run-1",
        appRunOrdinal: 1,
        status: "ready",
        files: [],
      }),
    } as IWireThreadItem);
    await settled();
    expect(at.asked()).toEqual(["src/a.ts", "src/a.ts"]);
  });
});
