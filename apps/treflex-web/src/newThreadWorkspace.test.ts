import { AuthAdministrativeClientScopes, AuthTerminalOperateScope } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { newThread, panelShortcuts } from "./Environment";
import { runGitAction } from "./GitWork";
import type { IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import {
  answerLayout,
  checkoutPullRequest,
  chooseBase,
  chooseEnvMode,
  chooseFromOrigin,
  choosePreviousWorktree,
  draftWorkspace,
  layoutApproval,
  offeredWorktree,
  settleWorkspace,
} from "./newThreadWorkspace";
import { runPanelShortcut } from "./shortcuts";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  type IStoredDrafts,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";
import { selectBranch } from "./ThreadDetails";
import { send, setDraft } from "./ThreadSession";

const ref = (Name: string, fields: Record<string, unknown> = {}) => ({
  Name,
  IsRemote: false,
  Current: false,
  IsDefault: false,
  WorktreePath: null,
  ...fields,
});

const page = (Refs: unknown[]) => ({ Refs, NextCursor: null, Total: Refs.length });

const RELEASE = { Name: "release", IsRemote: false };

async function draftIn({
  settings = {},
  commands = {},
  stored,
  threads = [],
  project = {},
}: {
  project?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  commands?: IEffectStubs;
  stored?: IStoredDrafts;
  threads?: unknown[];
} = {}) {
  const sent: IStartTurn[] = [];
  const server = await connect({
    ...(stored === undefined ? {} : { stored }),
    commands: {
      listBranches: () =>
        page([ref("work", { Current: true }), ref("main", { IsDefault: true }), ref("release")]),
      unapprovedLayout: () => [],
      startTurn: (effect: IStartTurn) => {
        sent.push(effect);
      },
      ...commands,
    },
  });
  await server.sendConfig(configSnapshot([replayProvider()], { ...WIRE_SETTINGS, ...settings }));
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [
        { id: "project-1", title: "One", workspaceRoot: "/repo", scripts: [], ...project },
      ],
      threads,
    },
  } as unknown as IWireShellItem);
  await server.runtime.dispatch(newThread, server.envId(), "project-1");
  await settled();
  const threadId = server.environment().Local.SelectedThreadId!;
  const session = () => server.session(threadId);
  const head = async (RefName: string | null, IsRepo = true) => {
    await fireResource(server.runtime, session().Details!, "Details/Status", {
      WorkingTree: "a",
      BranchChanges: null,
      IsRepo,
      RefName,
    });
    await settled();
  };
  return {
    ...server,
    sent,
    threadId,
    draft: session,
    head,
    shown: () => server.runtime.select(draftWorkspace, session()),
    write: (text: string) => server.runtime.dispatch(setDraft, session(), text),
    post: () => server.runtime.dispatch(send, session()),
  };
}

const WORKTREES = { defaultThreadEnvMode: "worktree" };

