import { getInitialServerConfig, request } from "@t3tools/client-runtime/rpc";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  type EditorId,
  EnvironmentId,
  GitRefName,
  ProjectId,
  type ReviewDiffFileInput,
  type ReviewDiffFileStat,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  type ReviewDiffPreviewSource,
  SourceControlProviderKind,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
} from "@t3tools/shared/projectScripts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { implementation } from "treflex";

import { pairBaseRefs } from "../baseRefs";
import { publishProviders } from "../publishProviders";
import { inEnvironment } from "./commandsImpl";
import { isServerError, thrownOf } from "./serverError";
import {
  filesystem,
  git,
  type IFolder,
  runCommand,
  runTracked,
  settleCommand,
  sourceControl,
  stackedAction,
  takeCancelled,
  vcs,
} from "./sourceControl";
import {
  approveLayoutEffect,
  baseRefsEffect,
  branchChangesEffect,
  branchCommitsEffect,
  branchDiffEffect,
  checkoutPullRequestEffect,
  diffFileContentsEffect,
  filePatchesEffect,
  gitActionEffect,
  holdsBranchEffect,
  type IBranchDiff,
  type IDiffFile,
  type IDiffSource,
  initGitEffect,
  type IReadPatch,
  layoutCommandsEffect,
  listBranchesEffect,
  listFoldersEffect,
  openWithEditorEffect,
  publishHostEffect,
  publishProvidersEffect,
  publishRepositoryEffect,
  pullEffect,
  reachedRepositoriesEffect,
  refreshVcsStatusEffect,
  resolvePullRequestEffect,
  runScriptEffect,
  scanFoldersEffect,
  switchBranchEffect,
  tracksGitEffect,
  unapprovedLayoutEffect,
} from "./sourceControlEffects";

const BRANCH_LIMIT = 100;

export const openWithEditorImpl = implementation(openWithEditorEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.shellOpenInEditor, {
      cwd: input.Cwd,
      editor: input.Editor as EditorId,
      position: {},
    }),
  );
});

export const refreshVcsStatusImpl = implementation(refreshVcsStatusEffect, async (input) => {
  await runCommand(vcs.refreshStatus, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: { cwd: input.Cwd },
  });
});

export const listBranchesImpl = implementation(listBranchesEffect, async (input) => {
  const query = input.Query.trim();
  const result = await runCommand(vcs.readRefs, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: {
      cwd: input.Cwd,
      limit: BRANCH_LIMIT,
      ...(query === "" ? {} : { query: query.slice(0, 256) }),
      ...(input.Cursor === undefined ? {} : { cursor: input.Cursor }),
      ...(input.Refresh === undefined ? {} : { refresh: input.Refresh }),
    },
  });
  return {
    Refs: result.refs.map((ref) => ({
      Name: ref.name,
      IsRemote: ref.isRemote === true,
      Current: ref.current,
      IsDefault: ref.isDefault,
      WorktreePath: ref.worktreePath,
    })),
    NextCursor: result.nextCursor,
    Total: result.totalCount,
  };
});

// Follows resolveConfirmedSelectedRef in apps/web/src/components/BranchToolbar.logic.ts.
export const holdsBranchImpl = implementation(holdsBranchEffect, async (input) => {
  const { refs } = await runCommand(vcs.readRefs, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: { cwd: input.Cwd, query: input.RefName, refKind: "local", limit: 1 },
  });
  return refs.some(
    (ref) =>
      ref.name === input.RefName &&
      ref.isRemote !== true &&
      (ref.current || ref.worktreePath === input.Cwd),
  );
});

export const tracksGitImpl = implementation(tracksGitEffect, async (input) => {
  const { folders } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.workspaceListFolders, { projectId: ProjectId.make(input.ProjectId) }),
  );
  return folders.some((folder) => folder.state === "git");
});

