import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { planThreadPullRequestMutation } from "@t3tools/client-runtime/thread-pull-request-compatibility";
import {
  AuthTerminalOperateScope,
  sessionGrantsScope,
  T3_PROJECT_FILE_NAME,
  type ThreadId,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  answer,
  type AskId,
  askKind,
  type AskOf,
  attempt,
  getData,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { checkout } from "./checkout";
import {
  defaultBase,
  fileModeOf,
  type IBaseRef,
  type IDraftWorkspace,
  type IEnvMode,
  type INewWorktree,
  type IPreviousWorktree,
  type IResolvedWorkspace,
  type IWorkspaceContext,
  liveBranch,
  MISSING_BASE,
  planWorktree,
  previousWorktree,
  resolveWorkspace,
  tracksFolders,
} from "./draftWorkspace";
import { readProjectFileEffect, sendThreadCommand } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import {
  approveLayoutEffect,
  checkoutPullRequestEffect,
  type ILayoutCommand,
  listBranchesEffect,
  tracksGitEffect,
  unapprovedLayoutEffect,
} from "./Infrastructure/sourceControlEffects";
import { toast } from "./Infrastructure/toasts";
import { newestRun } from "./OpenThread";
import { refreshStatus } from "./ThreadDetails";
import { followCheckout, type IThreadSession, send, storeDraft } from "./ThreadSession";

function* workspaceContext(draft: IThreadSession): SelectorGenerator<IWorkspaceContext> {
  const replica = yield* getData(draft, "Replica");
  const projectId = draft.NewThreadProjectId ?? "";
  return {
    Config: replica?.Config ?? null,
    Project: replica?.Shell.Projects[projectId],
    HasThreads: Object.values(replica?.Shell.Threads ?? {}).some(
      (thread) => thread.projectId === projectId,
    ),
  };
}

/** Where a new thread will run, or null once the thread has started. */
export function* draftWorkspace(
  draft: IThreadSession,
): SelectorGenerator<IResolvedWorkspace | null> {
  if (draft.Workspace === null || draft.NewThreadProjectId === null) return null;
  // Each of several models gets its own worktree, whatever was picked.
  const held: IDraftWorkspace =
    draft.SeveralModels === undefined
      ? draft.Workspace
      : { ...draft.Workspace, Mode: "worktree", WorktreePath: null };
  return resolveWorkspace(held, yield* workspaceContext(draft));
}

/** Whether the server is still making a started thread's worktree. */
export function* worktreePending(draft: IThreadSession): SelectorGenerator<boolean> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  return (
    open?.Thread != null &&
    open.Thread.worktreePath == null &&
    newestRun(open)?.status === "preparing"
  );
}

/** The worktree offered as "Previous worktree". */
export function* offeredWorktree(
  draft: IThreadSession,
): SelectorGenerator<IPreviousWorktree | null> {
  const projectId = draft.NewThreadProjectId;
  if (projectId === null) return null;
  const threads = Object.values((yield* getData(draft, "Replica"))?.Shell.Threads ?? {});
  return previousWorktree(
    threads.filter((thread) => thread.projectId === projectId),
    draft.Workspace?.WorktreePath ?? null,
  );
}

function* readFileMode(draft: IThreadSession): OpenGenerator {
  const root = (yield* select(checkout, draft))?.ProjectRoot;
  if (root === undefined || !(yield* select(draftWorkspace, draft))?.AwaitsFile) return;
  const [failure, read] = yield* attempt(
    open(
      readProjectFileEffect({
        EnvironmentId: draft.EnvironmentId,
        Cwd: root,
        Path: T3_PROJECT_FILE_NAME,
      }),
    ),
    ServerError,
  );
  // Left unread after a failure, so the send tries once more.
  if (failure || draft.Workspace === null) return;
  draft.Workspace.FileMode =
    read.Kind === "text" && !read.Truncated ? fileModeOf(read.Contents) : "none";
}

/** Reads whether a plain project folder tracks a repository a new worktree could hold. */
function* readTracksGit(draft: IThreadSession): OpenGenerator {
  const held = draft.Workspace;
  const projectId = draft.NewThreadProjectId;
  if (held === null || projectId === null || held.Head?.IsRepo !== false) return;
  if (held.TracksGit === true || !tracksFolders(yield* select(workspaceContext, draft))) return;
  const [failure, tracksGit] = yield* attempt(
    open(tracksGitEffect({ EnvironmentId: draft.EnvironmentId, ProjectId: projectId })),
    ServerError,
  );
  if (failure || draft.Workspace === null) return;
  draft.Workspace.TracksGit = tracksGit;
}