describe("a new thread's workspace", () => {
  it("follows the checkout's branch, and starts the thread on it", async () => {
    const at = await draftIn();
    await at.head("work");
    expect(at.shown()).toMatchObject({ Mode: "local", Branch: "work" });
    await at.head("other");
    expect(at.shown()!.Branch).toBe("other");
    await at.write("go");
    await at.post();
    expect(at.sent[0]!.NewThread).toMatchObject({
      Branch: "other",
      WorktreePath: null,
      NewWorktree: null,
    });
    expect(at.draft().Workspace).toBeNull();
  });

  it("starts from the project file's default, without taking the checkout's branch as a base", async () => {
    let answer!: (read: unknown) => void;
    const at = await draftIn({
      commands: { readProjectFile: () => new Promise((resolve) => (answer = resolve)) },
    });
    await at.head("work");
    expect(at.shown()).toMatchObject({ AwaitsFile: true, Branch: null });
    answer({
      Kind: "text",
      Contents: '{ "defaultThreadEnvMode": "worktree" }',
      ByteLength: 1,
      Truncated: false,
    });
    await settled();
    expect(at.shown()).toMatchObject({ Mode: "worktree", Branch: "main", AwaitsFile: false });
  });

  it("sends into a new worktree from the picked base", async () => {
    const at = await draftIn({ settings: WORKTREES });
    await at.head("work");
    expect(at.shown()).toMatchObject({ SelectsBase: true, Branch: "main" });
    await at.runtime.dispatch(chooseBase, at.draft(), RELEASE);
    await at.head("other");
    await at.write("go");
    await at.post();
    expect(at.sent[0]!.NewThread).toMatchObject({
      Branch: "release",
      NewWorktree: { ProjectCwd: "/repo", BaseBranch: "release", FromOrigin: true },
    });
  });

  it("starts the worktree from the local base once the remote is switched off", async () => {
    const at = await draftIn({ settings: WORKTREES });
    await at.head("work");
    await at.runtime.dispatch(chooseFromOrigin, at.draft(), false);
    await at.write("go");
    await at.post();
    expect(at.sent[0]!.NewThread).toMatchObject({
      NewWorktree: { BaseBranch: "main", FromOrigin: false },
    });
  });

  it("goes to the worktree that has the picked branch, and back to the project's folder", async () => {
    const at = await draftIn({ commands: { holdsBranch: () => true } });
    await at.head("work");
    const pick = async (listed: ReturnType<typeof ref>) => {
      await at.runtime.dispatch(selectBranch, at.draft().Details!, listed);
      await settled();
      return { ...at.shown(), Cwd: at.draft().Details!.Cwd };
    };
    expect(await pick(ref("fix", { WorktreePath: "/trees/fix" }))).toMatchObject({
      Mode: "local",
      Branch: "fix",
      Cwd: "/trees/fix",
    });
    expect(at.draft().Workspace!.Mode).toBe("worktree");
    expect(await pick(ref("work", { WorktreePath: "/repo" }))).toMatchObject({
      Mode: "local",
      WorktreePath: null,
      Branch: "work",
      Cwd: "/repo",
    });
  });

  it("keeps the message when a repository has no branch to start from", async () => {
    const at = await draftIn({ settings: WORKTREES, commands: { listBranches: () => page([]) } });
    await at.head(null);
    await at.write("go");
    await at.post();
    expect(at.sent).toEqual([]);
    expect(at.draft()).toMatchObject({
      Draft: "go",
      SendError: "Select a base branch before sending in New worktree mode.",
    });
    await at.runtime.dispatch(chooseEnvMode, at.draft(), "local");
    await at.post();
    expect(at.sent[0]!.NewThread).toMatchObject({ NewWorktree: null });
  });

  it("runs in the previous worktree once picked, and leaves it for a new one", async () => {
    const at = await draftIn({
      threads: [
        {
          id: "thread-9",
          projectId: "project-1",
          title: "Earlier",
          status: "idle",
          branch: "fix",
          worktreePath: "/trees/fix",
          updatedAt: "2026-01-01T00:00:00.000Z",
          archivedAt: null,
          latestRunId: null,
          latestUserMessageAt: null,
          activeProviderThreadId: null,
          pendingRuntimeRequest: null,
          lineage: {
            rootThreadId: "thread-9",
            parentThreadId: null,
            relationshipToParent: null,
          },
        },
      ],
    });
    expect(at.runtime.select(offeredWorktree, at.draft())).toEqual({
      Branch: "fix",
      WorktreePath: "/trees/fix",
    });
    expect(await at.runtime.dispatch(choosePreviousWorktree, at.draft())).toBe(true);
    await settled();
    expect(await at.runtime.dispatch(choosePreviousWorktree, at.draft())).toBe(false);
    expect(at.draft().Details!.Cwd).toBe("/trees/fix");
    expect(at.shown()).toMatchObject({ Mode: "local", Branch: "fix" });
    expect(at.runtime.select(offeredWorktree, at.draft())).toBeNull();

    await at.runtime.dispatch(chooseEnvMode, at.draft(), "worktree");
    await settled();
    expect(at.draft().Details!.Cwd).toBe("/repo");
    expect(at.shown()).toMatchObject({ Mode: "worktree", WorktreePath: null });
  });

  it("offers a plain folder a worktree only once a folder it tracks is a repository", async () => {
    let tracksGit = false;
    const at = await draftIn({
      settings: WORKTREES,
      project: { trackedFolders: [{ path: "/notes", name: "notes" }] },
      commands: { tracksGit: () => tracksGit },
    });
    await at.head(null, false);
    expect(at.shown()).toMatchObject({ Mode: "local", OffersModes: false });
    tracksGit = true;
    await at.runtime.dispatch(settleWorkspace, at.draft());
    expect(at.shown()).toMatchObject({ Mode: "worktree", OffersModes: true });
    await at.write("go");
    await at.post();
    expect(at.sent[0]!.NewThread!.NewWorktree).toMatchObject({ BaseBranch: "HEAD" });
  });

  it("comes back with what was picked, though nothing was written", async () => {
    const first = await draftIn();
    await first.head("work");
    await first.runtime.dispatch(chooseEnvMode, first.draft(), "worktree");
    await first.runtime.dispatch(chooseBase, first.draft(), RELEASE);
    const second = await draftIn({
      stored: first.stored,
      commands: { address: () => ({ Thread: null, NewThreadIn: "project-1", View: null }) },
    });
    expect(second.threadId).toBe(first.threadId);
    expect(second.shown()).toMatchObject({ Mode: "worktree", Branch: "release" });
    await second.head("work");
    expect(second.draft().Workspace!.BaseRef).toEqual(RELEASE);
  });

  it("won't send a message that changed while the workspace was settling", async () => {
    let answer!: () => void;
    const at = await draftIn({
      settings: WORKTREES,
      commands: { unapprovedLayout: () => new Promise((resolve) => (answer = () => resolve([]))) },
    });
    await at.head("work");
    await at.write("go");
    const posting = at.post();
    await settled();
    await at.write("go on");
    answer();
    await posting;
    expect(at.sent).toEqual([]);
    expect(at.draft()).toMatchObject({ Draft: "go on", SendError: expect.any(String) });
  });
});

