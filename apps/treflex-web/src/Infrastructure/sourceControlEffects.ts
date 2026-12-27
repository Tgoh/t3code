import type {
  GitStackedAction,
  ReviewDiffChangeType,
  WorktreeLayoutCommandKind,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IPublishProvider } from "../publishProviders";

interface IInCheckout extends Effect {
  EnvironmentId: string;
  Cwd: string;
}

interface IOpenWithEditorEffect extends IInCheckout {
  $Type: "openWithEditor";
  Editor: string;
}

export const openWithEditorEffect = defineEffect<IOpenWithEditorEffect, void>("openWithEditor");

interface IRefreshVcsStatusEffect extends IInCheckout {
  $Type: "refreshVcsStatus";
}

export const refreshVcsStatusEffect = defineEffect<IRefreshVcsStatusEffect, void>(
  "refreshVcsStatus",
);

export interface IBranchRef {
  Name: string;
  IsRemote: boolean;
  Current: boolean;
  IsDefault: boolean;
  WorktreePath: string | null;
}

interface IListBranchesEffect extends IInCheckout {
  $Type: "listBranches";
  Query: string;
  /** Where the next page starts, as the last one gave it. */
  Cursor?: number;
  /** Reads the refs again, past the server's snapshot. */
  Refresh?: true;
}

export interface IBranchPage {
  Refs: IBranchRef[];
  NextCursor: number | null;
  Total: number;
}

export const listBranchesEffect = defineEffect<IListBranchesEffect, IBranchPage>("listBranches");

interface ITracksGitEffect extends Effect {
  $Type: "tracksGit";
  EnvironmentId: string;
  ProjectId: string;
}

/** Whether any folder the project covers is a Git repository now. */
export const tracksGitEffect = defineEffect<ITracksGitEffect, boolean>("tracksGit");

interface IHoldsBranchEffect extends IInCheckout {
  $Type: "holdsBranch";
  RefName: string;
}

/** Whether the worktree at `Cwd` still has the branch checked out. */
export const holdsBranchEffect = defineEffect<IHoldsBranchEffect, boolean>("holdsBranch");

export interface IResolvedPullRequest {
  Number: number;
  Title: string;
  Url: string;
  BaseBranch: string;
  HeadBranch: string;
  State: "open" | "closed" | "merged";
}

interface IResolvePullRequestEffect extends IInCheckout {
  $Type: "resolvePullRequest";
  Reference: string;
}

export const resolvePullRequestEffect = defineEffect<
  IResolvePullRequestEffect,
  IResolvedPullRequest
>("resolvePullRequest");

interface ICheckoutPullRequestEffect extends IInCheckout {
  $Type: "checkoutPullRequest";
  Reference: string;
  /** The thread the new worktree is for, or null to check out in the project's own folder. */
  WorktreeFor: string | null;
}

export interface ICheckedOutPullRequest {
  Url: string;
  Branch: string;
  WorktreePath: string | null;
  /** False when local commits or edits kept the checkout off the pull request's latest commit. */
  IsOnHead: boolean;
}

export const checkoutPullRequestEffect = defineEffect<
  ICheckoutPullRequestEffect,
  ICheckedOutPullRequest
>("checkoutPullRequest");

interface ISwitchBranchEffect extends IInCheckout {
  $Type: "switchBranch";
  RefName: string;
  Create: boolean;
}

/** Returns the branch now checked out, which differs from `RefName` for a remote ref. */
export const switchBranchEffect = defineEffect<ISwitchBranchEffect, string | null>("switchBranch");

export interface IGitActionOutcome {
  Title: string;
  Description: string | null;
  Branch: string | null;
  PrUrl: string | null;
  PrCreated: boolean;
  CommitCreated: boolean;
}

/** A failure after the action created a branch, which stock's commit dialog keeps its files for. */
export interface IGitActionFailure {
  Failed: string;
  CreatedBranch: string;
}

export interface IGitActionCancelled {
  Cancelled: true;
  /** The branch the action made and left checked out, or null. */
  Branch: string | null;
}

export type IGitActionResult = IGitActionOutcome | IGitActionFailure | IGitActionCancelled;

export interface IGitActionRequest {
  EnvironmentId: string;
  Cwd: string;
  ActionId: string;
  Action: GitStackedAction;
  CommitMessage: string | null;
  FeatureBranch: boolean;
  ExpectedBranch: string | null;
  FilePaths: string[] | null;
  /** Null for a draft, which the server has no thread for. */
  ThreadId: string | null;
}

interface IGitActionEffect extends Effect, IGitActionRequest {
  $Type: "gitAction";
}

export const gitActionEffect = defineEffect<IGitActionEffect, IGitActionResult>("gitAction");

interface IPullEffect extends IInCheckout {
  $Type: "pull";
}

export const pullEffect = defineEffect<
  IPullEffect,
  { Pulled: boolean; RefName: string; Upstream: string | null }
>("pull");

/** The branch's changes against its base, or what isn't committed yet. */
export type IDiffSource = "branch-range" | "working-tree";

