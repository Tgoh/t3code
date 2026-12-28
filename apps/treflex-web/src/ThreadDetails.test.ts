import type { VcsStatusResult } from "@t3tools/contracts";
import { children, createComponent, createRenderEffect, createRoot, flush } from "solid-js";
import {
  createTestRuntime,
  fireResource,
  guids,
  type ActionGenerator,
  type Entity,
  inFlight,
  type SelectorGenerator,
  registerDataSource,
  settled,
  implementation,
  action,
} from "treflex";
import { TreflexProvider, useProvider } from "treflex-solid";
import { describe, expect, it } from "vite-plus/test";

import {
  chooseDefaultBranch,
  clearCommit,
  commitExcluded,
  commitFromDialog,
  defaultBranchConfirm,
  getDefaultGitWork,
  type IActionContext,
  type IDefaultBranchChoice,
  type IGitWork,
  pull,
  runGitAction,
  setCommitMessage,
  toggleCommitFile,
} from "./GitWork";
import type {
  IBranchPage,
  IBranchRef,
  IGitActionOutcome,
  IGitActionResult,
  IGitActionRequest,
} from "./Infrastructure/sourceControlEffects";
import type { IToastRequest } from "./Infrastructure/toasts";
import type { ICheckout } from "./checkout";
import {
  BranchList,
  changesTotals,
  createBranch,
  getDefaultBranchList,
  getDefaultThreadDetails,
  initGit,
  type IThreadDetails,
  loadChanges,
  selectBranch,
  useBranchList,
} from "./ThreadDetails";
import { fitDetails, type IReplica, toggleDetails } from "./ThreadSession";
import { detailsLayout } from "./threadDetailsLayout";
import { serverFailure } from "./Infrastructure/serverError";
import { shortcutAction, surfaceActions } from "./surfaces";
import {
  gitActionEffect,
  holdsBranchEffect,
  listBranchesEffect,
  refreshVcsStatusEffect,
  switchBranchEffect,
} from "./Infrastructure/sourceControlEffects";
import { threadCommandEffect } from "./Infrastructure/commandEffects";
import { toastEffect } from "./Infrastructure/toasts";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect, inFlightOf } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";

const CHECKOUT: ICheckout = {
  EnvironmentId: "env-1",
  ThreadId: "thread-1",
  ProjectId: "project-1",
  Cwd: "G:\\Sorted\\Test\\repo",
  ProjectRoot: "G:\\Sorted\\Test\\repo",
  WorktreePath: null,
  IsDraft: false,
};

const ON_MAIN: IActionContext = {
  RefName: "main",
  IsDefaultRef: true,
  HasWorkingTreeChanges: true,
  ChangeRequest: "PR",
};
const ON_FEATURE: IActionContext = { ...ON_MAIN, RefName: "feature", IsDefaultRef: false };

const OUTCOME: IGitActionOutcome = {
  Title: "Pushed",
  Description: "feature to origin",
  Branch: null,
  PrUrl: null,
  PrCreated: false,
  CommitCreated: false,
};

interface ITestRoot extends Entity<ITestRoot> {
  Replica: IReplica;
  Details: IThreadDetails;
  Git: IGitWork;
}

const registerReplica = action(function* registerReplica(draft: ITestRoot): ActionGenerator {
  yield* registerDataSource(draft, "Replica", draft.Replica);
});