// Follows `taskFolderQuery` and `projectFoldersQuery` in apps/web/src/components/DiffPanel.tsx.
export const reachedRepositoriesImpl = implementation(
  reachedRepositoriesEffect,
  async (input, action) => {
    if (input.WorktreePath !== null) {
      const { taskFolder } = await inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.workspaceTaskFolder, { worktreePath: input.WorktreePath }),
        action?.signal,
      );
      return {
        Repositories: (taskFolder?.repositories ?? []).map((repository) => ({
          RepositoryPath: repository.repositoryPath,
          Name: repository.name,
          Cwd: repository.worktreePath,
        })),
        FolderIsRepository: taskFolder?.projectIsWorktree ?? true,
      };
    }
    const [{ folders }, status] = await Promise.all([
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.workspaceListFolders, { projectId: ProjectId.make(input.ProjectId) }),
        action?.signal,
      ),
      runCommand(vcs.refreshStatus, {
        environmentId: EnvironmentId.make(input.EnvironmentId),
        input: { cwd: input.Cwd, localOnly: true },
      }),
    ]);
    return {
      Repositories: folders
        .filter((folder) => folder.state === "git" && folder.path !== input.Cwd)
        .map((folder) => ({ RepositoryPath: folder.path, Name: folder.name, Cwd: folder.path })),
      FolderIsRepository: "omitted" in status || status.isRepo,
    };
  },
);

export const branchCommitsImpl = implementation(branchCommitsEffect, async (input, action) => {
  const { commits, truncated } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.reviewGetBranchCommits, {
      cwd: input.Cwd,
      ...(input.BaseRef === null ? {} : { baseRef: GitRefName.make(input.BaseRef) }),
    }),
    action?.signal,
  );
  return {
    Commits: commits.map((commit) => ({
      Sha: commit.sha,
      Subject: commit.subject,
      CommittedAt: commit.committedAt,
    })),
    Truncated: truncated,
  };
});

// Follows `localBranchRefs` and `remoteBranchRefs` in apps/web/src/components/DiffPanel.tsx.
export const baseRefsImpl = implementation(baseRefsEffect, async (input) => {
  const query = input.Query.trim();
  const read = (refKind: "local" | "remote") =>
    runCommand(vcs.readRefs, {
      environmentId: EnvironmentId.make(input.EnvironmentId),
      input: {
        cwd: input.Cwd,
        includeMatchingRemoteRefs: true,
        refKind,
        limit: BRANCH_LIMIT,
        ...(query === "" ? {} : { query: query.slice(0, 256) }),
      },
    });
  const [local, remote] = await Promise.all([read("local"), read("remote")]);
  return pairBaseRefs(
    local.refs.filter((ref) => ref.name !== input.Head),
    remote.refs,
  );
});

export const resolvePullRequestImpl = implementation(resolvePullRequestEffect, async (input) => {
  const { pullRequest } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.gitResolvePullRequest, { cwd: input.Cwd, reference: input.Reference }),
  );
  return {
    Number: pullRequest.number,
    Title: pullRequest.title,
    Url: pullRequest.url,
    BaseBranch: pullRequest.baseBranch,
    HeadBranch: pullRequest.headBranch,
    State: pullRequest.state,
  };
});

export const checkoutPullRequestImpl = implementation(checkoutPullRequestEffect, async (input) => {
  const prepared = await runCommand(git.preparePullRequestThread, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: {
      cwd: input.Cwd,
      reference: input.Reference,
      ...(input.WorktreeFor === null
        ? { mode: "local" as const }
        : { mode: "worktree" as const, threadId: ThreadId.make(input.WorktreeFor) }),
    },
  });
  return {
    Url: prepared.pullRequest.url,
    Branch: prepared.branch,
    WorktreePath: prepared.worktreePath,
    IsOnHead: prepared.isOnPullRequestHead,
  };
});

export const switchBranchImpl = implementation(switchBranchEffect, async (input) => {
  const environmentId = EnvironmentId.make(input.EnvironmentId);
  if (input.Create) {
    const created = await runCommand(vcs.createRef, {
      environmentId,
      input: { cwd: input.Cwd, refName: input.RefName, switchRef: true },
    });
    return created.refName;
  }
  const switched = await runCommand(vcs.switchRef, {
    environmentId,
    input: { cwd: input.Cwd, refName: input.RefName },
  });
  return switched.refName;
});

async function isCheckedOut(folder: IFolder, branch: string): Promise<boolean> {
  const status = await settleCommand(vcs.refreshStatus, {
    environmentId: EnvironmentId.make(folder.EnvironmentId),
    input: { cwd: folder.Cwd, localOnly: true },
  });
  return (
    status._tag === "Success" && !("omitted" in status.value) && status.value.refName === branch
  );
}

