import { threadCanChangeProject } from "@t3tools/client-runtime/state/peerLinks";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { foldSearchText } from "@t3tools/shared/path";
import { action, attempt, open, type OpenGenerator } from "treflex";

import type { IEnvironment } from "./Environment";
import { ServerError } from "./Infrastructure/serverError";
import { type IMoveDestination, moveThreadEffect } from "./Infrastructure/threadWorkspace";
import { toast } from "./Infrastructure/toasts";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import { canArchive } from "./Shell";

type IConfig = IEnvironment["Replica"]["Config"];
type IProjects = Readonly<Record<string, IWireProject>>;

// Follows canMoveThreadWorkspace in apps/web/src/state/threadWorkspace.ts.
export const canChangeProject = (config: IConfig, thread: IWireThreadShell): boolean =>
  config?.environment?.capabilities.threadWorkspaceMoves === true &&
  threadCanChangeProject(thread as Parameters<typeof threadCanChangeProject>[0]);

export const isScratch = (config: IConfig, project: IWireProject | undefined): boolean =>
  project !== undefined &&
  isScratchProject(
    project as Parameters<typeof isScratchProject>[0],
    config?.scratchWorkspaceRoot ?? null,
  );

// Follows resolveFolderMove in apps/web/src/components/Sidebar.tsx.
/** Whether a drop on the project's folder can move the threads held: one idle one, from elsewhere. */
export function canDropOnFolder(
  config: IConfig,
  held: readonly IWireThreadShell[],
  project: IWireProject | undefined,
): boolean {
  const [thread] = held;
  return (
    held.length === 1 &&
    thread !== undefined &&
    project !== undefined &&
    canChangeProject(config, thread) &&
    canArchive(thread) &&
    thread.projectId !== project.id &&
    project.archivedAt == null &&
    !isScratch(config, project)
  );
}

// Follows ThreadWorkspaceDialog in apps/web/src/components/chat/ThreadWorkspaceDialog.tsx.
/**
 * The projects a thread can move to that match the search. Its own is among them while it works in
 * a worktree, as a move there takes it out of the worktree.
 */
export function moveDestinations(
  config: IConfig,
  projects: IProjects,
  thread: Pick<IWireThreadShell, "projectId" | "worktreePath">,
  search: string,
): IWireProject[] {
  const query = foldSearchText(search.trim());
  return Object.values(projects).filter(
    (project) =>
      project.archivedAt == null &&
      !isScratch(config, project) &&
      (project.id !== thread.projectId || thread.worktreePath !== null) &&
      (query === "" ||
        foldSearchText(project.title).includes(query) ||
        foldSearchText(project.workspaceRoot).includes(query)),
  );
}

/** Answers why the server refused, or null once the thread has moved. */
export const moveThread = action(
  function* moveThread(
    draft: IEnvironment,
    threadId: string,
    destination: IMoveDestination,
  ): OpenGenerator<string | null> {
    const [failure] = yield* attempt(
      open(
        moveThreadEffect({
          EnvironmentId: draft.EnvironmentId,
          ThreadId: threadId,
          Destination: destination,
        }),
      ),
      ServerError,
    );
    if (failure) return failure.message || "Could not change the workspace.";
    const repaired = "Folder" in destination && destination.Of === "project";
    yield* toast({
      Kind: "success",
      Title: repaired ? "Project folder updated" : "Thread workspace updated",
    });
    return null;
  },
  { whileRunning: "ignore" },
);