describe("checking out a pull request for a new thread", () => {
  const URL = "https://github.com/example/repo/pull/42";
  const prepared = (more: Record<string, unknown> = {}) => ({
    Url: URL,
    Branch: "change-42",
    WorktreePath: null,
    IsOnHead: true,
    ...more,
  });

  async function pullRequestDraft(answer: () => unknown, stored?: IStoredDrafts) {
    const asked: unknown[] = [];
    const linked: unknown[] = [];
    const at = await draftIn({
      ...(stored === undefined ? {} : { stored }),
      commands: {
        checkoutPullRequest: ({ $Type: _type, ...effect }: { $Type: string }) => {
          asked.push(effect);
          return answer();
        },
        threadCommand: (effect: { Command: { Kind: string } }) => {
          if (effect.Command.Kind === "linkPullRequest") linked.push(effect.Command);
        },
        ...(stored === undefined
          ? {}
          : { address: () => ({ Thread: null, NewThreadIn: "project-1", View: null }) }),
      },
    });
    const loaded = configSnapshot([replayProvider()], WIRE_SETTINGS);
    await at.sendConfig({
      ...loaded,
      config: { ...loaded.config, environment: { capabilities: {} } },
    });
    await at.head(stored === undefined ? "work" : "change-42");
    const checkOut = (mode: "local" | "worktree") =>
      at.runtime.dispatch(checkoutPullRequest, at.draft(), "42", mode, "pull request");
    return { ...at, asked, linked, checkOut };
  }

  const LINK = {
    Kind: "linkPullRequest",
    Host: "github.com",
    Repository: "example/repo",
    Number: 42,
    Url: URL,
  };

  it("in the project's folder moves the draft to its branch, and links it on the send", async () => {
    const at = await pullRequestDraft(() => prepared());
    expect(await at.checkOut("local")).toBeNull();
    expect(at.asked).toEqual([
      { EnvironmentId: "env-1", Cwd: "/repo", Reference: "42", WorktreeFor: null },
    ]);
    expect(at.shown()).toMatchObject({ Mode: "local", Branch: "change-42", WorktreePath: null });
    expect(at.linked).toEqual([]);
    await at.write("go");
    await at.post();
    await settled();
    expect(at.sent).toHaveLength(1);
    expect(at.linked).toEqual([LINK]);
  });

  it("in a worktree runs the thread there, and survives a reload", async () => {
    const worktree = () => prepared({ WorktreePath: "/trees/change-42" });
    const first = await pullRequestDraft(worktree);
    await first.checkOut("worktree");
    expect(first.asked).toMatchObject([{ WorktreeFor: first.threadId }]);
    const second = await pullRequestDraft(worktree, first.stored);
    expect(second.shown()).toMatchObject({
      Branch: "change-42",
      WorktreePath: "/trees/change-42",
    });
    await second.write("go");
    await second.post();
    await settled();
    expect(second.linked).toEqual([LINK]);
  });

  it("isn't linked once the draft has moved to another branch", async () => {
    const at = await pullRequestDraft(() => prepared());
    await at.checkOut("local");
    await at.head("work");
    await at.write("go");
    await at.post();
    await settled();
    expect(at.sent).toHaveLength(1);
    expect(at.linked).toEqual([]);
  });

  it("leaves the draft alone when it fails, and says why", async () => {
    const at = await pullRequestDraft(() => {
      throw serverFailure("no such pull request");
    });
    expect(await at.checkOut("worktree")).toBe("no such pull request");
    expect(at.shown()).toMatchObject({ Mode: "local", Branch: "work", WorktreePath: null });
    expect(at.draft().Workspace!.PullRequest).toBeNull();
  });

  it("warns when the checkout isn't on the pull request's latest commit", async () => {
    const at = await pullRequestDraft(() => prepared({ IsOnHead: false }));
    await at.checkOut("local");
    await settled();
    expect(at.takeToasts()).toMatchObject([
      { Kind: "warning", Title: "Checked out, but not confirmed on the latest commit" },
    ]);
  });
});

