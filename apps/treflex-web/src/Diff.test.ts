import { createTestRuntime, type Entity, fireResource, settled, implementation } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { followDiffStatus, type IDiffPanel, type IDiffScope, repositoryFileTarget } from "./Diff";
import { branchDiffEffect } from "./Infrastructure/sourceControlEffects";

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
