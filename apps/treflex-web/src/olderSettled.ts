import {
  isListedSettledThread,
  type OlderSettledScope,
  unloadedOlderSettledCount,
} from "@t3tools/client-runtime/state/threads";
import {
  isListedThreadLineage,
  isOlderSettledThreadShell,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { IWireShellSnapshot, IWireThreadShell } from "./Infrastructure/wire";

/** Settled rows per page, and per "Show more". */
export const SETTLED_PAGE = 25;

/** Where the next page of older settled threads starts: below this settle time, then after this id. */
export interface IOlderCursor {
  settledAt: string;
  threadId?: string;
}

/** What the shell's snapshot left out: the settled threads older than `Before`. */
export interface IOlderSettled {
  Before: string;
  AsOfSequence: number;
  /** Every settled thread older than `Before`, by project, held here or not. */
  Counts: Record<string, number>;
  /**
   * How far down the pages read for each `ISettledScope.Key` reach: the shell holds every thread
   * above the cursor, and null means all of them. A scope with no page yet has no entry.
   */
  Frontiers: Record<string, IOlderCursor | null>;
}

/** The projects the Settled shelf lists, or null for all of them. */
export interface ISettledScope {
  Key: string;
  ProjectIds: string[] | null;
}

/** Rows read outside the shell stream, as they stood at `SnapshotSequence`. */
export interface IOlderRows {
  SnapshotSequence: number;
  Threads: IWireThreadShell[];
}

export const olderSettledOf = (
  snapshot: Pick<IWireShellSnapshot, "olderSettled">,
): IOlderSettled | null =>
  snapshot.olderSettled === undefined
    ? null
    : {
        Before: snapshot.olderSettled.before,
        AsOfSequence: snapshot.olderSettled.asOfSequence,
        Counts: countsOf(snapshot.olderSettled.counts),
        Frontiers: {},
      };

export const countsOf = (
  counts: ReadonlyArray<{ projectId: string; count: number }>,
): Record<string, number> =>
  Object.fromEntries(counts.map(({ projectId, count }) => [projectId, count]));

export function settledScope(
  projectIds: readonly string[],
  hidden: ReadonlySet<string>,
  scope: ReadonlySet<string>,
): ISettledScope {
  if (scope.size === 0 && hidden.size === 0) return { Key: "", ProjectIds: null };
  const listed = (scope.size > 0 ? [...scope] : projectIds.filter((id) => !hidden.has(id))).sort();
  return { Key: JSON.stringify(listed), ProjectIds: listed };
}

export function frontierOf(older: IOlderSettled | null, scope: ISettledScope): IOlderCursor | null {
  if (older === null || scope.ProjectIds?.length === 0) return null;
  const reached = older.Frontiers[scope.Key];
  return reached === undefined ? { settledAt: older.Before } : reached;
}

/** Where the page after `threads` starts, or null when they end the list. */
export function cursorAfter(threads: readonly IWireThreadShell[]): IOlderCursor | null {
  const last = threads.at(-1);
  return threads.length < SETTLED_PAGE || last?.settledAt == null
    ? null
    : { settledAt: last.settledAt, threadId: last.id };
}

type IStockRow = Parameters<typeof unloadedOlderSettledCount>[0]["threads"][number]["source"];

const stockRow = (thread: IWireThreadShell) =>
  ({
    ...thread,
    settledAt: thread.settledAt == null ? null : DateTime.makeUnsafe(thread.settledAt),
  }) as unknown as IStockRow;

/**
 * Whether the shelf may list a settled row. A held row below the frontier waits for its page:
 * rows not read yet could sort above it.
 */
export const isListedSettled = (thread: IWireThreadShell, frontier: IOlderCursor | null): boolean =>
  frontier === null || isListedSettledThread(stockRow(thread), frontier as never);

/** How many older settled threads of `projectIds` the shell doesn't hold. */
export function unloadedCount(
  older: IOlderSettled | null,
  projectIds: readonly string[] | null,
  threads: readonly IWireThreadShell[],
): number {
  if (older === null) return 0;
  const environmentId = "" as EnvironmentId;
  return unloadedOlderSettledCount({
    olderSettled: () => ({
      before: older.Before,
      beforeMs: Date.parse(older.Before),
      counts: new Map(
        Object.entries(older.Counts).map(([id, count]) => [id as ProjectId, count] as const),
      ),
    }),
    scopes: [{ environmentId, projectIds: projectIds as OlderSettledScope["projectIds"] }],
    threads: threads
      .filter((thread) => thread.settledOverride === "settled")
      .map((thread) => ({ environmentId, source: stockRow(thread) })),
  });
}

// Follows olderSettledKeyRow in packages/client-runtime/src/state/olderSettledThreads.ts.
/** A row's part in the older counts, which are read again when it changes. Null when it has none. */
export function countPart(thread: IWireThreadShell | undefined, before: string): string | null {
  if (thread === undefined || !isListedThreadLineage(thread.lineage as never)) return null;
  const beforeMs = Date.parse(before);
  const older = isOlderSettledThreadShell(stockRow(thread), beforeMs);
  if (!older && Date.parse(thread.createdAt) >= beforeMs) return null;
  return `${thread.projectId}:${older ? 1 : 0}`;
}
