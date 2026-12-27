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
