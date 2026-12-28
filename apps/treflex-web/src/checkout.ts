import { sideChatHasStarted } from "@t3tools/client-runtime/unconfirmed-side-chat-fork";
import { getData, type Entity, type SelectorGenerator } from "treflex";

import type { IWireThreadShell } from "./Infrastructure/wire";

export interface ICheckout {
  EnvironmentId: string;
  ThreadId: string;
  ProjectId: string;
  Cwd: string;
  ProjectRoot: string;
  WorktreePath: string | null;
  /** A new thread's, before it is sent. */
  IsDraft: boolean;
}

export interface IThreadPart<S = any> extends Entity<S> {
  EnvironmentId: string;
  ThreadId: string;
}

/** Null until the thread, or a new thread's draft, and its project have arrived. */
export function* checkout(draft: IThreadPart): SelectorGenerator<ICheckout | null> {
  const replica = yield* getData(draft, "Replica");
  if (replica === undefined) return null;
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  const draftProjectId = session?.NewThreadProjectId ?? null;
  const thread = replica.OpenThreads[draft.ThreadId]?.Thread;
  const projectId = draftProjectId ?? thread?.projectId;
  const root = projectId === undefined ? undefined : replica.Shell.Projects[projectId];
  if (projectId === undefined || root === undefined) return null;
  const isDraft = draftProjectId !== null;
  const worktreePath = (isDraft ? session?.Workspace?.WorktreePath : thread?.worktreePath) ?? null;
  return {
    EnvironmentId: draft.EnvironmentId,
    ThreadId: draft.ThreadId,
    ProjectId: projectId,
    Cwd: worktreePath ?? root.workspaceRoot,
    ProjectRoot: root.workspaceRoot,
    WorktreePath: worktreePath,
    IsDraft: isDraft,
  };
}

/** Whether the thread is still a new thread's draft, which the server has never heard of. */
export function* unsent(draft: IThreadPart): SelectorGenerator<boolean> {
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  return session?.NewThreadProjectId != null;
}

/** Whether the server has a thread's first message or run, so it's no longer only made. */
export const threadStarted = (thread: IWireThreadShell | undefined): boolean =>
  thread !== undefined &&
  sideChatHasStarted({
    latestRun: thread.latestRunId,
    latestUserMessageAt: thread.latestUserMessageAt,
  });

/** Where the person is, the page over the thread included. Work that finishes later moves them only if it's unchanged. */
export function* shownPlace(draft: Entity<any>): SelectorGenerator<string> {
  const selection = yield* getData(draft, "Selection");
  return JSON.stringify([selection?.SelectedThreadId ?? null, selection?.View ?? null]);
}

/**
 * The thread the person can see in the main view, or null while a page covers it. A thread beside
 * it isn't counted: visits, notifications and git status follow only the main one.
 */
export function* visibleThreadId(draft: Entity<any>): SelectorGenerator<string | null> {
  const selection = yield* getData(draft, "Selection");
  return selection === undefined || selection.View !== null ? null : selection.SelectedThreadId;
}

export function* threadVisible(draft: IThreadPart): SelectorGenerator<boolean> {
  return (yield* visibleThreadId(draft)) === draft.ThreadId;
}
