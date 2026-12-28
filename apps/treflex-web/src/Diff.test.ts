import { CHECKPOINT_DIFF_TRUNCATED_MARKER, type KeybindingCommand } from "@t3tools/contracts";
import {
  createTestRuntime,
  type Entity,
  fireResource,
  guids,
  implementation,
  settled,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  followDiffStatus,
  type IDiffPanel,
  type IDiffScope,
  type IFileChange,
  loadPatches,
  readFileContents,
  repositoryFileTarget,
  retryPatch,
} from "./Diff";
import { newThread, openToolDiff, panelShortcuts, selectThread } from "./Environment";
import type { IThreadDiff, ITurnItemRequest } from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";
import {
  branchDiffEffect,
  filePatchesEffect,
  type IBranchDiff,
  type IDiffFile,
  type IReachedRepositories,
  type IReadPatch,
} from "./Infrastructure/sourceControlEffects";
import type { IWireShellItem, IWireThreadItem, IWireTurnItem } from "./Infrastructure/wire";
import { chooseWorktree } from "./newThreadWorkspace";
import {
  diffTurnOf,
  diffTurns,
  fileChangeCounts,
  folderIsRepository,
  gitRepositories,
  latestDiffTurn,
} from "./OpenThread";
import { diffOf, shownSurface } from "./RightPanel";
import { openView } from "./Settings";
import { runPanelShortcut } from "./shortcuts";
import {
  chooseDiffScope,
  closeDetailsPopover,
  compareDiffWith,
  detailsOpen,
  diffGitRepositories,
  diffLoading,
  diffRepositoriesError,
  fitDetails,
  followWorkspace,
  openDiff,
  openDiffCommit,
  refreshDiff,
  selectDiffGitRepository,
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

const NO_CHANGES: IBranchDiff = { Diff: "", HeadRef: null, BaseRef: null, Truncated: false };

type IBranchAsk = Parameters<typeof branchDiffEffect>[0];
type IPatchesAsk = Parameters<typeof filePatchesEffect>[0];

function panel(
  scope: IDiffScope,
  answers: {
    branch?: (ask: IBranchAsk) => IBranchDiff | Promise<IBranchDiff>;
    patches?: (ask: IPatchesAsk) => IReadPatch[] | Promise<IReadPatch[]>;
  } = {},
) {
  const asked: string[] = [];
  const clock = { Now: 0 };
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
        Patches: {},
        ReadAt: 0,
        Stale: false,
      },
    },
    {
      implementations: [
        guids(),
        implementation(clockNowEffect, () => clock.Now),
        implementation(branchDiffEffect, (effect) => {
          asked.push(`${effect.Source} ${effect.Cwd}`);
          return answers.branch?.(effect) ?? NO_CHANGES;
        }),
        implementation(filePatchesEffect, (effect) => answers.patches?.(effect) ?? []),
      ],
    },
  );
  const status = (workingTree: string, branchChanges: string) =>
    fireResource(runtime, runtime.state.Panel, "Diff/Status", {
      WorkingTree: workingTree,
      BranchChanges: branchChanges,
      IsRepo: true,
      RefName: "feature",
    });
  const comeBack = () => fireResource(runtime, runtime.state.Panel, "Diff/Return", {});
  const follow = () => runtime.dispatch(followDiffStatus, runtime.state.Panel, "env-1", "/repo");
  return { runtime, asked, status, clock, comeBack, follow };
}

const changed = (path: string, fingerprint = "1", extra: Partial<IDiffFile> = {}): IDiffFile => ({
  Path: path,
  PreviousPath: null,
  ChangeType: "change",
  Additions: 1,
  Deletions: 0,
  Fingerprint: fingerprint,
  ...extra,
});
const listing = (files: IDiffFile[], extra: Partial<IBranchDiff> = {}): IBranchDiff => ({
  ...NO_CHANGES,
  Files: files,
  ...extra,
});
const patchOf = (file: IDiffFile): IReadPatch => ({
  Path: file.Path,
  Diff: `patch ${file.Path} ${file.Fingerprint}`,
  Truncated: false,
  Fingerprint: file.Fingerprint,
});