async function details(
  outcome: () => IGitActionResult = () => OUTCOME,
  {
    holdsBranch = true,
    runs = {},
    switchBranch = (name) => name,
  }: { holdsBranch?: boolean; runs?: object; switchBranch?: (name: string) => string } = {},
) {
  const actions: IGitActionRequest[] = [];
  const commands: unknown[] = [];
  const switches: unknown[] = [];
  const toasts: IToastRequest[] = [];
  const { EnvironmentId, ThreadId, ProjectId, ProjectRoot, Cwd } = CHECKOUT;
  const runtime = createTestRuntime<ITestRoot>(
    {
      $Id: "Root",
      Replica: {
        $Id: "Replica",
        Shell: { Projects: { [ProjectId]: { workspaceRoot: ProjectRoot } } },
        OpenThreads: {
          [ThreadId]: { Thread: { projectId: ProjectId, worktreePath: null }, Runs: runs },
        },
      } as never,
      Details: { $Id: "Details", ...getDefaultThreadDetails(EnvironmentId, ThreadId, Cwd) },
      Git: { $Id: "Git", ...getDefaultGitWork(EnvironmentId, ThreadId) },
    },
    {
      implementations: [
        guids("id"),
        implementation(gitActionEffect, (effect: IGitActionRequest) => {
          actions.push(effect);
          return outcome();
        }),
        implementation(threadCommandEffect, (effect: { Command: unknown }) => {
          commands.push(effect.Command);
        }),
        implementation(switchBranchEffect, (effect: { RefName: string; Create: boolean }) => {
          switches.push([effect.RefName, effect.Create]);
          return switchBranch(effect.RefName);
        }),
        implementation(refreshVcsStatusEffect, () => {}),
        implementation(holdsBranchEffect, () => holdsBranch),
        implementation(
          toastEffect,
          ({ $Type: _type, ...request }: IToastRequest & { $Type: string }) => {
            toasts.push(request);
          },
        ),
      ],
    },
  );
  await runtime.dispatch(registerReplica, runtime.state);
  return { runtime, actions, commands, switches, toasts };
}

const ask = (
  action: "push" | "commit" | "commit_push",
  featureBranch = false,
  expectedBranch: string | null = null,
) => ({
  Action: action,
  CommitMessage: null,
  FilePaths: null,
  FeatureBranch: featureBranch,
  ExpectedBranch: expectedBranch,
});

