import { createTestRuntime, type IEntity, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { DiffReceiver, followDiffStatus, type IDiffPanel, type IDiffScope } from "./Diff";

interface ITestRoot extends IEntity {
  Panel: IDiffPanel;
}

function panel(scope: IDiffScope) {
  const asked: string[] = [];
  const runtime = createTestRuntime<ITestRoot>(
    {
      $Id: "Root",
      Panel: {
        $Id: "Panel",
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
      branchDiff: (effect: { Source: string; Cwd: string }) => {
        asked.push(`${effect.Source} ${effect.Cwd}`);
        return { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };
      },
    },
  );
  const status = (workingTree: string, branchChanges: string) =>
    runtime.dispatch(
      DiffReceiver.handle,
      "Panel",
      { Type: "Diff/Status", WorkingTree: workingTree, BranchChanges: branchChanges } as never,
      { publisher: { Id: "Panel" } },
    );
  return { runtime, asked, status };
}

describe("the diff's Git status", () => {
  it("rereads the branch's changes when its status moves, as a commit or checkout outside a turn does", async () => {
    const { runtime, asked, status } = panel("branch");
    await runtime.dispatch(followDiffStatus, "Panel", "env-1", "/repo");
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
    await runtime.dispatch(followDiffStatus, "Panel", "env-1", "/repo");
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
    await runtime.dispatch(followDiffStatus, "Panel", "env-1", "/repo");
    await status("tree-1", "branch-1");
    await runtime.dispatch(followDiffStatus, "Panel", "env-1", "/repo/nested");
    await status("tree-9", "branch-9");
    await settled();
    expect(asked).toEqual(["branch-range /repo", "branch-range /repo/nested"]);
  });
});