function* followBranch(draft: IThreadSession): ActionGenerator {
  const held = draft.Workspace;
  const shown = yield* select(draftWorkspace, draft);
  if (held === null || held.Head === null || shown === null) return;
  // Until the default is known, a followed branch could end up as a new worktree's base.
  if (shown.SelectsBase || shown.AwaitsFile) return;
  const branch = liveBranch(held.Branch, held.Head.RefName);
  if (branch === held.Branch) return;
  held.Branch = branch;
  yield* storeDraft(draft);
}

function* seedBase(draft: IThreadSession): OpenGenerator {
  const wanted = function* (): ActionGenerator<boolean> {
    const shown = yield* select(draftWorkspace, draft);
    return (
      shown?.SelectsBase === true &&
      shown.Branch === null &&
      draft.Workspace?.Head?.IsRepo !== false
    );
  };
  const cwd = (yield* select(checkout, draft))?.Cwd;
  if (cwd === undefined || !(yield* wanted())) return;
  const [failure, page] = yield* attempt(
    open(listBranchesEffect({ EnvironmentId: draft.EnvironmentId, Cwd: cwd, Query: "" })),
    ServerError,
  );
  if (failure || !(yield* wanted())) return;
  const base = defaultBase(page.Refs);
  draft.Workspace!.Branch = base?.Name ?? null;
  draft.Workspace!.BaseRef = base === null ? null : { Name: base.Name, IsRemote: base.IsRemote };
  yield* storeDraft(draft);
}

/** Learns whether a restored base is a remote's, which the branch row's label depends on. */
function* describeBase(draft: IThreadSession): OpenGenerator {
  const shown = yield* select(draftWorkspace, draft);
  const cwd = (yield* select(checkout, draft))?.Cwd;
  const branch = shown?.SelectsBase === true && shown.FromOrigin ? shown.Branch : null;
  if (branch === null || cwd === undefined || draft.Workspace?.BaseRef?.Name === branch) return;
  const [failure, page] = yield* attempt(
    open(listBranchesEffect({ EnvironmentId: draft.EnvironmentId, Cwd: cwd, Query: branch })),
    ServerError,
  );
  if (failure || draft.Workspace === null) return;
  const listed = page.Refs.find((ref) => ref.Name === branch);
  draft.Workspace.BaseRef = { Name: branch, IsRemote: listed?.IsRemote ?? null };
}

/**
 * Brings a draft's branch in line with where it will run: the checkout's own branch, or a base for
 * a new worktree, once the project's default says which.
 */
export const settleWorkspace = action(
  function* settleWorkspace(draft: IThreadSession): OpenGenerator {
    yield* readTracksGit(draft);
    yield* readFileMode(draft);
    yield* followBranch(draft);
    yield* seedBase(draft);
    yield* describeBase(draft);
  },
  { whileRunning: "restart" },
);

/** What the draft's checkout is on, as git status reports it. */
export const readHead = action(function* readHead(
  draft: IThreadSession,
  isRepo: boolean,
  refName: string | null,
): ActionGenerator {
  if (draft.Workspace === null) return;
  draft.Workspace.Head = { IsRepo: isRepo, RefName: refName };
  yield* handOff(settleWorkspace(draft));
});

/** The workspace can't change under a send that is making a thread from it. */
function* changeable(draft: IThreadSession): ActionGenerator<boolean> {
  return draft.Workspace !== null && !(yield* inFlight(send, draft));
}

function* workspaceChanged(draft: IThreadSession): ActionGenerator {
  yield* storeDraft(draft);
  yield* followCheckout(draft);
  yield* handOff(settleWorkspace(draft));
}

export const chooseEnvMode = action(function* chooseEnvMode(
  draft: IThreadSession,
  mode: IEnvMode,
): ActionGenerator {
  if (!(yield* changeable(draft))) return;
  const held = draft.Workspace!;
  held.Mode = mode;
  held.FromOrigin = null;
  if (mode === "worktree") held.WorktreePath = null;
  yield* workspaceChanged(draft);
});

export const chooseWorktree = action(function* chooseWorktree(
  draft: IThreadSession,
  worktreePath: string,
  branch: string | null,
): ActionGenerator {
  if (!(yield* changeable(draft))) return;
  const held = draft.Workspace!;
  held.Mode = "worktree";
  held.WorktreePath = worktreePath;
  held.Branch = branch;
  yield* workspaceChanged(draft);
});

