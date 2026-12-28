import { AuthAdministrativeClientScopes, T3_PROJECT_FILE_NAME } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { newThread, openMode } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem, IWireThreadItem } from "./Infrastructure/wire";
import { chooseWorktree } from "./newThreadWorkspace";
import { diffOf, fileOf } from "./RightPanel";
import { reloadFile } from "./FilePanel";
import { openAttachment, openDiff, openFile, settleFileReveal } from "./ThreadSession";
import { connect, ENV, type IEffectStubs } from "./testing/server";
import { emptyProjection, event, run, snapshotOf, THREAD_ID } from "./testing/threadFixture";

describe("the files preview", () => {
  const withRepo = async ({ readProjectFile, ...commands }: IEffectStubs) => {
    const server = await connect({
      commands: {
        branchDiff: () => ({ Diff: "", HeadRef: null, BaseRef: null, Truncated: false }),
        listEntries: () => ({ Entries: [], Truncated: false }),
        readProjectFile: (effect, action) =>
          effect.Path === T3_PROJECT_FILE_NAME
            ? { Kind: "error", Message: "not found" }
            : readProjectFile!(effect, action),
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
    } as unknown as IWireShellItem);
    await server.open();
    return server;
  };
  const text = (Contents: string) => ({
    Kind: "text",
    Contents,
    ByteLength: Contents.length,
    Truncated: false,
  });

  it("reads a linked file in the thread's folder, scrolls again on a second link, and has a tab beside the diff's", async () => {
    const asked: string[] = [];
    const server = await withRepo({
      readProjectFile: (effect: { Cwd: string; Path: string }) => {
        asked.push(`${effect.Cwd} ${effect.Path}`);
        return text(`read ${asked.length}`);
      },
    });
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1), run("run-2", 2, "running")],
          checkpoints: [
            {
              id: "checkpoint-1",
              threadId: THREAD_ID,
              runId: "run-1",
              appRunOrdinal: 1,
              status: "ready",
              files: [],
            },
          ],
        } as never,
        1,
      ),
    );
    const panels = () => server.session().Panels;
    await server.runtime.dispatch(openFile, server.sessionId(), "src/a.ts", 12);
    await settled();
    expect(fileOf(panels().Right)).toMatchObject({
      Source: { Kind: "workspace", Path: "src/a.ts", Cwd: "/repo" },
      RevealLine: 12,
      RevealId: 1,
      Read: text("read 1"),
    });
    const held = fileOf(panels().Right)!.$Id;
    await server.runtime.dispatch(openFile, server.sessionId(), "src/a.ts/", 30);
    await settled();
    expect(fileOf(panels().Right)).toMatchObject({ $Id: held, RevealLine: 30, RevealId: 2 });
    expect(asked).toEqual(["/repo src/a.ts"]);

    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    expect(fileOf(panels().Right)).toBeNull();
    await server.runtime.dispatch(openFile, server.sessionId(), "/elsewhere/b.ts", null);
    await settled();
    expect(fileOf(panels().Right)).toMatchObject({ RevealLine: null, Read: text("read 2") });

    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("run-2", 2)),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("checkpoint.captured", {
        id: "checkpoint-2",
        threadId: THREAD_ID,
        runId: "run-2",
        appRunOrdinal: 2,
        status: "ready",
        files: [],
      }),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual(["/repo src/a.ts", "/repo /elsewhere/b.ts", "/repo /elsewhere/b.ts"]);
    expect(fileOf(panels().Right)?.Read).toEqual(text("read 3"));
    await server.closeFront();
    expect(fileOf(panels().Right)).toBeNull();
    expect(diffOf(panels().Right)).not.toBeNull();
  });

  it("lets a second link and Try again in while a read is out, and rereads only text files when the workspace changes", async () => {
    const asked: string[] = [];
    const replies: Array<(value: unknown) => void> = [];
    const server = await withRepo({
      readProjectFile: (effect: { Path: string }) => {
        asked.push(effect.Path);
        return new Promise((resolve) => replies.push(resolve));
      },
    });
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1), run("run-2", 2, "running")],
          checkpoints: [
            {
              id: "checkpoint-1",
              threadId: THREAD_ID,
              runId: "run-1",
              appRunOrdinal: 1,
              status: "ready",
              files: [],
            },
          ],
        } as never,
        1,
      ),
    );
    const file = () => fileOf(server.session().Panels.Right);
    await server.runtime.dispatch(openFile, server.sessionId(), "src/a.ts", 3);
    await server.runtime.dispatch(openFile, server.sessionId(), "src/a.ts", 9);
    expect(file()).toMatchObject({ RevealLine: 9, RevealId: 2, Read: null });
    await server.runtime.dispatch(reloadFile, file()!.$Id);
    await settled();
    expect(asked).toEqual(["src/a.ts", "src/a.ts"]);
    replies.at(-1)!(text("fresh"));
    await settled();
    expect(file()?.Read).toEqual(text("fresh"));

    await server.runtime.dispatch(openFile, server.sessionId(), "shot.png", null);
    replies.at(-1)!({
      Kind: "error",
      Message: "binary",
      Failure: "binary_file",
      Operation: null,
      AttemptedPath: null,
      Cwd: null,
    });
    await settled();
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("run-2", 2)),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("checkpoint.captured", {
        id: "checkpoint-2",
        threadId: THREAD_ID,
        runId: "run-2",
        appRunOrdinal: 2,
        status: "ready",
        files: [],
      }),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual(["src/a.ts", "src/a.ts", "shot.png"]);
    expect(file()?.Revision).toBeGreaterThan(0);
  });

  it("drops a link's line once rendering is chosen over it, so a remount stays rendered", async () => {
    const server = await withRepo({ readProjectFile: () => text("# Notes") });
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const file = () => fileOf(server.session().Panels.Right);
    await server.runtime.dispatch(openFile, server.sessionId(), "notes.md", 4);
    await server.runtime.dispatch(openFile, server.sessionId(), "notes.md", 6);
    await settled();
    await server.runtime.dispatch(settleFileReveal, server.sessionId(), 1);
    expect(file()).toMatchObject({ RevealLine: 6, RevealId: 2 });
    await server.runtime.dispatch(settleFileReveal, server.sessionId(), 2);
    expect(file()).toMatchObject({ RevealLine: null, RevealId: 2 });
  });

  it("decodes a file the server calls binary from its bytes, as stock's attachment preview does", async () => {
    const binary = {
      Kind: "error",
      Message: "Failed to read",
      Failure: "binary_file",
      Operation: null,
      AttemptedPath: "/repo/logo.bin",
      Cwd: "/repo",
    };
    const asked: unknown[] = [];
    let bytes: () => unknown = () => ({ Unsupported: "text-binary" });
    const server = await withRepo({
      readProjectFile: () => binary,
      assetText: (effect: { Resource: unknown }) => {
        asked.push(effect.Resource);
        return bytes();
      },
    });
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const file = () => fileOf(server.session().Panels.Right);
    await server.runtime.dispatch(openFile, server.sessionId(), "logo.bin", null);
    await settled();
    expect(asked).toEqual([
      {
        _tag: "media-file",
        threadId: THREAD_ID,
        path: "/repo/logo.bin",
        disposition: "attachment",
      },
    ]);
    expect(file()?.Read).toEqual({ Kind: "unsupported", Code: "text-binary" });

    bytes = () => ({ Text: "héllo", Truncated: false });
    await server.runtime.dispatch(reloadFile, file()!.$Id);
    await settled();
    expect(file()?.Read).toEqual({ Kind: "attachment", Text: "héllo", Truncated: false });
  });

  it("reads an unsent draft's files by folder, and again once the draft moves to a worktree", async () => {
    const asked: unknown[] = [];
    const server = await withRepo({
      readProjectFile: () => ({ Kind: "error", Message: "binary", Failure: "binary_file" }),
      assetText: (effect: { Resource: unknown }) => {
        asked.push(effect.Resource);
        return { Text: "héllo", Truncated: false };
      },
    });
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const id = server.environment().Local.SelectedThreadId!;
    const file = () => fileOf(server.session(id).Panels.Right);
    await server.runtime.dispatch(openFile, server.sessionId(id), "logo.bin", null);
    await settled();
    const inFolder = (cwd: string) => ({
      _tag: "draft-workspace-file",
      cwd,
      path: `${cwd}/logo.bin`,
      disposition: "attachment",
    });
    expect(asked).toEqual([inFolder("/repo")]);
    expect(file()?.Read).toEqual({ Kind: "attachment", Text: "héllo", Truncated: false });

    await server.runtime.dispatch(chooseWorktree, server.sessionId(id), "/trees/a", "a");
    await settled();
    expect(asked).toEqual([inFolder("/repo"), inFolder("/trees/a")]);
    expect(file()?.Source).toEqual({ Kind: "workspace", Path: "logo.bin", Cwd: "/trees/a" });
  });

  it("keeps the server's refusal as the file's answer, and a dropped read as a failure to retry", async () => {
    const refusal = {
      Kind: "error",
      Message: "Failed to read",
      Failure: "path_not_file",
      Operation: null,
      AttemptedPath: "/repo/logs",
      Cwd: "/repo",
    };
    let reply: () => unknown = () => refusal;
    const server = await withRepo({ readProjectFile: () => reply() });
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const file = () => fileOf(server.session().Panels.Right);
    await server.runtime.dispatch(openFile, server.sessionId(), "logs", null);
    await settled();
    expect(file()?.Read).toEqual(refusal);
    await server.closeFront();

    reply = () => {
      throw serverFailure("socket closed");
    };
    await server.runtime.dispatch(openFile, server.sessionId(), "notes.txt", null);
    await settled();
    expect(file()?.Read).toEqual({ Kind: "failed", Message: "socket closed" });

    reply = () => text("back");
    await fireResource(server.runtime, server.envId(), "Activity/Connected", {} as never);
    await settled();
    expect(file()?.Read).toEqual(text("back"));

    let resolve!: (value: unknown) => void;
    reply = () => new Promise((done) => (resolve = done));
    await server.runtime.dispatch(reloadFile, file()!.$Id);
    expect(file()?.Read).toBeNull();
    resolve(text("hello"));
    await settled();
    expect(file()?.Read).toEqual(text("hello"));
  });

  it("reads a sent attachment's text only for a kind shown as text, and reopens the one shown in place", async () => {
    const asked: string[] = [];
    const server = await withRepo({
      assetText: (effect) => {
        const resource = effect.Resource as { attachmentId: string; disposition?: string };
        asked.push(`${resource.attachmentId} ${resource.disposition}`);
        return { Text: "# Notes", Truncated: true };
      },
    });
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const file = () => fileOf(server.session().Panels.Right);
    const attachment = (Id: string, Name: string, MimeType: string) =>
      ({ Kind: "attachment", Id, Name, MimeType, SizeBytes: 2_000_000 }) as const;
    await server.runtime.dispatch(
      openAttachment,
      server.sessionId(),
      attachment("a-1", "notes.md", "text/markdown"),
    );
    await settled();
    expect(file()?.Read).toEqual({ Kind: "attachment", Text: "# Notes", Truncated: true });
    const held = file()!.$Id;
    await server.runtime.dispatch(
      openAttachment,
      server.sessionId(),
      attachment("a-1", "notes.md", "text/markdown"),
    );
    expect(file()?.$Id).toBe(held);

    await server.runtime.dispatch(
      openAttachment,
      server.sessionId(),
      attachment("a-2", "deck.pdf", "application/pdf"),
    );
    await settled();
    expect(file()).toMatchObject({ Source: { Id: "a-2" }, Read: null });
    expect(asked).toEqual(["a-1 inline"]);
  });

  it("opens editors on the server's machine only for a client reaching it at a loopback address", async () => {
    const local = await connect();
    expect(local.runtime.select(openMode, local.environment())).toBe("local-exec");
    const remote = await connect({
      commands: {
        environmentInfo: () => ({
          Authenticated: true,
          BootstrapMethods: [],
          EnvironmentId: ENV,
          Label: "Test",
          FileAttachmentLimit: null,
          UploadRoute: null,
          Hostname: "desk.tail.ts.net",
          Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
        }),
      },
    });
    expect(remote.runtime.select(openMode, remote.environment())).toBe("remote-unavailable");
  });
});