export const gitActionImpl = implementation(gitActionEffect, async (input) => {
  let createdBranch: string | undefined;
  const settled = await settleCommand(stackedAction(input), {
    actionId: input.ActionId,
    action: input.Action,
    ...(input.CommitMessage === null ? {} : { commitMessage: input.CommitMessage }),
    ...(input.FeatureBranch ? { featureBranch: true } : {}),
    ...(input.ExpectedBranch === null ? {} : { expectedBranch: input.ExpectedBranch }),
    ...(input.FilePaths === null ? {} : { filePaths: input.FilePaths }),
    ...(input.ThreadId === null ? {} : { threadId: ThreadId.make(input.ThreadId) }),
    onProgress: (event) => {
      if ("createdBranch" in event && event.createdBranch !== undefined) {
        createdBranch = event.createdBranch;
      }
    },
  });
  const cancelled = takeCancelled(input.ActionId);
  if (settled._tag === "Failure") {
    if (cancelled && isAtomCommandInterrupted(settled)) {
      const kept = createdBranch !== undefined && (await isCheckedOut(input, createdBranch));
      return { Cancelled: true, Branch: kept ? createdBranch! : null };
    }
    const error = thrownOf(settled.cause);
    if (createdBranch === undefined || !isServerError(error)) throw error;
    return { Failed: error.message, CreatedBranch: createdBranch };
  }
  const result = settled.value;
  return {
    Title: result.toast.title,
    Description: result.toast.description ?? null,
    Branch: result.branch.status === "created" ? (result.branch.name ?? null) : null,
    PrUrl: result.pr.url ?? null,
    PrCreated: result.pr.status === "created",
    CommitCreated: result.commit.status === "created",
  };
});

export const pullImpl = implementation(pullEffect, async (input) => {
  const result = await runTracked(
    input,
    { operation: "pull", label: "Pulling latest changes..." },
    vcs.pull,
    { environmentId: EnvironmentId.make(input.EnvironmentId), input: { cwd: input.Cwd } },
  );
  return {
    Pulled: result.status === "pulled",
    RefName: result.refName,
    Upstream: result.upstreamRef ?? null,
  };
});

const diffFile = (file: ReviewDiffFileStat): IDiffFile => ({
  Path: file.path,
  PreviousPath: file.previousPath,
  ChangeType: file.changeType ?? null,
  Additions: file.additions,
  Deletions: file.deletions,
  Fingerprint: file.fingerprint ?? null,
});

function comparison(preview: ReviewDiffPreviewResult, kind: IDiffSource): IBranchDiff {
  const source = preview.sources.find((held) => held.kind === kind);
  const deferred = source?.patchesDeferred === true || source?.truncated === true;
  const files = deferred ? (source.files ?? []) : [];
  return {
    Diff: files.length > 0 ? "" : (source?.diff ?? ""),
    HeadRef: source?.headRef ?? null,
    BaseRef: source?.baseRef ?? null,
    Truncated: source?.truncated ?? false,
    ...(files.length > 0 ? { Files: files.map(diffFile) } : {}),
    ...(source?.mergeBase === undefined ? {} : { MergeBase: source.mergeBase }),
    ...(preview.incomplete === true ? { Incomplete: true as const } : {}),
    ...(preview.completionToken === undefined ? {} : { CompletionToken: preview.completionToken }),
    ...(source?.commitSubject === undefined ? {} : { CommitSubject: source.commitSubject }),
  };
}

export const branchDiffImpl = implementation(branchDiffEffect, async (input, action) => {
  const preview = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.reviewGetDiffPreview, {
      cwd: input.Cwd,
      ...(input.Source === "commit"
        ? { commitSha: input.CommitSha }
        : { sourceKind: input.Source }),
      ...(input.BaseRef === undefined ? {} : { baseRef: GitRefName.make(input.BaseRef) }),
      ignoreWhitespace: input.IgnoreWhitespace,
      metadataOnly: true,
      includeFileFingerprints: true,
      ...(input.TrackedOnly ? { trackedOnly: true } : {}),
      ...(input.CompletionToken === undefined ? {} : { completionToken: input.CompletionToken }),
    }),
    action?.signal,
  );
  return comparison(preview, input.Source);
});

// Follows `createReviewEnvironmentAtoms` in packages/client-runtime/src/state/review.ts.
const patchReads = Semaphore.makeUnsafe(4);

