import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ProjectId, ServerSettings } from "@t3tools/contracts";
import { isTemporaryWorktreeBranch } from "@t3tools/shared/git";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";

import type { IBranchRef } from "./Infrastructure/sourceControlEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";

export type IEnvMode = "local" | "worktree";

/** The checkout's branch and whether it is a repository, as git status last reported them. */
export interface ICheckoutHead {
  IsRepo: boolean;
  RefName: string | null;
}

/** Where a new thread will run, held until it is sent. */
export interface IDraftWorkspace {
  /** What the person picked; null follows the project's default. */
  Mode: IEnvMode | null;
  /** The default in the project's `t3.json`: "none" when it gives none, null before it is read. */
  FileMode: IEnvMode | "none" | null;
  /** Null follows the project's setting. */
  FromOrigin: boolean | null;
  /** The checkout's branch, or the new worktree's base. */
  Branch: string | null;
  WorktreePath: string | null;
  /** Null until the checkout's git status arrives. */
  Head: ICheckoutHead | null;
  /** Whether a folder the project tracks is a repository; null until the server says. */
  TracksGit: boolean | null;
  /** What's known of a new worktree's base; out of date once `Branch` names another. */
  BaseRef: IBaseRef | null;
  /** The pull request checked out for this thread, which its send links to it. */
  PullRequest: { Url: string; Branch: string } | null;
}

export interface IBaseRef {
  Name: string;
  /** Null when the server doesn't list it. */
  IsRemote: boolean | null;
}

export const getDefaultDraftWorkspace = (): IDraftWorkspace => ({
  Mode: null,
  FileMode: null,
  FromOrigin: null,
  Branch: null,
  WorktreePath: null,
  Head: null,
  TracksGit: null,
  BaseRef: null,
  PullRequest: null,
});

/**
 * Follows checkoutPullRequestUrlToLink in apps/web/src/composerDraftStore.ts: a draft that has
 * since moved to another branch isn't the pull request's any more.
 */
export const pullRequestToLink = (held: IDraftWorkspace | null): string | null =>
  held?.PullRequest != null && held.PullRequest.Branch === held.Branch
    ? held.PullRequest.Url
    : null;

export interface IWorkspaceContext {
  Config: IWireServerConfig | null;
  Project: IWireProject | undefined;
  HasThreads: boolean;
}

export interface IResolvedWorkspace {
  /** "local" in an existing worktree too, as stock's `resolveEffectiveEnvMode` has it. */
  Mode: IEnvMode;
  WorktreePath: string | null;
  Branch: string | null;
  FromOrigin: boolean;
  /** The branch picker chooses what a new worktree starts from, and checks nothing out. */
  SelectsBase: boolean;
  OffersModes: boolean;
  /** "No project", which never has git. */
  IsScratch: boolean;
  /** The project's default is still unknown: its `t3.json` decides and hasn't been read. */
  AwaitsFile: boolean;
}

// The server leaves an unset default out, and the resolver takes only null for unset.
const settingsOf = ({ settings }: IWireServerConfig) =>
  ({
    ...settings,
    defaultThreadEnvMode: settings.defaultThreadEnvMode ?? null,
  }) as unknown as ServerSettings;

function projectSettings(context: IWorkspaceContext, fileMode: IEnvMode | null) {
  if (context.Config === null) return null;
  return resolveProjectSettings(
    settingsOf(context.Config),
    (context.Project?.id ?? null) as ProjectId | null,
    context.Project as Parameters<typeof resolveProjectSettings>[2],
    fileMode === null ? null : { defaultThreadEnvMode: fileMode },
  );
}

const defaultOpen = (context: IWorkspaceContext): boolean =>
  context.Config === null ||
  resolveProjectSettings(
    settingsOf(context.Config),
    (context.Project?.id ?? null) as ProjectId | null,
    context.Project as Parameters<typeof resolveProjectSettings>[2],
  ).settings.defaultThreadEnvMode === null;

const isScratch = ({ Config, Project }: IWorkspaceContext): boolean =>
  Project !== undefined &&
  isScratchProject(
    Project as Parameters<typeof isScratchProject>[0],
    Config?.scratchWorkspaceRoot ?? null,
  );

export const tracksFolders = ({ Project }: IWorkspaceContext): boolean =>
  (Project?.trackedFolders?.length ?? 0) > 0;

