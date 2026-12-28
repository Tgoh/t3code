import type {
  ProjectTrackedFolder,
  WorkspaceFolder,
  WorkspaceScannedFolder,
  WorktreeLayoutCommand,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  open,
  type OpenGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IEnvironment } from "./Environment";
import { projectCommandEffect, withCommandId } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import {
  approveLayoutEffect,
  type ILayoutApprovalChange,
  layoutCommandsEffect,
  listFoldersEffect,
  scanFoldersEffect,
} from "./Infrastructure/sourceControlEffects";
import { toastFailure } from "./Infrastructure/toasts";

/** What the server finds on disk for a project's Repositories section. */
export interface IProjectFolders extends Entity<IProjectFolders> {
  /** Null until they're read. */
  Folders: readonly WorkspaceFolder[] | null;
  Error: string | null;
  Scanned: readonly WorkspaceScannedFolder[];
}

export const unreadFolders = (): Omit<IProjectFolders, "$Id"> => ({
  Folders: null,
  Error: null,
  Scanned: [],
});

export const ProjectFolders = createProvider<IProjectFolders>("ProjectFolders", {
  component: true,
});

export const readFolders = action(
  function* readFolders(
    draft: IProjectFolders,
    environmentId: string,
    projectId: string,
  ): ActionGenerator {
    const [failure, folders] = yield* attempt(
      listFoldersEffect({ EnvironmentId: environmentId, ProjectId: projectId }),
      ServerError,
    );
    if (!failure) draft.Folders = folders;
    draft.Error = failure ? failure.message : null;
  },
  { whileRunning: "restart" },
);

export const scanFolders = action(
  function* scanFolders(
    draft: IProjectFolders,
    environmentId: string,
    root: string,
  ): ActionGenerator {
    const [failure, scanned] = yield* attempt(
      scanFoldersEffect({ EnvironmentId: environmentId, WorkspaceRoot: root }),
      ServerError,
    );
    if (!failure) draft.Scanned = scanned;
  },
  { whileRunning: "restart" },
);

/** Answers with why the server refused, for the dialog to show: toasts sit under an open dialog. */
export const addTrackedFolder = action(function* addTrackedFolder(
  draft: IEnvironment,
  projectId: string,
  folder: ProjectTrackedFolder,
): OpenGenerator<string | null> {
  const [failure] = yield* attempt(
    open(
      withCommandId((commandId) =>
        projectCommandEffect({
          EnvironmentId: draft.EnvironmentId,
          ProjectId: projectId,
          CommandId: commandId,
          Command: { Kind: "trackFolder", Folder: folder },
        }),
      ),
    ),
    ServerError,
  );
  return failure ? failure.message : null;
});

/** The commands a project's `t3.json` sets worktrees up with, and whether they may run. */
export interface IWorktreeLayout extends Entity<IWorktreeLayout> {
  /** Null until they're read. */
  Commands: readonly WorktreeLayoutCommand[] | null;
  Error: string | null;
}

export const unreadLayout = (): Omit<IWorktreeLayout, "$Id"> => ({ Commands: null, Error: null });

export const WorktreeLayout = createProvider<IWorktreeLayout>("WorktreeLayout", {
  component: true,
});

export const readLayout = action(
  function* readLayout(
    draft: IWorktreeLayout,
    environmentId: string,
    projectId: string,
  ): ActionGenerator {
    const [failure, commands] = yield* attempt(
      layoutCommandsEffect({ EnvironmentId: environmentId, ProjectId: projectId }),
      ServerError,
    );
    if (!failure) draft.Commands = commands;
    draft.Error = failure ? failure.message : null;
  },
  { whileRunning: "restart" },
);

/** Approves a command by the text that was on screen, or withdraws its approval with null. */
export const changeLayoutApproval = action(function* changeLayoutApproval(
  draft: IEnvironment,
  projectId: string,
  change: ILayoutApprovalChange,
): ActionGenerator {
  const [failure] = yield* attempt(
    approveLayoutEffect({
      EnvironmentId: draft.EnvironmentId,
      ProjectId: projectId,
      Commands: [change],
    }),
    ServerError,
  );
  if (failure) {
    yield* toastFailure(
      change.Command === null ? "Could not revoke the approval" : "Could not approve the command",
      failure,
    );
  }
});