export const filePatchesImpl = implementation(filePatchesEffect, (input, action) => {
  const read = (files: Pick<ReviewDiffPreviewInput, "file" | "files">) =>
    request(WS_METHODS.reviewGetDiffPreview, {
      cwd: input.Cwd,
      ignoreWhitespace: input.IgnoreWhitespace,
      includeFileFingerprints: true,
      ...(input.CommitSha === undefined ? {} : { commitSha: input.CommitSha }),
      ...(input.BaseRef === null ? {} : { baseRef: GitRefName.make(input.BaseRef) }),
      ...(input.MergeBase === null ? {} : { mergeBase: input.MergeBase }),
      ...files,
    }).pipe(
      // The server takes longer to stop Git than to finish, and holds up the next scope's read.
      Effect.uninterruptible,
      patchReads.withPermit,
      Effect.map((result) => result.sources.filter((source) => source.kind === input.Source)),
    );
  const asked = (file: IDiffFile): ReviewDiffFileInput => ({
    path: file.Path,
    previousPath: file.PreviousPath,
    sourceKind: input.Source,
    ...(file.ChangeType === null ? {} : { changeType: file.ChangeType }),
  });
  const patch = (file: IDiffFile, source: ReviewDiffPreviewSource): IReadPatch => ({
    Path: file.Path,
    Diff: source.diff,
    Truncated: source.truncated,
    Fingerprint: source.files?.find((stat) => stat.path === file.Path)?.fingerprint ?? null,
  });
  const readAlone = (file: IDiffFile) =>
    read({ file: asked(file) }).pipe(
      Effect.map((sources) => (sources[0] === undefined ? [] : [patch(file, sources[0])])),
      Effect.orElseSucceed((): IReadPatch[] => []),
    );
  const readAll = Effect.gen(function* () {
    const found: IReadPatch[] = [];
    let rest = input.Files;
    const config = rest.length > 1 ? yield* getInitialServerConfig() : null;
    while (rest.length > 1 && config?.environment.capabilities.reviewFileGroups === true) {
      const sources = yield* read({ files: rest.map(asked) }).pipe(Effect.orElseSucceed(() => []));
      const left: IDiffFile[] = [];
      for (const file of rest) {
        const source = sources.find((held) =>
          held.files?.some(
            (stat) => stat.path === file.Path && stat.previousPath === file.PreviousPath,
          ),
        );
        if (source === undefined) left.push(file);
        else found.push(patch(file, source));
      }
      if (left.length === rest.length) break;
      rest = left;
    }
    const alone = yield* Effect.forEach(rest, readAlone, { concurrency: "unbounded" });
    return [...found, ...alone.flat()];
  });
  return inEnvironment(input.EnvironmentId, readAll, action?.signal);
});

export const diffFileContentsImpl = implementation(
  diffFileContentsEffect,
  async (input, action) => {
    const { oldContents, newContents } = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.reviewGetDiffFileContents, {
        cwd: input.Cwd,
        sourceKind: input.Source,
        changeType: input.ChangeType,
        baseRef: input.BaseRef === null ? null : GitRefName.make(input.BaseRef),
        headRef: input.HeadRef === null ? null : GitRefName.make(input.HeadRef),
        oldPath: input.OldPath,
        newPath: input.NewPath,
      }),
      action?.signal,
    );
    return { Old: oldContents, New: newContents };
  },
);

export const branchChangesImpl = implementation(branchChangesEffect, async (input, action) => {
  const preview = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.reviewGetDiffPreview, {
      cwd: input.Cwd,
      ignoreWhitespace: input.IgnoreWhitespace,
      metadataOnly: true,
      includeFileFingerprints: true,
      sourceKind: "branch-range",
    }),
    action?.signal,
  );
  const source = preview.sources.find((held) => held.kind === "branch-range");
  if (source?.files === undefined) return null;
  return {
    Insertions: source.files.reduce((sum, file) => sum + file.additions, 0),
    Deletions: source.files.reduce((sum, file) => sum + file.deletions, 0),
    BaseRef: source.baseRef,
    Compared: {
      IgnoreWhitespace: input.IgnoreWhitespace,
      Diff: comparison(preview, "branch-range"),
    },
  };
});

export const initGitImpl = implementation(initGitEffect, async (input) => {
  await runTracked(input, { operation: "init", label: "Initializing repository" }, vcs.init, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: { cwd: input.Cwd },
  });
});