/** Holds each read until the test answers it. */
function heldReads() {
  const reads: { Ask: IPatchesAsk; Answer: (patches: IReadPatch[]) => void }[] = [];
  return {
    reads,
    patches: (ask: IPatchesAsk) =>
      new Promise<IReadPatch[]>((resolve) => reads.push({ Ask: ask, Answer: resolve })),
  };
}

/** An open thread of a project whose folder is a repository. */
async function openThread(
  commands: NonNullable<NonNullable<Parameters<typeof connect>[0]>["commands"]>,
  project: object = {},
) {
  const server = await connect({ commands });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo", ...project }],
      threads: [],
    },
  } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  return server;
}

describe("a Git scope's file list", () => {
  it("shows the tracked files first, then every file in number order", async () => {
    const asks: IBranchAsk[] = [];
    let answer: (diff: IBranchDiff) => void = () => undefined;
    const full = new Promise<IBranchDiff>((resolve) => {
      answer = resolve;
    });
    const { runtime, follow } = panel("unstaged", {
      branch: (ask) => {
        asks.push(ask);
        return ask.TrackedOnly
          ? listing([changed("a10"), changed("a2")], { Incomplete: true, CompletionToken: "t" })
          : full;
      },
      patches: (ask) => ask.Files.map(patchOf),
    });
    await follow();
    await settled();
    expect(runtime.state.Panel).toMatchObject({ Text: "", Incomplete: true });
    expect(runtime.state.Panel.Files?.map((file) => file.Path)).toEqual(["a2", "a10"]);
    answer(listing([changed("a10"), changed("a3"), changed("a2")]));
    await settled();
    expect(runtime.state.Panel.Files?.map((file) => file.Path)).toEqual(["a2", "a3", "a10"]);
    expect(runtime.state.Panel.Incomplete).toBeUndefined();
    expect(asks.map((ask) => [ask.TrackedOnly, ask.CompletionToken])).toEqual([
      [true, undefined],
      [undefined, "t"],
    ]);
  });

  it("reads the first files of a long list, then each file once it's asked for", async () => {
    const files = Array.from({ length: 200 }, (_, index) => changed(`f${index}`));
    const read: string[][] = [];
    const { runtime, follow } = panel("branch", {
      branch: () => listing(files),
      patches: (ask) => {
        read.push(ask.Files.map((file) => file.Path));
        return ask.Files.map(patchOf);
      },
    });
    await follow();
    await settled();
    expect(read).toEqual([["f0", "f1", "f2", "f3"]]);
    await runtime.dispatch(loadPatches, runtime.state.Panel, ["f3", "f90", "f91"]);
    await settled();
    expect(read[1]).toEqual(["f90", "f91"]);
    expect(runtime.state.Panel.Patches["f90"]).toMatchObject({
      State: "read",
      Diff: "patch f90 1",
    });
  });

  it("reads a renamed file apart from the rest, and keeps a failed file's retry", async () => {
    const read: string[][] = [];
    let fails = true;
    const { runtime, follow } = panel("branch", {
      branch: () =>
        listing([changed("a"), changed("b", "1", { PreviousPath: "old" }), changed("c")]),
      patches: (ask) => {
        read.push(ask.Files.map((file) => file.Path));
        return ask.Files.filter((file) => !fails || file.Path !== "c").map(patchOf);
      },
    });
    await follow();
    await settled();
    expect(read).toEqual([["a", "c"], ["b"]]);
    expect(runtime.state.Panel.Patches["a"]?.State).toBe("read");
    expect(runtime.state.Panel.Patches["c"]?.State).toBe("failed");
    fails = false;
    await runtime.dispatch(retryPatch, runtime.state.Panel, "c");
    await settled();
    expect(read[2]).toEqual(["c"]);
    expect(runtime.state.Panel.Patches["c"]?.State).toBe("read");
  });

  it("rereads only the files whose content moved, and drops the ones that went", async () => {
    let files = [changed("a"), changed("b"), changed("c")];
    const read: string[][] = [];
    const { runtime, follow, status } = panel("unstaged", {
      branch: () => listing(files),
      patches: (ask) => {
        read.push(ask.Files.map((file) => file.Path));
        return ask.Files.map(patchOf);
      },
    });
    await follow();
    await status("tree-1", "branch-1");
    await settled();
    files = [changed("a"), changed("b", "2")];
    await status("tree-2", "branch-1");
    await settled();
    expect(read).toEqual([["a", "b", "c"], ["b"]]);
    expect(runtime.state.Panel.Patches["b"]?.Diff).toBe("patch b 2");
    expect(Object.keys(runtime.state.Panel.Patches)).toEqual(["a", "b"]);
  });

  it("reads a file again when it changed while its patch was on its way", async () => {
    let files = [changed("a")];
    const { reads, patches } = heldReads();
    const { runtime, follow, status } = panel("unstaged", {
      branch: () => listing(files),
      patches,
    });
    await follow();
    await status("tree-1", "branch-1");
    await settled();
    files = [changed("a", "2")];
    await status("tree-2", "branch-1");
    await settled();
    expect(reads).toHaveLength(1);
    reads[0]!.Answer([patchOf(changed("a"))]);
    await settled();
    expect(reads).toHaveLength(2);
    reads[1]!.Answer([patchOf(changed("a", "2"))]);
    await settled();
    expect(runtime.state.Panel.Patches["a"]).toMatchObject({ State: "read", Diff: "patch a 2" });
  });

  it("drops a patch that lands after the whitespace setting changed", async () => {
    const { reads, patches } = heldReads();
    const server = await openThread({
      branchDiff: () => listing([changed("a")]),
      filePatches: patches,
    });
    const shown = () => diffOf(server.session().Panels.Right);
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId());
    await settled();
    expect(reads.map((read) => read.Ask.IgnoreWhitespace)).toEqual([true, false]);
    reads[0]!.Answer([{ ...patchOf(changed("a")), Diff: "old" }]);
    await settled();
    expect(shown()?.Patches["a"]).toMatchObject({ State: "reading", Diff: null });
    reads[1]!.Answer([{ ...patchOf(changed("a")), Diff: "new" }]);
    await settled();
    expect(shown()?.Patches["a"]).toMatchObject({ State: "read", Diff: "new" });
  });

  it("shows a scope's last comparison at once when it's picked again", async () => {
    let answers = true;
    const read: string[][] = [];
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) =>
        answers
          ? listing([changed(ask.Source === "branch-range" ? "branch.ts" : "tree.ts")])
          : new Promise(() => undefined),
      filePatches: (ask: IPatchesAsk) => {
        read.push(ask.Files.map((file) => file.Path));
        return ask.Files.map(patchOf);
      },
    });
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "unstaged");
    await settled();
    answers = false;
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "branch");
    const shown = diffOf(server.session().Panels.Right);
    expect(shown?.Files?.map((file) => file.Path)).toEqual(["branch.ts"]);
    expect(shown?.Patches["branch.ts"]?.State).toBe("read");
    expect(read).toEqual([["branch.ts"], ["tree.ts"]]);
  });

  it("doesn't read a comparison again within five seconds, unless Git or the files moved since", async () => {
    const asks: string[] = [];
    const server = await openThread({
      branchChanges: (ask: { IgnoreWhitespace: boolean }) => ({
        Insertions: 1,
        Deletions: 0,
        BaseRef: "main",
        Compared: { IgnoreWhitespace: ask.IgnoreWhitespace, Diff: listing([changed("a")]) },
      }),
      branchDiff: (ask: IBranchAsk) => {
        asks.push(ask.Source);
        return listing([changed("a")]);
      },
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
    });
    const status = (revision: string) => ({
      WorkingTree: `tree ${revision}`,
      BranchChanges: revision,
      IsRepo: true,
      RefName: "feature",
    });
    const moveGit = (revision: string) =>
      fireResource(
        server.runtime,
        diffOf(server.session().Panels.Right)!,
        "Diff/Status",
        status(revision),
      );
    const choose = async (scope: "branch" | "unstaged") => {
      await server.runtime.dispatch(chooseDiffScope, server.sessionId(), scope);
      await settled();
      return asks.splice(0);
    };
    server.device.Now = 100_000;
    await fireResource(server.runtime, server.session().Details!, "Details/Status", status("1"));
    await server.runtime.dispatch(fitDetails, server.session(), true);
    await settled();
    server.device.Now += 4_000;
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    expect(asks).toEqual([]);

    await moveGit("1");
    await settled();
    expect(asks).toEqual([]);
    await moveGit("2");
    await settled();
    expect(asks.splice(0)).toEqual(["branch-range"]);

    expect(await choose("unstaged")).toEqual(["working-tree"]);
    server.device.Now += 4_000;
    expect(await choose("branch")).toEqual([]);
    await moveGit("3");
    await settled();
    expect(asks.splice(0)).toEqual(["branch-range"]);

    await choose("unstaged");
    server.device.Now += 5_000;
    expect(await choose("branch")).toEqual(["branch-range"]);

    await choose("unstaged");
    await server.runtime.dispatch(followWorkspace, server.sessionId());
    await settled();
    asks.length = 0;
    expect(await choose("branch")).toEqual(["branch-range"]);
  });

  it("reads an unsent draft's folder, and its worktree once the draft moves to one", async () => {
    const asked: string[] = [];
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) => {
        asked.push(ask.Cwd);
        return listing([changed(ask.Cwd)]);
      },
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
    });
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const id = server.environment().Local.SelectedThreadId!;
    const paths = () => diffOf(server.session(id).Panels.Right)!.Files?.map((file) => file.Path);
    await server.runtime.dispatch(openDiff, server.sessionId(id), "unstaged", null);
    await settled();
    expect(paths()).toEqual(["/repo"]);
    asked.length = 0;
    await server.runtime.dispatch(chooseWorktree, server.sessionId(id), "/trees/a", "a");
    await settled();
    expect(asked).toEqual(["/trees/a"]);
    expect(paths()).toEqual(["/trees/a"]);
  });

  it("lets go of what isn't on screen: kept comparisons with the thread, and large patches", async () => {
    let size = 10;
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) => listing([changed(ask.BaseRef ?? ask.Source)]),
      filePatches: (ask: IPatchesAsk) =>
        ask.Files.map((file) => ({ ...patchOf(file), Diff: "x".repeat(size) })),
    });
    const id = server.sessionId();
    const session = () => server.environment().Local.ThreadSessions[THREAD_ID]!;
    const patches = () => Object.keys(diffOf(session().Panels.Right)!.Patches);
    await server.runtime.dispatch(openDiff, id, "branch", null);
    await settled();
    for (const ref of ["a", "b", "c", "d", "e"]) {
      await server.runtime.dispatch(compareDiffWith, id, ref);
      await settled();
    }
    expect(Object.values(session().KeptDiffs!).map((kept) => kept.Diff.Files?.[0]?.Path)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(session().KeptDiffs).toBeUndefined();
    expect(patches()).toEqual(["e"]);

    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    size = 4_000_001;
    await server.runtime.dispatch(refreshDiff, id);
    await settled();
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(patches()).toEqual([]);
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await settled();
    expect(patches()).toEqual(["e"]);
  });

  it("hides whitespace by one choice for every thread, which a held diff takes up when shown", async () => {
    const asks: boolean[] = [];
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) => {
        asks.push(ask.IgnoreWhitespace);
        return listing([changed("a")]);
      },
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
    });
    const held = () =>
      diffOf(server.environment().Local.ThreadSessions[THREAD_ID]!.Panels.Right)?.IgnoreWhitespace;
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId("other"));
    await settled();
    expect(held()).toBe(true);
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await settled();
    expect(held()).toBe(false);
    expect(asks).toEqual([true, false]);
  });

  it("opens on the comparison the change counts were read from", async () => {
    const server = await openThread({
      branchDiff: () => new Promise(() => undefined),
      branchChanges: (ask: { IgnoreWhitespace: boolean }) => ({
        Insertions: 1,
        Deletions: 0,
        BaseRef: "main",
        Compared: { IgnoreWhitespace: ask.IgnoreWhitespace, Diff: listing([changed("a")]) },
      }),
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
    });
    await server.runtime.dispatch(fitDetails, server.session(), true);
    await settled();
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    const shown = () => diffOf(server.session().Panels.Right);
    expect(shown()?.Files?.map((file) => file.Path)).toEqual(["a"]);
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId());
    expect(shown()?.Files).toBeUndefined();
  });

  it("rereads every loaded patch from the Refresh button", async () => {
    let edit = 1;
    const server = await openThread({
      branchDiff: () => listing([changed("a")]),
      filePatches: (ask: IPatchesAsk) =>
        ask.Files.map((file) => ({ ...patchOf(file), Diff: `read ${edit}` })),
    });
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    edit = 2;
    await server.runtime.dispatch(refreshDiff, server.sessionId());
    await settled();
    expect(diffOf(server.session().Panels.Right)?.Patches["a"]?.Diff).toBe("read 2");
  });

  it("keeps a file's lines when its scope is left while they're read again", async () => {
    const { reads, patches } = heldReads();
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) =>
        listing(ask.Source === "branch-range" ? [changed("a")] : [], { Diff: "" }),
      filePatches: patches,
    });
    const shown = () => diffOf(server.session().Panels.Right)?.Patches["a"];
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    reads[0]!.Answer([patchOf(changed("a"))]);
    await settled();
    await server.runtime.dispatch(refreshDiff, server.sessionId());
    await settled();
    expect(reads).toHaveLength(2);
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "unstaged");
    await settled();
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "branch");
    await settled();
    expect(shown()).toMatchObject({ Diff: "patch a 1", State: "read" });
    expect(reads).toHaveLength(2);
  });

  it("rereads when the window comes back, at most every ten seconds", async () => {
    const { asked, clock, comeBack, follow } = panel("branch");
    await follow();
    await settled();
    clock.Now = 9_000;
    await comeBack();
    await settled();
    expect(asked).toHaveLength(1);
    clock.Now = 10_000;
    await comeBack();
    await settled();
    expect(asked).toHaveLength(2);
  });
});

