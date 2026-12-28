import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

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
  threadCommand = () => {},
  projection = {},
}: {
  threadCommand?: () => void;
  branch?: string | null;
  worktreePath?: string | null;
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
    write: (text: string) => server.runtime.dispatch(setDraft, server.sessionId(), text),
  };
}

describe("a send from a folder that left the thread's branch", () => {
  it("moves the thread to the folder's branch before its turn starts", async () => {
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
