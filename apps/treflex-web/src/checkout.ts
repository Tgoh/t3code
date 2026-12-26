import { getData, type Entity, type SelectorGenerator } from "treflex";

export interface ICheckout {
  EnvironmentId: string;
  ThreadId: string;
  ProjectId: string;
  Cwd: string;
  ProjectRoot: string;
  WorktreePath: string | null;
}

export interface IThreadPart<S = any> extends Entity<S> {
  EnvironmentId: string;
  ThreadId: string;
}

/** Null until both the thread and its project have arrived, and always for a new-thread draft. */
export function* checkout(draft: IThreadPart): SelectorGenerator<ICheckout | null> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId]?.Thread;
  if (replica === undefined || thread == null) return null;
  const root = replica.Shell.Projects[thread.projectId]?.workspaceRoot;
  if (root === undefined) return null;
  return {
    EnvironmentId: draft.EnvironmentId,
    ThreadId: draft.ThreadId,
    ProjectId: thread.projectId,
    Cwd: thread.worktreePath ?? root,
    ProjectRoot: root,
    WorktreePath: thread.worktreePath,
  };
}

/** Where the person is, the page over the thread included. Work that finishes later moves them only if it's unchanged. */
export function* shownPlace(draft: Entity<any>): SelectorGenerator<string> {
  const selection = yield* getData(draft, "Selection");
  return JSON.stringify([selection?.SelectedThreadId ?? null, selection?.View ?? null]);
}

export function* threadShown(draft: IThreadPart): SelectorGenerator<boolean> {
  const selection = yield* getData(draft, "Selection");
  return selection?.SelectedThreadId === draft.ThreadId && selection.View === null;
}