export const publishProvidersImpl = implementation(publishProvidersEffect, async (input) =>
  publishProviders(
    await inEnvironment(input.EnvironmentId, request(WS_METHODS.serverDiscoverSourceControl, {})),
  ),
);

export const publishHostImpl = implementation(publishHostEffect, async (input) => {
  const { host } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.sourceControlPublishHost, {
      cwd: input.Cwd,
      provider: SourceControlProviderKind.make(input.Provider),
    }),
  );
  return host;
});

export const publishRepositoryImpl = implementation(publishRepositoryEffect, async (input) => {
  const published = await runTracked(
    input,
    { operation: "publish_repository", label: "Publishing repository" },
    sourceControl.publishRepository,
    {
      environmentId: EnvironmentId.make(input.EnvironmentId),
      input: {
        cwd: input.Cwd,
        provider: SourceControlProviderKind.make(input.Provider),
        repository: input.Repository,
        visibility: input.Visibility,
        ...(input.ExpectedHost === null ? {} : { expectedHost: input.ExpectedHost }),
        remoteName: input.RemoteName,
        protocol: input.Protocol,
      },
    },
  );
  return {
    Provider: published.repository.provider,
    Repository: published.repository.nameWithOwner,
    Url: published.repository.url,
    RemoteName: published.remoteName,
    Branch: published.branch,
    Pushed: published.status === "pushed",
  };
});

export const runScriptImpl = implementation(runScriptEffect, async (input) => {
  const ids = { threadId: input.ThreadId, terminalId: input.TerminalId };
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.terminalOpen, {
      ...ids,
      cwd: input.Cwd,
      worktreePath: input.WorktreePath,
      ...(input.NewShell ? { cols: 120, rows: 30 } : {}),
      stopOnSettle: input.StopOnSettle,
      env: projectScriptRuntimeEnv({
        project: { cwd: input.ProjectRoot },
        worktreePath: input.WorktreePath,
      }),
    }),
  );
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.terminalWrite, {
      ...ids,
      data: input.KeepInHistory ? `${input.Command}\r` : projectScriptTerminalInput(input.Command),
    }),
  );
});

export const unapprovedLayoutImpl = implementation(unapprovedLayoutEffect, async (input) => {
  const { commands } = await runCommand(filesystem.readLayoutCommands, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: { projectId: ProjectId.make(input.ProjectId) },
  });
  return commands
    .filter((command) => !command.approved)
    .map(({ kind, command }) => ({ Kind: kind, Command: command }));
});

export const layoutCommandsImpl = implementation(layoutCommandsEffect, async (input) => {
  const { commands } = await runCommand(filesystem.readLayoutCommands, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: { projectId: ProjectId.make(input.ProjectId) },
  });
  return commands;
});

export const listFoldersImpl = implementation(listFoldersEffect, async (input, action) => {
  const { folders } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.workspaceListFolders, { projectId: ProjectId.make(input.ProjectId) }),
    action?.signal,
  );
  return folders;
});

export const scanFoldersImpl = implementation(scanFoldersEffect, async (input, action) => {
  const { folders } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.workspaceScanFolders, { workspaceRoot: input.WorkspaceRoot }),
    action?.signal,
  );
  return folders;
});

export const approveLayoutImpl = implementation(approveLayoutEffect, async (input) => {
  await runCommand(filesystem.approveLayoutCommands, {
    environmentId: EnvironmentId.make(input.EnvironmentId),
    input: {
      projectId: ProjectId.make(input.ProjectId),
      approvals: input.Commands.map(({ Kind, Command }) => ({ kind: Kind, command: Command })),
    },
  });
});

export const sourceControlImplementations = [
  unapprovedLayoutImpl,
  layoutCommandsImpl,
  listFoldersImpl,
  scanFoldersImpl,
  approveLayoutImpl,
  openWithEditorImpl,
  refreshVcsStatusImpl,
  listBranchesImpl,
  holdsBranchImpl,
  tracksGitImpl,
  reachedRepositoriesImpl,
  branchCommitsImpl,
  baseRefsImpl,
  resolvePullRequestImpl,
  checkoutPullRequestImpl,
  switchBranchImpl,
  gitActionImpl,
  pullImpl,
  branchDiffImpl,
  filePatchesImpl,
  diffFileContentsImpl,
  branchChangesImpl,
  initGitImpl,
  publishProvidersImpl,
  publishHostImpl,
  publishRepositoryImpl,
  runScriptImpl,
];