describe("what a Git scope compares", () => {
  const shownIn = (server: Awaited<ReturnType<typeof openThread>>) =>
    diffOf(server.session().Panels.Right);

  it("shows a commit by its sha, and leaves it alone when Git moves", async () => {
    const asks: IBranchAsk[] = [];
    const reads: IPatchesAsk[] = [];
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) => {
        asks.push(ask);
        return listing([changed("a")], { BaseRef: "parent", CommitSubject: "Fixed it" });
      },
      filePatches: (ask: IPatchesAsk) => {
        reads.push(ask);
        return ask.Files.map(patchOf);
      },
    });
    await server.runtime.dispatch(openDiffCommit, server.sessionId(), "abc1234", "Listed");
    await settled();
    expect(shownIn(server)).toMatchObject({
      Scope: "commit",
      Commit: { Sha: "abc1234", Subject: "Fixed it" },
    });
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ Source: "commit", CommitSha: "abc1234" });
    // The base a commit answers with is its parent, not a branch to compare with.
    expect(reads[0]).toMatchObject({ Source: "commit", CommitSha: "abc1234", BaseRef: null });
    for (const tree of ["tree-1", "tree-2"])
      await fireResource(server.runtime, shownIn(server)!, "Diff/Status", {
        WorkingTree: tree,
        BranchChanges: tree,
        IsRepo: true,
        RefName: "feature",
      });
    await settled();
    expect(asks).toHaveLength(1);
  });

  it("keeps the branch picked to compare with across scopes, until it's put back", async () => {
    const asks: IBranchAsk[] = [];
    const server = await openThread({
      branchDiff: (ask: IBranchAsk) => {
        asks.push(ask);
        return listing([changed(ask.BaseRef ?? "automatic")], { BaseRef: ask.BaseRef ?? "main" });
      },
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
    });
    const paths = () => shownIn(server)?.Files?.map((file) => file.Path);
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    await server.runtime.dispatch(compareDiffWith, server.sessionId(), "release");
    await settled();
    expect(paths()).toEqual(["release"]);
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "unstaged");
    await settled();
    expect(asks.at(-1)?.BaseRef).toBeUndefined();
    await server.runtime.dispatch(chooseDiffScope, server.sessionId(), "branch");
    expect(paths()).toEqual(["release"]);
    await settled();
    expect(asks.at(-1)?.BaseRef).toBe("release");
    await server.runtime.dispatch(compareDiffWith, server.sessionId(), null);
    expect(paths()).toEqual(["automatic"]);
  });

  it("lists the project's tracked repositories, and drops a commit when another is picked", async () => {
    const asks: string[] = [];
    let answer: (found: IReachedRepositories) => void = () => undefined;
    const server = await openThread(
      {
        branchDiff: (ask: IBranchAsk) => {
          asks.push(`${ask.Source} ${ask.Cwd}`);
          return listing([changed("a")]);
        },
        filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
        reachedRepositories: () =>
          new Promise<IReachedRepositories>((resolve) => {
            answer = resolve;
          }),
      },
      { trackedFolders: ["/repo/api"] },
    );
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    // The folder itself isn't a repository, which only the answer tells.
    expect(asks).toEqual([]);
    const api = { RepositoryPath: "/repo/api", Name: "api", Cwd: "/repo/api" };
    const web = { RepositoryPath: "/repo/web", Name: "web", Cwd: "/repo/web" };
    answer({ Repositories: [api, web], FolderIsRepository: false });
    await settled();
    expect(asks).toEqual(["branch-range /repo/api"]);
    expect(server.runtime.select(diffGitRepositories, server.session())).toEqual({
      Repositories: [api, web],
      FolderIsRepository: false,
    });
    await server.runtime.dispatch(openDiffCommit, server.sessionId(), "abc1234", "Listed");
    await settled();
    await server.runtime.dispatch(selectDiffGitRepository, server.sessionId(), "/repo/web");
    await settled();
    expect(shownIn(server)).toMatchObject({ Scope: "branch", GitRepository: "/repo/web" });
    expect(shownIn(server)?.Commit).toBeUndefined();
    expect(asks.slice(1)).toEqual(["commit /repo/api", "branch-range /repo/web"]);
  });

  it("reads the thread's folder when the repositories can't be listed, and lists them on a refresh", async () => {
    const asks: string[] = [];
    let refused = true;
    const server = await openThread(
      {
        branchDiff: (ask: IBranchAsk) => {
          asks.push(ask.Cwd);
          return listing([changed("a")]);
        },
        filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
        reachedRepositories: () => {
          if (refused) throw serverFailure("refused");
          const web = { RepositoryPath: "/repo/web", Name: "web", Cwd: "/repo/web" };
          return { Repositories: [web], FolderIsRepository: true };
        },
      },
      { trackedFolders: ["/repo/web"] },
    );
    const error = () => server.runtime.select(diffRepositoriesError, server.session());
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    expect(asks).toEqual(["/repo"]);
    expect(error()).toBe("refused");
    refused = false;
    await server.runtime.dispatch(refreshDiff, server.sessionId());
    await settled();
    expect(error()).toBeNull();
    expect(
      server.runtime
        .select(diffGitRepositories, server.session())
        .Repositories.map((held) => held.Name),
    ).toEqual(["web"]);
  });
});