describe("runGitAction", () => {
  const confirm = (runtime: Awaited<ReturnType<typeof details>>["runtime"]) =>
    runtime.select(defaultBranchConfirm, runtime.state.Git);
  const busy = (runtime: Awaited<ReturnType<typeof details>>["runtime"]) =>
    runtime.select(function* (draft: IGitWork): SelectorGenerator<boolean> {
      return yield* inFlight(runGitAction, draft);
    }, runtime.state.Git);
  const choose = (
    runtime: Awaited<ReturnType<typeof details>>["runtime"],
    choice?: IDefaultBranchChoice,
  ) => runtime.dispatch(chooseDefaultBranch, runtime.state.Git, confirm(runtime)!.id, choice);

  it("asks before a push from the default branch, busy until the answer", async () => {
    const { runtime, actions } = await details();
    const running = runtime.dispatch(runGitAction, runtime.state.Git, ask("commit_push"), ON_MAIN);
    await settled();
    expect(actions).toEqual([]);
    expect(confirm(runtime)?.request).toEqual({
      Action: "commit_push",
      Branch: "main",
      IncludesCommit: true,
    });
    expect(busy(runtime)).toBe(true);
    await choose(runtime, "continue");
    await running;
    expect(confirm(runtime)).toBeNull();
    expect(busy(runtime)).toBe(false);
    expect(actions.map((held) => [held.Action, held.FeatureBranch, held.ExpectedBranch])).toEqual([
      ["commit_push", false, "main"],
    ]);
  });

  it("moves a confirmed action to a feature branch, or drops it on abort", async () => {
    const { runtime, actions } = await details();
    const aborted = runtime.dispatch(runGitAction, runtime.state.Git, ask("push"), ON_MAIN);
    await settled();
    await choose(runtime);
    await aborted;
    expect(confirm(runtime)).toBeNull();
    expect(busy(runtime)).toBe(false);
    expect(actions).toEqual([]);
    const moved = runtime.dispatch(runGitAction, runtime.state.Git, ask("push"), ON_MAIN);
    await settled();
    await choose(runtime, "featureBranch");
    await moved;
    expect(actions.map((held) => [held.Action, held.FeatureBranch, held.ExpectedBranch])).toEqual([
      ["push", true, "main"],
    ]);
  });

  it("runs a commit, and anything off the default branch, at once", async () => {
    const { runtime, actions } = await details();
    await runtime.dispatch(runGitAction, runtime.state.Git, ask("commit", false, "main"), ON_MAIN);
    await runtime.dispatch(runGitAction, runtime.state.Git, ask("push"), ON_FEATURE);
    expect(confirm(runtime)).toBeNull();
    expect(
      actions.map((held) => [held.Action, held.ThreadId, held.Cwd, held.ExpectedBranch]),
    ).toEqual([
      ["commit", "thread-1", CHECKOUT.Cwd, "main"],
      ["push", "thread-1", CHECKOUT.Cwd, null],
    ]);
    expect(runtime.state.Git.Notice).toMatchObject({ Title: "Pushed" });
  });

  it("moves the thread to a branch the action created, and names a created PR", async () => {
    const { runtime, commands } = await details(() => ({
      ...OUTCOME,
      Branch: "t3/feature",
      PrCreated: true,
      PrUrl: "https://example.invalid/pr/1",
    }));
    await runtime.dispatch(runGitAction, runtime.state.Git, ask("commit", true), ON_MAIN);
    expect(commands).toEqual([{ Kind: "branch", Branch: "t3/feature" }]);
    expect(runtime.state.Git.Notice).toMatchObject({
      Title: "Created PR",
      Description: null,
      Url: "https://example.invalid/pr/1",
    });
  });

  it("shows a failure as a toast on this thread that stays until dismissed", async () => {
    const { runtime, toasts } = await details(() => {
      throw serverFailure("nothing to commit");
    });
    await runtime.dispatch(runGitAction, runtime.state.Git, ask("commit"), ON_FEATURE);
    expect(runtime.state.Git.Notice).toBeNull();
    expect(toasts).toEqual([
      {
        Kind: "error",
        Title: "Action failed",
        Description: "nothing to commit",
        Thread: { EnvironmentId: "env-1", ThreadId: "thread-1" },
        Sticky: true,
      },
    ]);
  });
});

