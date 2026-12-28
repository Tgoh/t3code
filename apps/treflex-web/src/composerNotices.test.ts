import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  dismissMovedBranch,
  extensionStatus,
  movedBranchNotice,
  restoreBranch,
} from "./composerNotices";
import type { IStartTurn, IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import { emptyProjection, run, snapshotOf, thread, THREAD_ID } from "./testing/threadFixture";
import { send, setDraft } from "./ThreadSession";

const MOVED = JSON.stringify({ Kind: "branch", Branch: "main" });

async function opened({
  branch = "feature",
  worktreePath = null,
  switchBranch = (name) => name,
  threadCommand = () => {},
  projection = {},
}: {
  threadCommand?: () => void;
  branch?: string | null;
  worktreePath?: string | null;
  switchBranch?: (name: string) => string;
  projection?: object;
} = {}) {
  const log: string[] = [];
  const server = await connect({
    address: THREAD_ID,
    commands: {
      threadCommand: (effect: { Command: IThreadCommand }) => {
        if (effect.Command.Kind === "visit") return;
        log.push(JSON.stringify(effect.Command));
        threadCommand();
      },
      startTurn: (effect: IStartTurn) => {
        log.push(`turn ${effect.Text}`);
      },
      switchBranch: (effect: { RefName: string }) => {
        log.push(`switch ${effect.RefName}`);
        return switchBranch(effect.RefName);
      },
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
  const held = { ...thread(), branch, worktreePath } as ReturnType<typeof thread>;
  await server.sendThread(snapshotOf({ ...emptyProjection(), thread: held, ...projection }, 1));
  await settled();
  const checkedOut = async (name: string | null) => {
    await fireResource(server.runtime, server.session().Details!, "Details/Status", {
      WorkingTree: "tree",
      BranchChanges: null,
      IsRepo: true,
      RefName: name,
    });
    await settled();
  };
  return {
    server,
    log,
    checkedOut,
    notice: () => server.runtime.select(movedBranchNotice, server.session()),
    write: (text: string) => server.runtime.dispatch(setDraft, server.sessionId(), text),
  };
}

describe("the branch change notice", () => {
  it("names both branches once the folder has left the thread's, and says when text waits", async () => {
    const at = await opened();
    expect(at.notice()).toBeNull();
    await at.checkedOut("feature");
    expect(at.notice()).toBeNull();
    await at.checkedOut("main");
    expect(at.notice()).toMatchObject({
      ThreadBranch: "feature",
      CurrentBranch: "main",
      Drafted: false,
    });
    await at.write("go on");
    expect(at.notice()?.Drafted).toBe(true);
    await at.checkedOut(null);
    expect(at.notice()).toBeNull();
  });

  it("leaves out a thread in a worktree and one that never had a branch", async () => {
    for (const held of [{ worktreePath: "/tree" }, { branch: null }]) {
      const at = await opened(held);
      await at.checkedOut("main");
      expect(at.notice()).toBeNull();
    }
  });

  it("stays closed for the move it was closed on, and shows for another", async () => {
    const at = await opened();
    await at.checkedOut("main");
    await at.server.runtime.dispatch(dismissMovedBranch, at.server.sessionId(), at.notice()!.Key);
    expect(at.notice()).toBeNull();
    await at.checkedOut("other");
    expect(at.notice()?.CurrentBranch).toBe("other");
    await at.checkedOut("main");
    expect(at.notice()).toBeNull();
  });

  it("restores the branch without moving the thread, which is on it already", async () => {
    const at = await opened();
    await at.checkedOut("main");
    await at.server.runtime.dispatch(restoreBranch, at.server.sessionId());
    expect(at.log).toEqual(["switch feature"]);
    expect(at.server.takeToasts()).toEqual([]);
  });

  it("says why Git refused, and changes nothing", async () => {
    const at = await opened({
      switchBranch: () => {
        throw serverFailure("Your local changes would be overwritten.");
      },
    });
    await at.checkedOut("main");
    await at.server.runtime.dispatch(restoreBranch, at.server.sessionId());
    expect(at.log).toEqual(["switch feature"]);
    expect(at.server.takeToasts()).toMatchObject([
      {
        Kind: "error",
        Title: "Failed to switch checkout",
        Description: "Your local changes would be overwritten.",
      },
    ]);
    expect(at.notice()).not.toBeNull();
  });

  it("a message sent anyway moves the thread to the folder's branch first", async () => {
    const at = await opened();
    await at.checkedOut("main");
    await at.write("go on");
    await at.server.runtime.dispatch(send, at.server.sessionId());
    expect(at.log).toEqual([MOVED, "turn go on"]);
  });

  it("a queued message moves the thread when it's sent, before its turn starts", async () => {
    const at = await opened({ projection: { runs: [run("run-1", 1, "running")] } });
    await at.checkedOut("main");
    await at.write("then this");
    await at.server.runtime.dispatch(send, at.server.sessionId());
    expect(at.log).toEqual([MOVED, "turn then this"]);
  });

  it("a send leaves the branch alone in a worktree and on a detached HEAD", async () => {
    for (const [held, head] of [
      [{ worktreePath: "/tree" }, "main"],
      [{}, null],
    ] as const) {
      const at = await opened(held);
      await at.checkedOut(head);
      await at.write("go on");
      await at.server.runtime.dispatch(send, at.server.sessionId());
      expect(at.log).toEqual(["turn go on"]);
    }
  });

  it("sends no turn when the thread couldn't be moved, and keeps the text", async () => {
    const at = await opened({
      threadCommand: () => {
        throw serverFailure("The server is busy.");
      },
    });
    await at.checkedOut("main");
    await at.write("go on");
    await at.server.runtime.dispatch(send, at.server.sessionId());
    expect(at.log).toEqual([MOVED]);
    expect(at.server.session()).toMatchObject({ Draft: "go on", SendError: "The server is busy." });
  });
});

it("shows only the extension status of the session in use", async () => {
  const session = (status: string) => ({
    providerSessions: [
      {
        id: "session-1",
        providerInstanceId: "codex",
        status,
        extensionStatuses: [
          { key: "a", text: "Indexing" },
          { key: "b", text: "3 tasks" },
        ],
      },
    ],
  });
  const status = async (projection: object) => {
    const { server } = await opened({ projection });
    return server.runtime.select(extensionStatus, server.session());
  };
  expect(await status(session("ready"))).toBe("Pi · Indexing · 3 tasks");
  expect(await status(session("stopped"))).toBeNull();
  expect(await status({})).toBeNull();
});