describe("a tool call's edit", () => {
  const edit = (status: string, updatedAt: string, diffStr = "") =>
    ({
      ...commandItem("edit", "run-1", 1),
      type: "file_change",
      fileName: "a.ts",
      status,
      updatedAt,
      diffStr,
    }) as unknown as IFileChange;
  const FIRST = "2026-01-01T00:00:01.000Z";
  const LATER = "2026-01-01T00:00:02.000Z";

  async function opened() {
    /** What the server answers with; undefined fails the read. */
    const held = { item: edit("running", FIRST) as IFileChange | null | undefined };
    const asked: string[] = [];
    const server = await openThread({
      turnItem: (ask: ITurnItemRequest) => {
        asked.push(`${ask.ThreadId} ${ask.ItemId}`);
        if (held.item === undefined) throw serverFailure("socket closed");
        return held.item;
      },
      branchDiff: () => listing([]),
    });
    let sequence = 1;
    const send = async (type: Parameters<typeof event>[0], payload: unknown) => {
      sequence += 1;
      await server.sendThread({
        kind: "event",
        sequence,
        event: event(type, payload),
      } as IWireThreadItem);
      await settled();
    };
    await send("run.created", run("run-1", 1, "running"));
    await send("turn-item.updated", edit("running", FIRST));
    await server.runtime.dispatch(openToolDiff, server.envId(), THREAD_ID, "edit");
    await settled();
    return { server, held, asked, send, shown: () => diffOf(server.session().Panels.Right) };
  }

  it("is read whole, and again once the call finishes, but not for a whitespace change", async () => {
    const { server, held, asked, send, shown } = await opened();
    expect(shown()).toMatchObject({ Scope: "tool-call", ToolCall: { status: "running" } });
    expect(asked).toEqual([`${THREAD_ID} edit`]);
    held.item = edit("completed", LATER, "patch");
    await send("turn-item.updated", edit("completed", LATER));
    expect(shown()?.ToolCall).toMatchObject({ status: "completed", diffStr: "patch" });
    await send("turn-item.updated", commandItem("other", "run-1", 2));
    await server.runtime.dispatch(toggleDiffWhitespace, server.sessionId());
    await settled();
    expect(shown()).toMatchObject({ IgnoreWhitespace: false, ToolCall: { diffStr: "patch" } });
    expect(asked).toHaveLength(2);
  });

  it("gives way to the branch's changes when its turn is rolled back", async () => {
    const { send, shown } = await opened();
    await send("run.updated", run("run-1", 1, "rolled_back"));
    expect(shown()?.Scope).toBe("branch");
  });

  it("is read again once the server is back, and says so when it's gone", async () => {
    const { server, held, shown } = await opened();
    held.item = undefined;
    await server.runtime.dispatch(refreshDiff, server.sessionId());
    await settled();
    expect(shown()?.Error).toBe("socket closed");
    held.item = null;
    await fireResource(server.runtime, server.envId(), "Activity/Connected", {} as never);
    await settled();
    expect(shown()?.Error).toBeUndefined();
    expect(shown()?.ToolCall).toBeNull();
  });
});

