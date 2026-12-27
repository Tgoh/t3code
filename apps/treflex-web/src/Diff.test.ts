import { CHECKPOINT_DIFF_TRUNCATED_MARKER, type KeybindingCommand } from "@t3tools/contracts";
import { createTestRuntime, type Entity, fireResource, implementation, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { followDiffStatus, type IDiffPanel, type IDiffScope, repositoryFileTarget } from "./Diff";
import { panelShortcuts, selectThread } from "./Environment";
import type { IThreadDiff } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { branchDiffEffect } from "./Infrastructure/sourceControlEffects";
import type { IWireShellItem, IWireThreadItem, IWireTurnItem } from "./Infrastructure/wire";
import {
  diffTurnOf,
  diffTurns,
  fileChangeCounts,
  folderIsRepository,
  gitRepositories,
  latestDiffTurn,
} from "./OpenThread";
import { diffOf, DIFF_SURFACE, launcherShown } from "./RightPanel";
import { openView } from "./Settings";
import { runPanelShortcut } from "./shortcuts";
import {
  chooseDiffScope,
  closeDetailsPopover,
  closeRightPanel,
  closeSurface,
  detailsOpen,
  diffLoading,
  fitDetails,
  openDiff,
  openLauncher,
  selectDiffRepository,
  setDiffFilesCollapsed,
  toggleDetails,
  toggleDiffWhitespace,
  toggleRightPanel,
} from "./ThreadSession";
import { connect } from "./testing/server";
import {
  commandItem,
  emptyProjection,
  event,
  run,
  snapshotOf,
  THREAD_ID,
} from "./testing/threadFixture";

interface ITestRoot extends Entity<ITestRoot> {
  Panel: IDiffPanel;
}

function panel(scope: IDiffScope) {
  const asked: string[] = [];
  const runtime = createTestRuntime<ITestRoot>(
    {
      $Id: "Root",
      Panel: {
        $Id: "Panel",
        ThreadId: "thread",
        Scope: scope,
        TurnCount: null,
        Latest: false,
        File: null,
        Repository: null,
        GitRepository: null,
        IgnoreWhitespace: true,
        Collapsed: {},
        Text: null,
        Repositories: [],
      },
    },
    {
      implementations: [
        implementation(branchDiffEffect, (effect: { Source: string; Cwd: string }) => {
          asked.push(`${effect.Source} ${effect.Cwd}`);
          return { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };
        }),
      ],
    },
  );
  const status = (workingTree: string, branchChanges: string) =>
    fireResource(runtime, runtime.state.Panel, "Diff/Status", {
      WorkingTree: workingTree,
      BranchChanges: branchChanges,
    });
  return { runtime, asked, status };
}

describe("a tracked repository's file", () => {
  it("opens in Files when the repository sits inside the thread's folder, else in the editor", () => {
    expect(repositoryFileTarget("src/a.ts", "/repo/nested", "/repo")).toEqual({
      Workspace: "nested/src/a.ts",
    });
    expect(repositoryFileTarget("src/a.ts", "/repo", "/repo")).toEqual({ Workspace: "src/a.ts" });
    expect(repositoryFileTarget("src/a.ts", "G:\\Test\\demo\\inner", "G:\\Test\\demo")).toEqual({
      Workspace: "inner/src/a.ts",
    });
    expect(repositoryFileTarget("src/a.ts", "/other", "/repo")).toEqual({
      Editor: "/other/src/a.ts",
    });
    // A POSIX folder named with a backslash would read as two.
    expect(repositoryFileTarget("a.ts", "/repo/x\\y", "/repo")).toEqual({
      Editor: "/repo/x\\y/a.ts",
    });
  });
});

describe("the diff's Git status", () => {
  it("rereads the branch's changes when its status moves, as a commit or checkout outside a turn does", async () => {
    const { runtime, asked, status } = panel("branch");
    await runtime.dispatch(followDiffStatus, runtime.state.Panel, "env-1", "/repo");
    await settled();
    expect(asked).toEqual(["branch-range /repo"]);
    await status("tree-1", "branch-1");
    await settled();
    expect(asked).toHaveLength(1);
    await status("tree-1", "branch-1");
    await status("tree-2", "branch-2");
    await settled();
    expect(asked).toEqual(["branch-range /repo", "branch-range /repo"]);
  });

  it("rereads what isn't committed only when the working tree's status moves", async () => {
    const { runtime, asked, status } = panel("unstaged");
    await runtime.dispatch(followDiffStatus, runtime.state.Panel, "env-1", "/repo");
    await status("tree-1", "branch-1");
    await status("tree-1", "branch-2");
    await settled();
    expect(asked).toEqual(["working-tree /repo"]);
    await status("tree-2", "branch-2");
    await settled();
    expect(asked).toEqual(["working-tree /repo", "working-tree /repo"]);
  });

  it("starts over with another repository's status", async () => {
    const { runtime, asked, status } = panel("branch");
    await runtime.dispatch(followDiffStatus, runtime.state.Panel, "env-1", "/repo");
    await status("tree-1", "branch-1");
    await runtime.dispatch(followDiffStatus, runtime.state.Panel, "env-1", "/repo/nested");
    await status("tree-9", "branch-9");
    await settled();
    expect(asked).toEqual(["branch-range /repo", "branch-range /repo/nested"]);
  });
});

describe("diffs", () => {
  const checkpoint = (ordinal: number, runId: string, files: object[] = []) => ({
    id: `checkpoint-${ordinal}`,
    threadId: THREAD_ID,
    runId,
    appRunOrdinal: ordinal,
    status: "ready",
    files,
  });
  const withCheckpoints = () =>
    snapshotOf(
      {
        ...emptyProjection(),
        runs: [run("run-1", 1), run("run-2", 2)],
        checkpoints: [
          checkpoint(1, "run-1", [
            { path: "src/hello.txt", kind: "modified", additions: 1, deletions: 0 },
          ]),
          checkpoint(2, "run-2"),
        ],
      } as never,
      1,
    );
  // The Test project's shape: a plain folder, so its own snapshots are missing, holding a tracked
  // repository whose scope records no turn of its own.
  const folderWithRepository = (sequence: number) =>
    snapshotOf(
      {
        ...emptyProjection(),
        runs: [run("run-1", 1)],
        checkpointScopes: [
          { id: "scope-root", parentScopeId: null, cwd: "C:/test" },
          {
            id: "scope-demo",
            parentScopeId: "scope-root",
            cwd: "C:/test/demo",
            repositoryPath: "C:/test/demo",
            label: "demo",
          },
        ],
        // The repository's checkpoint comes first, as the same run's root one can.
        checkpoints: [
          {
            ...checkpoint(1, "run-1"),
            id: "checkpoint-demo-1",
            scopeId: "scope-demo",
            appRunOrdinal: null,
          },
          { ...checkpoint(1, "run-1"), scopeId: "scope-root", status: "missing" },
        ],
      } as never,
      sequence,
    );
  const fileChange = {
    ...commandItem("change", "run-1", 1),
    type: "file_change",
    fileName: "C:\\work\\src\\hello.txt",
  } as unknown as Extract<IWireTurnItem, { type: "file_change" }>;

  it("fetches one turn against the one before it, and closes and reopens on the latest", async () => {
    const asked: IThreadDiff[] = [];
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push(effect);
          const marker = effect.ToTurnCount === 2 ? CHECKPOINT_DIFF_TRUNCATED_MARKER : "";
          return { Diff: `patch for turn ${effect.ToTurnCount}${marker}`, Repositories: [] };
        },
      },
    });
    await server.open();
    await server.sendThread(withCheckpoints());
    const panel = () => diffOf(server.session().Panels.Right);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    await settled();
    expect(panel()).toMatchObject({
      Scope: "turn",
      TurnCount: 1,
      Latest: false,
      Text: "patch for turn 1",
      Truncated: false,
    });
    await server.runtime.dispatch(closeSurface, server.sessionId(), DIFF_SURFACE);
    expect(panel()).toBeNull();
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", null);
    await settled();
    expect(panel()).toMatchObject({
      TurnCount: 2,
      Latest: true,
      Text: `patch for turn 2${CHECKPOINT_DIFF_TRUNCATED_MARKER}`,
      Truncated: true,
    });
    expect(asked.map((ask) => [ask.FromTurnCount, ask.ToTurnCount, ask.IgnoreWhitespace])).toEqual([
      [0, 1, true],
      [1, 2, true],
    ]);
  });

  it("opens a turn's diff at a file, and lets go of it once a repository is picked", async () => {
    const server = await connect({
      commands: {
        threadDiff: () => ({ Diff: "patch", Repositories: [] }),
      },
    });
    await server.open();
    await server.sendThread(withCheckpoints());
    const panel = () => diffOf(server.session().Panels.Right);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1, "src/hello.txt");
    expect(panel()).toMatchObject({ TurnCount: 1, File: "src/hello.txt" });
    await server.runtime.dispatch(selectDiffRepository, server.sessionId(), "scope-demo");
    expect(panel()?.File).toBeNull();
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1, " ");
    expect(panel()?.File).toBeNull();
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null, "src/hello.txt");
    expect(panel()?.File).toBeNull();
  });

  it("opens on the branch's changes, read from the latest changed repository where the thread folder isn't one", async () => {
    const asked: string[] = [];
    const server = await connect({
      commands: {
        branchDiff: (effect: { Source: string; Cwd: string }) => {
          asked.push(`${effect.Source} ${effect.Cwd}`);
          return { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };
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
    await server.open();
    await server.sendThread(withCheckpoints());
    await server.runtime.dispatch(openDiff, server.sessionId(), null, null);
    await settled();
    expect(diffOf(server.session().Panels.Right)).toMatchObject({ Scope: "branch" });
    await server.runtime.dispatch(openDiff, server.sessionId(), "unstaged", null);
    await settled();
    expect(diffOf(server.session().Panels.Right)).toMatchObject({ Scope: "unstaged" });
    await server.runtime.dispatch(closeSurface, server.sessionId(), DIFF_SURFACE);

    await server.sendThread(folderWithRepository(2));
    await server.runtime.dispatch(openDiff, server.sessionId(), null, null);
    await settled();
    expect(diffOf(server.session().Panels.Right)).toMatchObject({
      Scope: "branch",
      GitRepository: "C:/test/demo",
    });
    await server.runtime.dispatch(openDiff, server.sessionId(), "unstaged", null);
    await settled();
    expect(diffOf(server.session().Panels.Right)).toMatchObject({ GitRepository: "C:/test/demo" });
    expect(asked).toEqual([
      "branch-range /repo",
      "working-tree /repo",
      "branch-range C:/test/demo",
      "working-tree C:/test/demo",
    ]);
  });

  it("serves a folder project's turns by repository, which its own missing snapshot doesn't hide", async () => {
    const server = await connect({
      commands: {
        threadDiff: () => ({
          Diff: "",
          Repositories: [
            { name: "demo", repositoryPath: "C:/test/demo", relativePath: "demo", diff: "patch" },
          ],
        }),
      },
    });
    await server.open();
    await server.sendThread(folderWithRepository(1));
    expect(latestDiffTurn(server.thread())).toBe(1);
    expect(diffTurns(server.thread()).map((turn) => turn.TurnCount)).toEqual([1]);
    expect(folderIsRepository(server.thread())).toBe(false);
    expect(diffTurnOf(server.thread(), fileChange)).toBe(1);
    expect(gitRepositories(server.thread())).toEqual([
      { RepositoryPath: "C:/test/demo", Name: "demo", Cwd: "C:/test/demo" },
    ]);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    await settled();
    expect(diffOf(server.session().Panels.Right)).toMatchObject({
      Text: "",
      Repositories: [{ name: "demo", relativePath: "demo", diff: "patch" }],
    });
    await server.runtime.dispatch(selectDiffRepository, server.sessionId(), "C:/test/demo");
    expect(diffOf(server.session().Panels.Right)).toMatchObject({ Repository: "C:/test/demo" });

    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          checkpoints: [{ ...checkpoint(1, "run-1"), status: "missing" }],
        } as never,
        3,
      ),
    );
    expect(latestDiffTurn(server.thread())).toBeNull();
  });

  it("refetches with whitespace shown, and keeps each file's collapse until the scope changes", async () => {
    const asked: boolean[] = [];
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push(effect.IgnoreWhitespace);
          return { Diff: "patch", Repositories: [] };
        },
      },
    });
    await server.open();
    await server.sendThread(withCheckpoints());
    const panel = () => diffOf(server.session().Panels.Right);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    await settled();
    await server.runtime.dispatch(setDiffFilesCollapsed, server.sessionId(), ["a", "b"], false);
    await server.runtime.dispatch(setDiffFilesCollapsed, server.sessionId(), ["b"], true);
    expect(panel()!.Collapsed).toEqual({ a: false, b: true });
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId());
    await settled();
    expect(asked).toEqual([true, false]);
    expect(panel()).toMatchObject({ IgnoreWhitespace: false, Text: "patch" });
    expect(panel()!.Collapsed).toEqual({ a: false, b: true });
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 2);
    await settled();
    expect(asked).toEqual([true, false, false]);
    expect(panel()!.Collapsed).toEqual({});
  });

  it("replaces the panel on reopen, so a diff for the one it moved on from lands nowhere", async () => {
    const replies = new Map<number, (text: string) => void>();
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) =>
          new Promise((resolve) =>
            replies.set(effect.ToTurnCount, (text) => resolve({ Diff: text, Repositories: [] })),
          ),
      },
    });
    await server.open();
    const panel = () => diffOf(server.session().Panels.Right);
    const loading = () => server.runtime.select(diffLoading, server.session());
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    const stale = panel()!.$Id;
    const staleGone = server.disposed(stale);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 2);
    await staleGone;
    expect(panel()!.$Id).not.toBe(stale);
    replies.get(1)!("stale");
    await settled();
    expect(panel()).toMatchObject({ TurnCount: 2, Text: null });
    expect(loading()).toBe(true);
    replies.get(2)!("current");
    await settled();
    expect(panel()).toMatchObject({ TurnCount: 2, Text: "current" });
    expect(loading()).toBe(false);
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    const closedGone = server.disposed(panel()!.$Id);
    await server.runtime.dispatch(closeSurface, server.sessionId(), DIFF_SURFACE);
    await closedGone;
    expect(loading()).toBe(false);
    replies.get(1)!("late");
    await settled();
    expect(panel()).toBeNull();
  });

  it("refetches an open latest-turn or branch diff when the workspace changes, clearing the text only when the turn moves on", async () => {
    const asked: string[] = [];
    let replyTo: ((text: string) => void) | null = null;
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push(`turn ${effect.ToTurnCount}`);
          return new Promise((resolve) => {
            replyTo = (text) => resolve({ Diff: text, Repositories: [] });
          });
        },
        branchDiff: () => {
          asked.push("branch");
          return { Diff: `branch ${asked.length}`, HeadRef: null, BaseRef: null, Truncated: false };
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
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1), run("run-2", 2, "running")],
          checkpoints: [checkpoint(1, "run-1")],
        } as never,
        1,
      ),
    );
    const panel = () => diffOf(server.session().Panels.Right);
    const loading = () => server.runtime.select(diffLoading, server.session());
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", null);
    replyTo!("through 1");
    await settled();
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("run-2", 2)),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("checkpoint.captured", checkpoint(2, "run-2")),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual(["turn 1", "turn 2"]);
    expect(panel()).toMatchObject({ TurnCount: 2, Text: null });
    expect(loading()).toBe(true);
    replyTo!("through 2");
    await settled();
    expect(panel()).toMatchObject({ TurnCount: 2, Text: "through 2" });

    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    replyTo!("turn 1");
    await server.sendThread({
      kind: "event",
      sequence: 4,
      event: event("checkpoint.captured", checkpoint(3, "run-3")),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 5,
      event: event("run.updated", run("run-3", 3)),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual(["turn 1", "turn 2", "turn 1"]);

    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    await server.sendThread({
      kind: "event",
      sequence: 6,
      event: event("turn-item.updated", { ...commandItem("edit", "run-4", 1), status: "running" }),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 7,
      event: event("turn-item.updated", commandItem("edit", "run-4", 1)),
    } as IWireThreadItem);
    await server.sendThread({
      kind: "event",
      sequence: 8,
      event: event("turn-item.updated", commandItem("edit", "run-4", 1)),
    } as IWireThreadItem);
    await settled();
    expect(asked).toEqual(["turn 1", "turn 2", "turn 1", "branch", "branch"]);
    expect(panel()).toMatchObject({ Scope: "branch", Text: "branch 5" });

    const settledWhileAway = { ...commandItem("away", "run-4", 2), status: "completed" };
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1), run("run-2", 2), run("run-3", 3)],
          checkpoints: [checkpoint(1, "run-1"), checkpoint(2, "run-2"), checkpoint(3, "run-3")],
          turnItems: [commandItem("edit", "run-4", 1), settledWhileAway],
        } as never,
        9,
      ),
    );
    await settled();
    expect(asked).toEqual(["turn 1", "turn 2", "turn 1", "branch", "branch", "branch"]);
  });

  it("moves a pinned turn that drops out to the latest turn, or to the default scope once none is left", async () => {
    const asked: string[] = [];
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push(`turn ${effect.ToTurnCount}`);
          return { Diff: `turn ${effect.ToTurnCount}`, Repositories: [] };
        },
        branchDiff: () => {
          asked.push("branch");
          return { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };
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
    await server.open();
    const turns = (count: number, sequence: number) =>
      snapshotOf(
        {
          ...emptyProjection(),
          runs: Array.from({ length: count }, (_, index) => run(`run-${index + 1}`, index + 1)),
          checkpoints: Array.from({ length: count }, (_, index) =>
            checkpoint(index + 1, `run-${index + 1}`),
          ),
        } as never,
        sequence,
      );
    await server.sendThread(turns(3, 1));
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 2);
    await settled();
    const panel = () => diffOf(server.session().Panels.Right);
    expect(panel()).toMatchObject({ TurnCount: 2, Latest: false });

    await server.sendThread(turns(1, 2));
    await settled();
    expect(panel()).toMatchObject({ Scope: "turn", TurnCount: 1, Latest: false, Text: "turn 1" });

    await server.sendThread(turns(0, 3));
    await settled();
    expect(panel()).toMatchObject({ Scope: "branch" });
    expect(asked).toEqual(["turn 2", "turn 1", "branch"]);
  });

  it("opens on the scope picked last, and on the branch while a latest-turn pick has no turn", async () => {
    const asked: string[] = [];
    const server = await connect({
      commands: {
        threadDiff: (effect: IThreadDiff) => {
          asked.push(`turn ${effect.ToTurnCount}`);
          return { Diff: "", Repositories: [] };
        },
        branchDiff: (effect: { Source: string }) => {
          asked.push(effect.Source);
          return { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };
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
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const panel = () => diffOf(server.session().Panels.Right);
    const reopen = async () => {
      await server.runtime.dispatch(closeSurface, server.sessionId(), DIFF_SURFACE);
      await server.runtime.dispatch(openDiff, server.sessionId(), null, null);
      await settled();
    };

    await reopen();
    expect(panel()).toMatchObject({ Scope: "branch" });
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "unstaged");
    expect(server.environment().Local.Preferences.DiffScope).toBe("unstaged");
    await reopen();
    expect(panel()).toMatchObject({ Scope: "unstaged" });

    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "latest");
    expect(server.environment().Local.Preferences.DiffScope).toBe("latest-turn");
    await reopen();
    expect(panel()).toMatchObject({ Scope: "branch" });
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    await reopen();
    expect(panel()).toMatchObject({ Scope: "branch" });

    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          checkpoints: [checkpoint(1, "run-1")],
        } as never,
        2,
      ),
    );
    await settled();
    expect(panel()).toMatchObject({ Scope: "turn", TurnCount: 1, Latest: true });
    await reopen();
    expect(panel()).toMatchObject({ Scope: "turn", TurnCount: 1, Latest: true });
    expect(asked).toEqual([
      "branch-range",
      "working-tree",
      "working-tree",
      "branch-range",
      "branch-range",
      "turn 1",
      "branch-range",
      "turn 1",
      "turn 1",
    ]);
  });

  it("shows a failed fetch and an empty turn", async () => {
    const server = await connect({
      commands: {
        threadDiff: () => {
          throw serverFailure("checkpoint is missing");
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    await settled();
    const panel = diffOf(server.session().Panels.Right);
    expect(panel).toMatchObject({ Error: "checkpoint is missing", Text: null });
  });

  it("diffs the branch in the thread's checkout, and the right panel toggle closes it", async () => {
    const asked: unknown[] = [];
    const server = await connect({
      commands: {
        branchDiff: (effect: { EnvironmentId: string; Cwd: string }) => {
          asked.push(effect.Cwd);
          return {
            Diff: "branch patch",
            HeadRef: "feature",
            BaseRef: "origin/main",
            Truncated: false,
          };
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
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const panels = () => server.environment().Local.ThreadSessions[THREAD_ID]!.Panels;
    expect(server.environment().Local.Preferences.DetailsOpen).toBe(true);
    await server.runtime.dispatch(toggleRightPanel, server.sessionId());
    expect(launcherShown(panels().Right)).toBe(true);
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    expect(asked).toEqual(["/repo"]);
    expect(launcherShown(panels().Right)).toBe(false);
    expect(diffOf(panels().Right)).toMatchObject({
      Scope: "branch",
      Text: "branch patch",
      BaseRef: "origin/main",
    });
    await server.runtime.dispatch(openLauncher, server.sessionId());
    expect(launcherShown(panels().Right)).toBe(true);
    await server.runtime.dispatch(closeRightPanel, server.sessionId());
    expect(launcherShown(panels().Right)).toBe(false);
    expect(diffOf(panels().Right)).not.toBeNull();
    await server.runtime.dispatch(toggleRightPanel, server.sessionId());
    expect(diffOf(panels().Right)).toBeNull();
    expect(launcherShown(panels().Right)).toBe(false);
  });

  it("runs the panel shortcuts on the shown thread's session, toggling details by fit", async () => {
    let refreshes = 0;
    const server = await connect({ commands: { refreshVcsStatus: () => void refreshes++ } });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
        threads: [],
      },
    } as unknown as IWireShellItem);
    await server.open();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const shown = () => server.runtime.select(panelShortcuts, server.environment());
    const run = async (command: KeybindingCommand) => {
      const applied = runPanelShortcut(command, shown(), (action, target, ...args) =>
        server.runtime.dispatch(action, target as never, ...args),
      );
      await settled();
      return applied;
    };
    const panels = () => server.session().Panels;
    expect(shown()?.SessionId).toBe(server.sessionId());

    expect(await run("rightPanel.toggle")).toBe(true);
    expect(launcherShown(panels().Right)).toBe(true);
    expect(await run("diff.toggle")).toBe(false);

    expect(refreshes).toBe(1);
    expect(await run("threadPanel.toggle")).toBe(true);
    expect(panels().Details).toMatchObject({ Popover: true });
    expect(server.environment().Local.Preferences.DetailsOpen).toBe(true);
    expect(refreshes).toBe(2);
    await server.runtime.dispatch(fitDetails, server.sessionId(), true);
    expect(await run("threadPanel.toggle")).toBe(true);
    expect(panels().Details).toMatchObject({ Popover: true });
    expect(server.environment().Local.Preferences.DetailsOpen).toBe(false);
    expect(refreshes).toBe(2);
    await server.runtime.dispatch(closeDetailsPopover, server.sessionId());
    await server.runtime.dispatch(fitDetails, server.sessionId(), false);
    expect(await run("threadPanel.toggle")).toBe(true);
    expect(refreshes).toBe(3);

    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "general" });
    expect(shown()).toBeNull();
    expect(await run("rightPanel.toggle")).toBe(false);
    expect(launcherShown(panels().Right)).toBe(true);
  });

  it("pins the details card for every thread on this device, across a reload", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), "a");
    await server.runtime.dispatch(fitDetails, server.sessionId("a"), true);
    await server.runtime.dispatch(toggleDetails, server.sessionId("a"));
    await settled();
    expect(server.device.Preferences.DetailsOpen).toBe(false);
    await server.runtime.dispatch(selectThread, server.envId(), "b");
    await server.runtime.dispatch(fitDetails, server.sessionId("b"), true);
    expect(server.runtime.select(detailsOpen, server.session("b"))).toBe(false);
    await server.runtime.dispatch(toggleDetails, server.sessionId("b"));
    await settled();
    expect(server.runtime.select(detailsOpen, server.session("a"))).toBe(true);
    await server.runtime.dispatch(toggleDetails, server.sessionId("b"));
    await settled();

    const reloaded = await connect({ preferences: server.device.Preferences });
    expect(reloaded.environment().Local.Preferences.DetailsOpen).toBe(false);
    await reloaded.runtime.dispatch(selectThread, reloaded.envId(), "a");
    expect(reloaded.runtime.select(detailsOpen, reloaded.session("a"))).toBe(false);
  });

  it("takes a file change's counts from its run's checkpoint when the item has none", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(withCheckpoints());
    expect(fileChangeCounts(server.thread(), fileChange)).toEqual({ additions: 1, deletions: 0 });
    expect(diffTurnOf(server.thread(), fileChange)).toBe(1);
    expect(
      fileChangeCounts(server.thread(), { ...fileChange, fileName: "C:\\work\\other.txt" }),
    ).toBeNull();
    expect(fileChangeCounts(server.thread(), { ...fileChange, additions: 4 })).toEqual({
      additions: 4,
      deletions: 0,
    });
  });

  it("offers only a ready checkpoint of a completed run, as the server serves", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(withCheckpoints());
    expect(latestDiffTurn(server.thread())).toBe(2);
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("run-2", 2, "interrupted")),
    } as IWireThreadItem);
    expect(latestDiffTurn(server.thread())).toBe(1);
    const stopped = { ...fileChange, runId: "run-2" } as typeof fileChange;
    expect(diffTurnOf(server.thread(), stopped)).toBeNull();
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("checkpoint.captured", { ...checkpoint(1, "run-1"), status: "failed" }),
    } as IWireThreadItem);
    expect(latestDiffTurn(server.thread())).toBeNull();
    // A run older than the loaded history window isn't held, so nothing says it stopped.
    await server.sendThread({
      kind: "event",
      sequence: 4,
      event: event("checkpoint.captured", checkpoint(3, "run-outside-window")),
    } as IWireThreadItem);
    expect(diffTurns(server.thread()).map((turn) => turn.TurnCount)).toEqual([3]);
  });
});