/** A changed file, which a comparison lists without its patch. */
export interface IDiffFile {
  Path: string;
  PreviousPath: string | null;
  ChangeType: ReviewDiffChangeType | null;
  Additions: number;
  Deletions: number;
  /** Changes with the file's content, or null when the server doesn't give one. */
  Fingerprint: string | null;
}

export interface IBranchDiff {
  /** The whole patch, or "" when `Files` stands in for it. */
  Diff: string;
  HeadRef: string | null;
  BaseRef: string | null;
  Truncated: boolean;
  /** The changed files, whose patches `filePatches` reads. */
  Files?: IDiffFile[];
  /** The commit the base ref resolved to, which a file's read takes back. */
  MergeBase?: string;
  /** Untracked files are still to come, from a read with `CompletionToken`. */
  Incomplete?: true;
  CompletionToken?: string;
}

interface IBranchDiffEffect extends IInCheckout {
  $Type: "branchDiff";
  Source: IDiffSource;
  IgnoreWhitespace: boolean;
  /** Answers with the tracked files, before it looks for untracked ones. */
  TrackedOnly?: true;
  CompletionToken?: string;
}

export const branchDiffEffect = defineEffect<IBranchDiffEffect, IBranchDiff>("branchDiff");

export interface IReadPatch {
  Path: string;
  Diff: string;
  Truncated: boolean;
  Fingerprint: string | null;
}

interface IFilePatchesEffect extends IInCheckout {
  $Type: "filePatches";
  Source: IDiffSource;
  IgnoreWhitespace: boolean;
  BaseRef: string | null;
  MergeBase: string | null;
  /** At most what `reviewFileGroupSize` puts in one read. */
  Files: IDiffFile[];
}

/** Some files' patches. A file missing from the answer couldn't be read. */
export const filePatchesEffect = defineEffect<IFilePatchesEffect, IReadPatch[]>("filePatches");

export interface IBranchChanges {
  Insertions: number;
  Deletions: number;
  BaseRef: string | null;
  /** The comparison they total, which the diff panel opens on. */
  Compared?: { IgnoreWhitespace: boolean; Diff: IBranchDiff };
}

interface IBranchChangesEffect extends IInCheckout {
  $Type: "branchChanges";
  IgnoreWhitespace: boolean;
}

/** The branch comparison's totals without its patches; null when the server gives no file stats. */
export const branchChangesEffect = defineEffect<IBranchChangesEffect, IBranchChanges | null>(
  "branchChanges",
);

interface IInitGitEffect extends IInCheckout {
  $Type: "initGit";
}

export const initGitEffect = defineEffect<IInitGitEffect, void>("initGit");

interface IPublishProvidersEffect extends Effect {
  $Type: "publishProviders";
  EnvironmentId: string;
}

export const publishProvidersEffect = defineEffect<IPublishProvidersEffect, IPublishProvider[]>(
  "publishProviders",
);

interface IPublishHostEffect extends IInCheckout {
  $Type: "publishHost";
  Provider: string;
}

/** The host a repository would be created on, for a provider whose host the checkout decides. */
export const publishHostEffect = defineEffect<IPublishHostEffect, string | null>("publishHost");

export interface IPublishRequest {
  Provider: string;
  Repository: string;
  Visibility: "private" | "public";
  RemoteName: string;
  Protocol: "ssh" | "https";
}

export interface IPublished {
  Provider: string;
  Repository: string;
  Url: string;
  RemoteName: string;
  Branch: string;
  /** False when the repository was made and its remote added, with no commit to push. */
  Pushed: boolean;
}

interface IPublishRepositoryEffect extends IInCheckout, IPublishRequest {
  $Type: "publishRepository";
  /** The host shown to the person; the server refuses if it would use another. */
  ExpectedHost: string | null;
}

export const publishRepositoryEffect = defineEffect<IPublishRepositoryEffect, IPublished>(
  "publishRepository",
);

export interface ILayoutCommand {
  Kind: WorktreeLayoutCommandKind;
  Command: string;
}

interface IProjectLayoutEffect extends Effect {
  EnvironmentId: string;
  ProjectId: string;
}

interface IUnapprovedLayoutEffect extends IProjectLayoutEffect {
  $Type: "unapprovedLayout";
}

/** The project's own worktree commands that nobody has approved as they're written now. */
export const unapprovedLayoutEffect = defineEffect<IUnapprovedLayoutEffect, ILayoutCommand[]>(
  "unapprovedLayout",
);

interface IApproveLayoutEffect extends IProjectLayoutEffect {
  $Type: "approveLayout";
  Commands: ILayoutCommand[];
}

export const approveLayoutEffect = defineEffect<IApproveLayoutEffect, void>("approveLayout");

interface IRunScriptEffect extends IInCheckout {
  $Type: "runScript";
  ThreadId: string;
  TerminalId: string;
  WorktreePath: string | null;
  ProjectRoot: string;
  Command: string;
  /** The terminal id is one the server doesn't have. */
  NewShell: boolean;
  StopOnSettle: boolean;
}

export const runScriptEffect = defineEffect<IRunScriptEffect, void>("runScript");