describe("the commit dialog's selection", () => {
  const FILES = ["a.ts", "b.ts"];
  const excluded = (runtime: Awaited<ReturnType<typeof details>>["runtime"], refName: string) =>
    commitExcluded(runtime.state.Git.Commit, refName);

  it("survives a failed commit and clears once a commit is created", async () => {
    let fail = true;
    const { runtime, actions, toasts } = await details(() => {
      if (fail) throw serverFailure("hook failed");
      return { ...OUTCOME, CommitCreated: true };
    });
    await runtime.dispatch(setCommitMessage, runtime.state.Git, "Fix it");
    await runtime.dispatch(toggleCommitFile, runtime.state.Git, "b.ts", "feature");
    await runtime.dispatch(commitFromDialog, runtime.state.Git, false, FILES, ON_FEATURE);
    expect(actions.map((held) => [held.CommitMessage, held.FilePaths])).toEqual([
      ["Fix it", ["a.ts"]],
    ]);
    expect(toasts.map((held) => held.Description)).toEqual(["hook failed"]);
    expect(runtime.state.Git.Commit.Message).toBe("Fix it");
    expect(excluded(runtime, "feature")).toEqual(["b.ts"]);

    fail = false;
    await runtime.dispatch(commitFromDialog, runtime.state.Git, false, FILES, ON_FEATURE);
    expect(runtime.state.Git.Commit.Message).toBe("");
    expect(excluded(runtime, "feature")).toEqual([]);
  });

  it("keeps a message typed while the commit ran, over the one it sent", async () => {
    let fail = () => {};
    const { runtime } = await details(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(serverFailure("hook failed"));
        }) as never,
    );
    await runtime.dispatch(setCommitMessage, runtime.state.Git, "First");
    const running = runtime.dispatch(commitFromDialog, runtime.state.Git, false, FILES, ON_FEATURE);
    await settled();
    expect(runtime.state.Git.Commit.Message).toBe("");
    await runtime.dispatch(setCommitMessage, runtime.state.Git, "Second");
    fail();
    await running;
    expect(runtime.state.Git.Commit.Message).toBe("Second");
  });

  it("lapses when the checkout leaves its branch, unless onto the one a failed commit created", async () => {
    const { runtime, actions } = await details(() => ({
      Failed: "hook failed",
      CreatedBranch: "t3/new",
    }));
    await runtime.dispatch(toggleCommitFile, runtime.state.Git, "b.ts", "feature");
    expect(excluded(runtime, "other")).toEqual([]);
    await runtime.dispatch(commitFromDialog, runtime.state.Git, true, FILES, ON_FEATURE);
    expect(actions.map((held) => [held.FeatureBranch, held.ExpectedBranch])).toEqual([
      [true, "feature"],
    ]);
    expect(excluded(runtime, "t3/new")).toEqual(["b.ts"]);
    expect(excluded(runtime, "feature")).toEqual([]);
  });

  it("commits every file when each listed one is selected, whatever else is excluded", async () => {
    const { runtime, actions } = await details();
    await runtime.dispatch(toggleCommitFile, runtime.state.Git, "gone.ts", "feature");
    await runtime.dispatch(commitFromDialog, runtime.state.Git, false, FILES, ON_FEATURE);
    expect(actions.map((held) => held.FilePaths)).toEqual([null]);
  });

  it("says nothing of an action the person stopped, and follows a branch it left behind", async () => {
    const { runtime, commands, toasts } = await details(() => ({
      Cancelled: true,
      Branch: "t3/new",
    }));
    await runtime.dispatch(setCommitMessage, runtime.state.Git, "Fix it");
    await runtime.dispatch(commitFromDialog, runtime.state.Git, true, FILES, ON_FEATURE);
    expect([runtime.state.Git.Notice, toasts]).toEqual([null, []]);
    expect(commands).toEqual([{ Kind: "branch", Branch: "t3/new" }]);
    expect(runtime.state.Git.Commit.Message).toBe("Fix it");
  });

  it("clears on cancel", async () => {
    const { runtime } = await details();
    await runtime.dispatch(setCommitMessage, runtime.state.Git, "Fix it");
    await runtime.dispatch(toggleCommitFile, runtime.state.Git, "b.ts", "feature");
    await runtime.dispatch(clearCommit, runtime.state.Git);
    expect(runtime.state.Git.Commit.Message).toBe("");
    expect(excluded(runtime, "feature")).toEqual([]);
  });
});