export function resolveWorkspace(
  held: IDraftWorkspace,
  context: IWorkspaceContext,
): IResolvedWorkspace {
  const file = held.FileMode === "none" ? null : held.FileMode;
  const settings = projectSettings(context, file);
  const scratch = isScratch(context);
  // Follows useWorktreeRepositoryChoices in apps/web/src/hooks: unread folders count as Git.
  const tracksGit = tracksFolders(context) && held.TracksGit !== false;
  const offersModes = !scratch && (held.Head?.IsRepo !== false || tracksGit);
  const configured =
    settings === null
      ? "local"
      : resolveNewThreadEnvMode({
          projectSettings: settings,
          workspaceRoot: context.Project?.workspaceRoot ?? null,
          newProjectsRoot: context.Config?.newProjectsRoot,
          projectHasThreads: context.HasThreads,
        });
  const requested = offersModes ? (held.Mode ?? configured) : "local";
  const mode = held.WorktreePath === null ? requested : "local";
  return {
    Mode: mode,
    WorktreePath: held.WorktreePath,
    Branch: held.Branch,
    FromOrigin:
      mode === "worktree" &&
      (held.FromOrigin ?? settings?.settings.newWorktreesStartFromOrigin ?? false),
    SelectsBase: mode === "worktree",
    OffersModes: offersModes,
    IsScratch: scratch,
    AwaitsFile:
      held.Mode === null &&
      held.WorktreePath === null &&
      held.FileMode === null &&
      !scratch &&
      defaultOpen(context),
  };
}

/** The default a project's `t3.json` gives, from its text. */
export const fileModeOf = (contents: string): IEnvMode | "none" =>
  parseT3ProjectFile(contents)?.defaultThreadEnvMode ?? "none";

/**
 * Follows resolveLiveThreadBranchUpdate in apps/web/src/components/GitActionsControl.logic.ts: the
 * branch a draft holds once its checkout reports `refName`. A detached HEAD, or a worktree's
 * placeholder branch, doesn't replace a named one.
 */
export function liveBranch(held: string | null, refName: string | null): string | null {
  if (held === null) return refName;
  if (refName === null) return held;
  return isTemporaryWorktreeBranch(refName) && !isTemporaryWorktreeBranch(held) ? held : refName;
}

/** Follows resolveDefaultWorktreeBaseBranch in apps/web/src/components/BranchToolbar.logic.ts. */
export const defaultBase = (refs: readonly IBranchRef[]): IBranchRef | null =>
  refs.find((ref) => ref.IsDefault) ?? refs.find((ref) => ref.Current) ?? null;

/** Follows the base half of resolveBranchTriggerLabel in BranchToolbar.logic.ts. */
export function baseLabel({ Branch, FromOrigin }: IResolvedWorkspace, base: IBaseRef | null) {
  if (Branch === null) return "Select ref";
  // Only the server can tell which remote branch a local one follows.
  const fromRemote = FromOrigin && base?.Name === Branch && base.IsRemote === false;
  return fromRemote ? `From ${Branch} (remote)` : `From ${Branch}`;
}

export interface IPreviousWorktree {
  Branch: string | null;
  WorktreePath: string;
}

/** Follows resolvePreviousWorktreeSeed in apps/web/src/components/BranchToolbar.logic.ts. */
export function previousWorktree(
  threads: readonly IWireThreadShell[],
  currentPath: string | null,
): IPreviousWorktree | null {
  let latest: (IPreviousWorktree & { UpdatedAt: number }) | null = null;
  for (const thread of threads) {
    if (thread.worktreePath == null || thread.worktreePath === currentPath) continue;
    if (thread.archivedAt != null) continue;
    const updatedAt = toSortableTimestamp(thread.updatedAt);
    if (updatedAt === null || (latest !== null && updatedAt <= latest.UpdatedAt)) continue;
    latest = { Branch: thread.branch, WorktreePath: thread.worktreePath, UpdatedAt: updatedAt };
  }
  return latest === null ? null : { Branch: latest.Branch, WorktreePath: latest.WorktreePath };
}

/** The worktree a send asks the server to make. `BaseBranch` null leaves the base to the server. */
export interface INewWorktree {
  ProjectCwd: string;
  BaseBranch: string | null;
  FromOrigin: boolean;
}

export const MISSING_BASE = "Select a base branch before sending in New worktree mode.";

/** Follows planComposerTurn in apps/web/src/components/ChatView.logic.ts. */
export function planWorktree(
  workspace: IResolvedWorkspace,
  head: ICheckoutHead | null,
  projectRoot: string,
): INewWorktree | null | "missingBase" {
  if (workspace.Mode !== "worktree") return null;
  if (head?.IsRepo === true && workspace.Branch === null) return "missingBase";
  return {
    ProjectCwd: projectRoot,
    // The project folder isn't a repository, so each tracked one starts from its own default.
    BaseBranch: head?.IsRepo === false ? "HEAD" : workspace.Branch,
    FromOrigin: workspace.FromOrigin,
  };
}

// The labels follow resolveCurrentWorkspaceLabel, resolveEnvModeLabel and
// resolveLockedWorkspaceLabel in apps/web/src/components/BranchToolbar.logic.ts.
export const NEW_WORKTREE_LABEL = "New worktree";

export const currentWorkspaceLabel = (worktreePath: string | null): string =>
  worktreePath === null ? "Current checkout" : "Current worktree";

export const startedWorkspaceLabel = (worktreePath: string | null): string =>
  worktreePath === null
    ? "Local checkout"
    : (worktreePath.split(/[\\/]/).findLast(Boolean) ?? "Worktree");