/** Picks "Previous worktree" where the workspace menu offers it, and answers whether it did. */
export const choosePreviousWorktree = action(function* choosePreviousWorktree(
  draft: IThreadSession,
): ActionGenerator<boolean> {
  const offered = yield* select(offeredWorktree, draft);
  if (offered === null || draft.SeveralModels !== undefined || !(yield* changeable(draft)))
    return false;
  if ((yield* select(draftWorkspace, draft))?.OffersModes !== true) return false;
  yield* chooseWorktree(draft, offered.WorktreePath, offered.Branch);
  return true;
});

/** Picks the branch a new worktree starts from. */
export const chooseBase = action(function* chooseBase(
  draft: IThreadSession,
  base: IBaseRef,
): ActionGenerator {
  if (!(yield* changeable(draft))) return;
  draft.Workspace!.Branch = base.Name;
  draft.Workspace!.BaseRef = { Name: base.Name, IsRemote: base.IsRemote };
  yield* storeDraft(draft);
});

/** Whether a new worktree starts from the remote's copy of its base. */
export const chooseFromOrigin = action(function* chooseFromOrigin(
  draft: IThreadSession,
  fromOrigin: boolean,
): ActionGenerator {
  if (!(yield* changeable(draft))) return;
  draft.Workspace!.FromOrigin = fromOrigin;
  yield* storeDraft(draft);
  yield* handOff(settleWorkspace(draft));
});

/**
 * Records the branch a checkout or git action left the draft's folder on, and with `worktreePath`
 * moves the draft to the folder that has it, null being the project's own.
 */
export const moveDraftBranch = action(function* moveDraftBranch(
  draft: IThreadSession,
  branch: string,
  worktreePath?: string | null,
): ActionGenerator {
  const held = draft.Workspace;
  if (held === null) return;
  if (worktreePath === undefined) {
    held.Branch = branch;
    yield* storeDraft(draft);
    return;
  }
  if (!(yield* changeable(draft))) return;
  held.Branch = branch;
  held.Mode = worktreePath === null ? "local" : "worktree";
  held.WorktreePath = worktreePath;
  yield* workspaceChanged(draft);
});

/**
 * Checks a pull request out for a new thread, into a worktree of its own or the project's folder,
 * and answers why it failed. Follows usePullRequestDraftThread in apps/web/src/components/chat.
 * `said` is the toast for a checkout that's on the latest commit.
 */
export const checkoutPullRequest = action(
  function* checkoutPullRequest(
    draft: IThreadSession,
    reference: string,
    mode: IEnvMode,
    term: string,
    said: { Title: string; Description: string } | null = null,
  ): OpenGenerator<string | null> {
    const cwd = (yield* select(checkout, draft))?.Cwd;
    if (cwd === undefined || !(yield* changeable(draft))) return null;
    const [failure, prepared] = yield* attempt(
      open(
        checkoutPullRequestEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: cwd,
          Reference: reference,
          WorktreeFor: mode === "worktree" ? draft.ThreadId : null,
        }),
      ),
      ServerError,
    );
    if (failure) return failure.message;
    if (!(yield* changeable(draft))) return null;
    const held = draft.Workspace!;
    held.Mode = prepared.WorktreePath === null ? "local" : "worktree";
    held.WorktreePath = prepared.WorktreePath;
    held.Branch = prepared.Branch;
    held.PullRequest = { Url: prepared.Url, Branch: prepared.Branch };
    // Git status still reports the branch from before the checkout, which the draft would follow.
    held.Head = { IsRepo: true, RefName: prepared.Branch };
    yield* workspaceChanged(draft);
    if (draft.Details !== null) yield* handOff(refreshStatus(draft.Details));
    if (!prepared.IsOnHead) {
      yield* toast({
        Kind: "warning",
        Title: "Checked out, but not confirmed on the latest commit",
        Description: `This checkout could not be confirmed at the ${term}'s latest commit, so its code may differ. Local commits or uncommitted work keep a checkout where it is.`,
      });
    } else if (said !== null) yield* toast({ Kind: "success", ...said });
    return null;
  },
  { whileRunning: "ignore" },
);

/** Links a pull request to the thread, and hands back why it couldn't, or null once it's linked. */
export const linkPullRequest = action(function* linkPullRequest(
  draft: IThreadSession,
  url: string,
): OpenGenerator<string | null> {
  const link = sourceControlClients.parseChangeRequestUrl(url)?.link;
  if (link === undefined) return "The pull request is not available in this environment.";
  const plan = planThreadPullRequestMutation({
    capabilities: (yield* getData(draft, "Replica"))?.Config?.environment.capabilities,
    threadId: draft.ThreadId as ThreadId,
    reference: { ...link, url },
    linked: true,
  });
  if (plan?.type !== "thread.pull-request.link")
    return "This environment does not support linking this pull request.";
  const { host, repository, number } = plan.input;
  const [failure] = yield* attempt(
    open(
      sendThreadCommand(draft.EnvironmentId, draft.ThreadId, {
        Kind: "linkPullRequest",
        Host: host,
        Repository: repository,
        Number: number,
        Url: url,
      }),
    ),
    ServerError,
  );
  return failure ? failure.message : null;
});