describe("the branch picker's list", () => {
  const MAIN: IBranchRef = {
    Name: "main",
    IsRemote: false,
    Current: true,
    IsDefault: true,
    WorktreePath: null,
  };

  const page = (Refs: IBranchRef[], NextCursor: number | null = null): IBranchPage => ({
    Refs,
    NextCursor,
    Total: 3,
  });

  interface IListed {
    Cwd: string;
    Query: string;
    Cursor?: number;
    Refresh?: true;
  }

  function picker(listBranches: (effect: IListed) => IBranchPage | Promise<IBranchPage>) {
    const queries: IListed[] = [];
    const runtime = createTestRuntime<Entity>(
      { $Id: "Root" },
      {
        implementations: [
          implementation(
            listBranchesEffect,
            ({ Cwd, Query, Cursor, Refresh }: IListed & { $Type: string }) => {
              const listed = {
                Cwd,
                Query,
                ...(Cursor === undefined ? {} : { Cursor }),
                ...(Refresh === undefined ? {} : { Refresh }),
              };
              queries.push(listed);
              return listBranches(listed);
            },
          ),
        ],
      },
    );
    let list!: ReturnType<typeof useBranchList>;
    const Reader = () => {
      list = useBranchList(() => CHECKOUT);
      return null;
    };
    const Picker = () => {
      const value = useProvider(BranchList, getDefaultBranchList);
      return createComponent(BranchList, {
        value,
        get children() {
          return createComponent(Reader, {});
        },
      });
    };
    const close = createRoot((dispose) => {
      const view = children(() =>
        createComponent(TreflexProvider, {
          value: runtime,
          get children() {
            return createComponent(Picker, {});
          },
        }),
      );
      createRenderEffect(view, () => {});
      return dispose;
    });
    flush();
    return { runtime, queries, list: () => list, close };
  }

  it("lists the checkout's refs as it opens and searches on each query", async () => {
    const open = picker((effect) => page(effect.Query === "" ? [MAIN] : []));
    await settled();
    expect(open.queries).toEqual([{ Cwd: CHECKOUT.Cwd, Query: "", Refresh: true }]);
    expect(open.list().state).toMatchObject({ Branches: [MAIN], Error: null });
    open.list().load(" no such ");
    await settled();
    expect(open.queries.at(-1)).toEqual({ Cwd: CHECKOUT.Cwd, Query: "no-such" });
    expect(open.list().state.Branches).toEqual([]);
    open.close();
  });

  it("adds the next page, and says so when it can't", async () => {
    const other = { ...MAIN, Name: "other", Current: false };
    let fails = true;
    const open = picker(({ Cursor }) => {
      if (Cursor === undefined) return page([MAIN], 1);
      if (fails) throw serverFailure("offline");
      return page([MAIN, other]);
    });
    await settled();
    open.list().loadMore();
    await settled();
    expect(open.list().state).toMatchObject({ Branches: [MAIN], NextCursor: 1, Error: "offline" });
    fails = false;
    open.list().loadMore();
    await settled();
    expect(open.queries.at(-1)).toEqual({ Cwd: CHECKOUT.Cwd, Query: "", Cursor: 1 });
    expect(open.list().state).toMatchObject({ Branches: [MAIN, other], NextCursor: null });
    const asked = open.queries.length;
    open.list().loadMore();
    await settled();
    expect(open.queries).toHaveLength(asked);
    open.close();
  });

  it("drops a next page that arrives after a new search", async () => {
    let more!: (held: IBranchPage) => void;
    const found = { ...MAIN, Name: "found" };
    const open = picker(({ Query, Cursor }) => {
      if (Query !== "") return page([found]);
      return Cursor === undefined ? page([MAIN], 1) : new Promise((resolve) => (more = resolve));
    });
    await settled();
    open.list().loadMore();
    await settled();
    open.list().load("found");
    await settled();
    more(page([MAIN]));
    await settled();
    expect(open.list().state).toMatchObject({ Branches: [found], NextCursor: null });
    open.close();
  });

  it("holds a failed load's error only while it's open", async () => {
    const open = picker(() => {
      throw serverFailure("not a repository");
    });
    await settled();
    const held = open.list().state;
    expect(held).toMatchObject({ Branches: [], Error: "not a repository" });
    open.close();
    expect(open.runtime.locate(held)).toBeUndefined();
  });

  it("drops a load still in flight when it closes", async () => {
    let answer: ((held: IBranchPage) => void) | null = null;
    const open = picker(() => new Promise((resolve) => (answer = resolve)));
    await settled();
    const held = open.list().state;
    open.close();
    answer!(page([MAIN]));
    await settled();
    expect(open.runtime.locate(held)).toBeUndefined();
  });
});