describe("a project's own worktree commands", () => {
  const COMMANDS = [{ Kind: "create", Command: "make tree" }];

  async function asked(approveLayout: () => void) {
    const approved: unknown[] = [];
    const at = await draftIn({
      settings: WORKTREES,
      commands: {
        unapprovedLayout: () => COMMANDS,
        approveLayout: (effect) => {
          approved.push(effect.Commands);
          approveLayout();
        },
      },
    });
    await at.head("work");
    await at.write("go");
    const posting = at.post();
    await settled();
    const entry = at.runtime.select(layoutApproval, at.draft())!;
    expect(entry.request).toEqual({ ProjectTitle: "One", Commands: COMMANDS });
    expect(at.sent).toEqual([]);
    const reply = async (yes: boolean) => {
      await at.runtime.dispatch(answerLayout, at.draft(), entry.id, yes);
      await posting;
    };
    return { ...at, approved, reply };
  }

  it("are approved before the thread starts", async () => {
    const at = await asked(() => {});
    await at.reply(true);
    expect(at.approved).toEqual([COMMANDS]);
    expect(at.sent).toHaveLength(1);
  });

  it("stop the send when declined, with nothing to report", async () => {
    const at = await asked(() => {});
    await at.reply(false);
    expect(at.sent).toEqual([]);
    expect(at.approved).toEqual([]);
    expect(at.draft().Draft).toBe("go");
    expect(at.draft().SendError).toBeUndefined();
  });

  it("stop the send when the approval can't be saved", async () => {
    const at = await asked(() => {
      throw serverFailure("changed since");
    });
    await at.reply(true);
    expect(at.sent).toEqual([]);
    expect(at.draft().SendError).toContain("changed since");
  });

  it("stop the send unasked on a connection that can't approve them", async () => {
    const at = await draftIn({
      settings: WORKTREES,
      commands: {
        unapprovedLayout: () => COMMANDS,
        environmentInfo: () => ({
          Authenticated: true,
          BootstrapMethods: ["one-time-token"],
          EnvironmentId: "env",
          Label: "Test",
          FileAttachmentLimit: null,
          UploadRoute: null,
          Hostname: "localhost",
          Session: {
            authenticated: true,
            permissions: AuthAdministrativeClientScopes.filter(
              (scope) => scope !== AuthTerminalOperateScope,
            ),
          },
        }),
      },
    });
    await at.head("work");
    await at.write("go");
    await at.post();
    expect(at.runtime.select(layoutApproval, at.draft())).toBeNull();
    expect(at.sent).toEqual([]);
    expect(at.draft().Draft).toBe("go");
    expect(at.draft().SendError).toContain("This connection cannot approve it");
  });
});

it("a git action on a new thread moves the draft's branch, and names no thread", async () => {
  const actions: unknown[] = [];
  const at = await draftIn({
    commands: {
      gitAction: (effect) => {
        actions.push(effect.ThreadId);
        return { Kind: "done", Title: "Done", Description: null, Url: null, Branch: "feature/x" };
      },
    },
  });
  await at.head("work");
  await at.runtime.dispatch(
    runGitAction,
    at.draft().Git,
    {
      Action: "commit",
      CommitMessage: "x",
      FilePaths: null,
      FeatureBranch: true,
      ExpectedBranch: null,
    },
    { RefName: "work", IsDefaultRef: false, HasWorkingTreeChanges: true, ChangeRequest: "PR" },
  );
  await settled();
  expect(actions).toEqual([null]);
  expect(at.shown()!.Branch).toBe("feature/x");
});

it("a new thread's page answers the panel shortcuts, but not the browser's where there is none", async () => {
  const at = await draftIn();
  const panels = at.runtime.select(panelShortcuts, at.environment());
  const ran: unknown[] = [];
  const dispatch = ((...args: unknown[]) => {
    ran.push(args);
    return Promise.resolve();
  }) as never;
  expect(runPanelShortcut("preview.toggle", panels, dispatch)).toBe(false);
  expect(ran).toHaveLength(0);
  expect(runPanelShortcut("diff.toggle", panels, dispatch)).toBe(true);
  expect(runPanelShortcut("rightPanel.toggle", panels, dispatch)).toBe(true);
  expect(runPanelShortcut("terminal.toggle", panels, dispatch)).toBe(true);
  expect(runPanelShortcut("threadPanel.toggle", panels, dispatch)).toBe(true);
  expect(ran).toHaveLength(4);
});