export interface ILayoutApproval {
  ProjectTitle: string;
  Commands: ILayoutCommand[];
}

const ApproveLayout = askKind<ILayoutApproval, boolean>("Workspace/ApproveLayout");

export function* layoutApproval(
  draft: IThreadSession,
): SelectorGenerator<AskOf<typeof ApproveLayout> | null> {
  return (yield* ApproveLayout.pending(draft))[0] ?? null;
}

export const answerLayout = action(function* answerLayout(
  _draft: IThreadSession,
  askId: AskId<boolean>,
  approved: boolean,
): ActionGenerator {
  yield* answer(askId, approved);
});

/** `Reason` is why the thread can't start, or null when the person called it off. */
interface IRefusedWorkspace {
  Refused: true;
  Reason: string | null;
}

export type IReadyWorkspace =
  | { Refused: false; NewWorktree: INewWorktree | null }
  | IRefusedWorkspace;

/**
 * Follows ensureWorktreeLayoutApproved in apps/web/src/worktreeLayoutApproval.ts. The server
 * refuses an unapproved command itself, so a read that fails lets the send go on to that answer.
 */
function* approveLayout(
  draft: IThreadSession,
  projectId: string,
): OpenGenerator<IRefusedWorkspace | null> {
  const target = { EnvironmentId: draft.EnvironmentId, ProjectId: projectId };
  const [unread, commands] = yield* attempt(open(unapprovedLayoutEffect(target)), ServerError);
  if (unread || commands.length === 0) return null;
  const { Config, Project } = yield* select(workspaceContext, draft);
  const policy = Config?.managedPolicy as Parameters<typeof managedCapabilityDenial>[0];
  if (managedCapabilityDenial(policy, "worktreeLayoutCommands") !== undefined) return null;
  const connection = yield* getData(draft, "Connection");
  if (connection && !sessionGrantsScope(connection.Session, AuthTerminalOperateScope))
    return {
      Refused: true,
      Reason:
        "This project sets up worktrees with its own command, which nobody has approved as it is written now. This connection cannot approve it: approve it from a client that can use the terminal.",
    };
  const approved = yield* ApproveLayout.ask(draft, {
    ProjectTitle: Project?.title ?? "",
    Commands: commands,
  });
  if (approved !== true) return { Refused: true, Reason: null };
  const [refused] = yield* attempt(
    open(approveLayoutEffect({ ...target, Commands: commands })),
    ServerError,
  );
  return refused ? { Refused: true, Reason: refused.message } : null;
}

/** Settles where a new thread runs before its send, asking for any approval a worktree needs. */
export function* readyWorkspace(
  draft: IThreadSession,
  projectId: string,
): OpenGenerator<IReadyWorkspace> {
  if (yield* inFlight(checkoutPullRequest, draft))
    return {
      Refused: true,
      Reason: "The pull request is still being checked out. Send again once it's ready.",
    };
  if (draft.Workspace?.TracksGit === null) yield* readTracksGit(draft);
  yield* readFileMode(draft);
  yield* followBranch(draft);
  yield* seedBase(draft);
  const shown = yield* select(draftWorkspace, draft);
  const root = (yield* select(checkout, draft))?.ProjectRoot;
  const head = draft.Workspace?.Head ?? null;
  // Follows multipleModelSendBlock in apps/web/src/components/chat/composerSend.logic.ts.
  if (
    draft.SeveralModels !== undefined &&
    (shown?.Mode !== "worktree" ||
      shown.Branch === null ||
      head?.IsRepo === false ||
      root === undefined)
  ) {
    yield* toast({
      Kind: "warning",
      Title: "Choose models and a base branch",
      Description:
        "Multiple models need a new thread in a Git project. Each gets its own worktree.",
    });
    return { Refused: true, Reason: null };
  }
  const plan = shown === null || root === undefined ? null : planWorktree(shown, head, root);
  if (plan === "missingBase") return { Refused: true, Reason: MISSING_BASE };
  const refused = plan === null ? null : yield* approveLayout(draft, projectId);
  return refused ?? { Refused: false, NewWorktree: plan };
}