describe("selectBranch", () => {
  const ref = { Name: "other", IsRemote: false, Current: false, IsDefault: false };

  const TREE = "G:/Sorted/Test/repo-other";

  it("checks out the branch and moves the thread to it", async () => {
    const { runtime, switches, commands } = await details();
    await runtime.dispatch(selectBranch, runtime.state.Details, { ...ref, WorktreePath: null });
    expect(switches).toEqual([["other", false]]);
    expect(commands).toEqual([{ Kind: "branch", Branch: "other" }]);
  });

  it("moves the thread to the worktree that has the branch, checking nothing out", async () => {
    const { runtime, switches, commands } = await details();
    await runtime.dispatch(selectBranch, runtime.state.Details, { ...ref, WorktreePath: TREE });
    expect(switches).toEqual([]);
    expect(commands).toEqual([{ Kind: "branch", Branch: "other", WorktreePath: TREE }]);
  });

  it("checks the branch out here once its worktree has let it go", async () => {
    const { runtime, switches, commands } = await details(undefined, { holdsBranch: false });
    await runtime.dispatch(selectBranch, runtime.state.Details, { ...ref, WorktreePath: TREE });
    expect(switches).toEqual([["other", false]]);
    expect(commands).toEqual([{ Kind: "branch", Branch: "other" }]);
  });

  it("won't move a thread to another folder while its turn runs", async () => {
    const { runtime, switches, commands, toasts } = await details(undefined, {
      runs: { "run-1": { id: "run-1", ordinal: 1, status: "running" } },
    });
    await runtime.dispatch(selectBranch, runtime.state.Details, { ...ref, WorktreePath: TREE });
    expect([switches, commands]).toEqual([[], []]);
    expect(toasts).toEqual([
      { Kind: "warning", Title: "Stop the current turn to switch worktrees." },
    ]);
  });

  it("leaves a switch in the thread's own folder while its turn runs to the server", async () => {
    const { runtime, switches, commands, toasts } = await details(undefined, {
      runs: { "run-1": { id: "run-1", ordinal: 1, status: "running" } },
      switchBranch: () => {
        throw serverFailure("'Thread' is still working in this checkout.");
      },
    });
    await runtime.dispatch(selectBranch, runtime.state.Details, { ...ref, WorktreePath: null });
    expect(switches).toEqual([["other", false]]);
    expect(commands).toEqual([]);
    expect(toasts).toMatchObject([
      {
        Title: "Failed to switch ref.",
        Description: "'Thread' is still working in this checkout.",
      },
    ]);
  });

  it("creates a branch under a name Git takes", async () => {
    const { runtime, switches, commands } = await details();
    await runtime.dispatch(createBranch, runtime.state.Details, " my new  branch ");
    expect(switches).toEqual([["my-new-branch", true]]);
    expect(commands).toEqual([{ Kind: "branch", Branch: "my-new-branch" }]);
  });
});

describe("changesTotals", () => {
  const status = (tree: [number, number], branch?: [number, number]): VcsStatusResult =>
    ({
      workingTree: { files: [], insertions: tree[0], deletions: tree[1] },
      ...(branch === undefined
        ? {}
        : {
            branchChanges: { baseRef: "origin/main", insertions: branch[0], deletions: branch[1] },
          }),
    }) as unknown as VcsStatusResult;

  it("prefers the branch's changes, then uncommitted ones", () => {
    expect(changesTotals(status([1, 2], [3, 4]), null)).toEqual({
      Insertions: 3,
      Deletions: 4,
      BaseRef: "origin/main",
    });
    expect(changesTotals(status([1, 2], [0, 0]), null)).toEqual({
      Insertions: 1,
      Deletions: 2,
      BaseRef: null,
    });
    expect(changesTotals(status([0, 0], [0, 0]), null)).toMatchObject({ BaseRef: "origin/main" });
    expect(changesTotals(status([0, 0]), null)).toEqual({
      Insertions: 0,
      Deletions: 0,
      BaseRef: null,
    });
    expect(changesTotals(null, null)).toBeNull();
  });

  it("prefers the diff panel's comparison, even where it finds nothing", () => {
    const compared = { Insertions: 0, Deletions: 0, BaseRef: "origin/main" };
    expect(changesTotals(status([1, 2], [3, 4]), compared)).toEqual(compared);
  });
});