describe("a file read whole", () => {
  const file = { ChangeType: "rename-changed", OldPath: "old.ts", NewPath: "new.ts" } as const;

  it("comes from the comparison on screen, and answers with the server's own error", async () => {
    const asks: object[] = [];
    let fails = false;
    const server = await openThread({
      branchDiff: () => listing([changed("new.ts")], { BaseRef: "main", HeadRef: "feature" }),
      filePatches: (ask: IPatchesAsk) => ask.Files.map(patchOf),
      diffFileContents: (ask: object) => {
        asks.push(ask);
        if (fails) throw serverFailure("too large");
        return { Old: "a", New: "b" };
      },
      threadDiff: () => ({ Diff: "", Repositories: [] }),
    });
    const read = () =>
      server.runtime.dispatch(readFileContents, diffOf(server.session().Panels.Right)!, file);
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    expect(await read()).toEqual({ Old: "a", New: "b" });
    expect(asks).toEqual([
      expect.objectContaining({
        Cwd: "/repo",
        Source: "branch-range",
        BaseRef: "main",
        HeadRef: "feature",
        ...file,
      }),
    ]);
    fails = true;
    expect(await read()).toEqual({ Error: "too large" });
    await server.runtime.dispatch(openDiff, server.sessionId(), "turn", 1);
    expect(await read()).toHaveProperty("Error");
    expect(asks).toHaveLength(2);
  });
});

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
    await server.closeFront();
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
    await server.closeFront();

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
    await server.closeFront();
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
      await server.closeFront();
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

  it("diffs the branch in the thread's checkout, and the right panel toggle hides it", async () => {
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
    expect(panels().Right).toMatchObject({ Open: true, FrontId: null });
    await server.runtime.dispatch(openDiff, server.sessionId(), "branch", null);
    await settled();
    expect(asked).toEqual(["/repo"]);
    expect(diffOf(panels().Right)).toMatchObject({
      Scope: "branch",
      Text: "branch patch",
      BaseRef: "origin/main",
    });
    await server.runtime.dispatch(toggleRightPanel, server.sessionId());
    expect(shownSurface(panels().Right)).toBeNull();
    expect(diffOf(panels().Right)).toMatchObject({ Text: "branch patch" });
  });

  it("runs the panel shortcuts on the shown thread's session, toggling details by fit", async () => {
    let refreshes = 0;
    const server = await connect({
      commands: { refreshVcsStatus: () => void refreshes++, branchDiff: () => NO_CHANGES },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo", scripts: [] }],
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
    expect(panels().Right.Open).toBe(true);
    expect(await run("diff.toggle")).toBe(true);
    expect(diffOf(panels().Right)).toMatchObject({ Scope: "branch" });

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
    expect(panels().Right.Open).toBe(true);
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