describe("detailsLayout", () => {
  const at = (
    width: number,
    open = true,
    more: Partial<Parameters<typeof detailsLayout>[0]> = {},
  ) =>
    detailsLayout({
      Width: width,
      Height: 800,
      FontSize: 16,
      ChatWidth: "comfortable",
      PreviewWidth: "chat",
      Open: open,
      ...more,
    });

  it("asks for more room as the interface font grows", () => {
    expect(at(1253, true, { FontSize: 20 }).Inline).toBe(false);
    expect(at(1254, true, { FontSize: 20 }).Inline).toBe(true);
  });

  it("clears the card with a wide or full chat too", () => {
    expect(at(1400, true, { ChatWidth: "wide" })).toMatchObject({ LaneWidth: 1028, Shift: -138 });
    expect(at(1400, true, { ChatWidth: "full" })).toMatchObject({ LaneWidth: 1028, Shift: -138 });
  });

  it("pins the card only where the chat keeps its minimum width beside it", () => {
    expect(at(1011)).toEqual({ Inline: false, Shift: 0, LaneWidth: null, Preview: null });
    expect(at(1012).Inline).toBe(true);
    expect(at(1012, false)).toEqual({ Inline: true, Shift: 0, LaneWidth: null, Preview: null });
  });

  it("widens an HTML preview around the chat, as far as the card allows", () => {
    expect(at(1600, false, { PreviewWidth: "wide" }).Preview).toEqual({
      Offset: -208,
      Width: 1152,
    });
    expect(at(1400, true, { PreviewWidth: "full" }).Preview).toEqual({ Offset: -284, Width: 1028 });
    expect(at(390, false, { PreviewWidth: "full" }).Preview).toBeNull();
  });

  it("narrows and moves the lane left to clear the card, and leaves a wide one centred", () => {
    const narrow = at(1100);
    expect(narrow.LaneWidth).toBe(728);
    expect(narrow.Shift).toBe(-138);
    expect(at(2000)).toEqual({ Inline: true, Shift: 0, LaneWidth: null, Preview: null });
  });
});

describe("surface launcher shortcuts", () => {
  const actions = surfaceActions({
    BrowserAvailable: false,
    TerminalAvailable: true,
    FilesAvailable: false,
    DiffAvailable: false,
    PullRequestAvailable: false,
    ItemsLinked: true,
    SubagentsAvailable: false,
    SideChatAvailable: false,
  });
  const key = (value: string, extra: Partial<KeyboardEvent> = {}) => ({
    key: value,
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...extra,
  });
  const outside = { closest: () => null };

  it("opens an available surface by its letter, outside text fields and modifiers", () => {
    expect(shortcutAction(actions, key("t"), outside)?.Label).toBe("Terminal");
    expect(shortcutAction(actions, key("l"), outside)?.Label).toBe("Linked items");
    expect(shortcutAction(actions, key("d"), outside)).toBeNull();
    expect(shortcutAction(actions, key("b"), outside)).toBeNull();
    expect(shortcutAction(actions, key("t", { ctrlKey: true }), outside)).toBeNull();
    expect(shortcutAction(actions, key("t"), { closest: () => ({}) })).toBeNull();
  });
});

async function shownThread(commands: NonNullable<Parameters<typeof connect>[0]>["commands"]) {
  const server = await connect({ address: THREAD_ID, commands: commands ?? {} });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
      threads: [],
    },
  } as unknown as IWireShellItem);
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await settled();
  return server;
}

describe("the change counts", () => {
  it("are read again as Git status moves, but not while the card is closed", async () => {
    const reads: boolean[] = [];
    const server = await shownThread({
      branchChanges: (effect: { IgnoreWhitespace: boolean }) => {
        reads.push(effect.IgnoreWhitespace);
        return { Insertions: reads.length, Deletions: 0, BaseRef: "main" };
      },
    });
    const moved = async (revision: string) => {
      await fireResource(server.runtime, server.session().Details!, "Details/Status", {
        WorkingTree: revision,
        BranchChanges: revision,
        IsRepo: true,
        RefName: "feature",
      });
      await settled();
    };
    await server.runtime.dispatch(fitDetails, server.session(), true);
    await settled();
    const opened = reads.length;
    await moved("a");
    expect(reads).toHaveLength(opened + 1);
    expect(server.session().Details!.Changes).toMatchObject({ Insertions: reads.length });

    await server.runtime.dispatch(toggleDetails, server.session());
    await moved("b");
    expect(reads).toHaveLength(opened + 1);
    await server.runtime.dispatch(toggleDetails, server.session());
    await settled();
    expect(reads).toHaveLength(opened + 2);
  });

  it("fall back to status when the comparison can't be read", async () => {
    let fail = false;
    const server = await shownThread({
      branchChanges: () => {
        if (fail) throw serverFailure("no base");
        return { Insertions: 1, Deletions: 0, BaseRef: "main" };
      },
    });
    const details = () => server.session().Details!;
    await server.runtime.dispatch(loadChanges, details());
    expect(details().Changes).not.toBeNull();
    fail = true;
    await server.runtime.dispatch(loadChanges, details());
    expect(details().Changes).toBeNull();
  });
});

describe("the scripts in t3.json", () => {
  it("are read after connecting, and once more after a reconnect only if that failed", async () => {
    let connected = false;
    const reads: { Waits: boolean }[] = [];
    const server = await shownThread({
      readProjectFile: (effect: { WaitForSession?: boolean }) => {
        reads.push({ Waits: effect.WaitForSession === true });
        if (!connected) throw serverFailure("not connected");
        const Contents = JSON.stringify({ scripts: [{ name: "Test", command: "vp test" }] });
        return { Kind: "text", Contents, ByteLength: Contents.length, Truncated: false };
      },
    });
    const reconnect = async () => {
      await fireResource(server.runtime, server.envId(), "Activity/Connected", {} as never);
      await settled();
    };
    expect(reads).toEqual([{ Waits: true }]);
    expect(server.session().Details!.FileScripts).toBeNull();

    connected = true;
    await reconnect();
    expect(server.session().Details!.FileScripts).toMatchObject([{ name: "Test" }]);
    await reconnect();
    expect(reads).toHaveLength(2);
  });
});

describe("initGit", () => {
  it("refreshes status once the folder is a repository, and says when it couldn't be", async () => {
    let fail = true;
    const refreshed: string[] = [];
    const server = await shownThread({
      initGit: () => {
        if (fail) throw serverFailure("git is not installed");
      },
      refreshVcsStatus: (effect: { Cwd: string }) => {
        refreshed.push(effect.Cwd);
      },
    });
    refreshed.length = 0;
    await server.runtime.dispatch(initGit, server.session().Details!);
    expect(refreshed).toEqual([]);
    expect(server.takeToasts()).toMatchObject([
      { Title: "Git initialization failed", Description: "git is not installed" },
    ]);
    fail = false;
    await server.runtime.dispatch(initGit, server.session().Details!);
    expect(refreshed).toEqual(["/repo"]);
  });
});

describe("writing to the server", () => {
  it("a git action's result lands on the thread's session, which outlives the details card", async () => {
    let finish = () => {};
    const server = await shownThread({
      gitAction: () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              Title: "Pushed",
              Description: null,
              Branch: null,
              PrUrl: null,
              PrCreated: false,
            });
        }),
    });
    const running = server.runtime.dispatch(
      runGitAction,
      server.session().Git.$Id,
      {
        Action: "push",
        CommitMessage: null,
        FilePaths: null,
        FeatureBranch: true,
        ExpectedBranch: null,
      },
      { ...ON_FEATURE, HasWorkingTreeChanges: false },
    );
    await settled();
    expect(inFlightOf(server.runtime, [runGitAction, pull], () => server.session().Git)).toBe(true);
    finish();
    await running;
    expect(server.session().Git.Notice).toMatchObject({ Title: "Pushed" });
  });
});
