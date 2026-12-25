import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  deriveThreadRelationshipGraph,
  immediateThreadRelationships,
  isParentThreadRelationship,
  resolveMergeBackTargetThreadId,
  selectLatestSubagentsByChildThread,
  threadRelationshipRowStatus,
  type ThreadRelationshipWalkRow,
} from "@t3tools/client-runtime/state/thread-relationships";
import {
  isPreferredRemoteSubagent,
  normalizeSubagentStatus,
  resolveShellReconciledSubagentTiming,
} from "@t3tools/client-runtime/state/thread-subagents";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { IWireProjection, IWireThreadShell } from "./Infrastructure/wire";

type ISubagent = IWireProjection["subagents"][number];

export type ILineageRelation =
  | "parent"
  | "parentAgent"
  | "fork"
  | "transfer"
  | "subagent"
  | "remote"
  | "sideChat";

export interface ILineageAgent {
  Status: string;
  StartedAt: string | null;
  CompletedAt: string | null;
}

export interface ILineageRow {
  /** For a remote task, the thread it runs as on the linked environment. */
  ThreadId: string;
  /** Null for a thread the shell doesn't carry and no lookup has titled yet. */
  Title: string | null;
  Relation: ILineageRelation;
  Status: string | null;
  CreatedAt: string | null;
  MergeTarget: boolean;
  /** The task behind a subagent row, for its elapsed time. */
  Agent: ILineageAgent | null;
  /** The linked environment's label, for a remote task. */
  Remote: string | null;
}

export interface ILineage {
  /** Parent, merge target, forks and context transfers. */
  Related: ILineageRow[];
  Active: ILineageRow[];
  /** Finished subagents, under stock's "Previous agents". */
  Previous: ILineageRow[];
  SideChats: ILineageRow[];
  Running: number;
  /** Related threads the shell doesn't carry, whose titles the server has to look up. */
  Lookup: string[];
}

export interface ILineageInput {
  thread: IWireProjection["thread"];
  subagents: ReadonlyArray<ISubagent>;
  contextTransfers: ReadonlyArray<IWireProjection["contextTransfers"][number]>;
  shells: ReadonlyArray<IWireThreadShell>;
  /**
   * A settled title lookup of `Lookup`, where deleted and unknown threads are absent; "failed" when
   * it failed, and null while it loads.
   */
  titles: Readonly<Record<string, string>> | "failed" | null;
}

// Follows isFinishedAgentStatus in apps/web/src/components/chat/ThreadRelationshipsControl.tsx.
const isFinishedAgentStatus = (status: string | null | undefined) =>
  ["completed", "failed", "error", "cancelled", "interrupted", "idle"].includes(status ?? "");

const utc = (value: string | null | undefined) =>
  value == null ? null : DateTime.makeUnsafe(value);
const iso = (value: DateTime.Utc | null) => (value === null ? null : DateTime.formatIso(value));

/**
 * Follows reconcileProjectedSubagent in apps/web/src/components/chat/threadSubagentsPanel.logic.ts:
 * a finished task whose child thread has since run again takes that run's status and times.
 */
function currentAgent(agent: ISubagent, child: IWireThreadShell | undefined): ILineageAgent {
  const own = {
    Status: normalizeSubagentStatus(agent.status),
    StartedAt: agent.startedAt,
    CompletedAt: agent.completedAt,
  };
  if (child === undefined || isOrchestrationV2WorkActive(own.Status)) return own;
  const parsed = Date.parse(agent.completedAt ?? agent.updatedAt ?? agent.startedAt ?? "");
  const timing = resolveShellReconciledSubagentTiming(Number.isFinite(parsed) ? parsed : 0, {
    status: child.status,
    activityRunStatus: child.activityRunStatus,
    activityRunStartedAt: utc(child.activityRunStartedAt),
    latestRunRequestedAt: utc(child.latestRunRequestedAt),
    latestRunStartedAt: utc(child.latestRunStartedAt),
    latestRunCompletedAt: utc(child.latestRunCompletedAt),
  });
  if (timing === null) return own;
  return {
    Status: timing.status,
    StartedAt: iso(timing.startedAt),
    CompletedAt: iso(timing.completedAt),
  };
}

/** A task with the decoded times stock's subagent helpers read, which the wire form lacks. */
const decoded = (agent: ISubagent): OrchestrationV2Subagent =>
  ({
    ...agent,
    startedAt: utc(agent.startedAt),
    completedAt: utc(agent.completedAt),
    updatedAt: DateTime.makeUnsafe(agent.updatedAt),
  }) as never;

function latestByChild(subagents: ReadonlyArray<ISubagent>): Map<string, ISubagent> {
  const byId = new Map(subagents.map((agent) => [agent.id as string, agent]));
  const latest = selectLatestSubagentsByChildThread(subagents.map(decoded));
  return new Map(
    [...latest].flatMap(([child, agent]) => {
      const held = byId.get(agent.id);
      return held === undefined ? [] : [[child as string, held] as const];
    }),
  );
}

const pinRank = (row: ILineageRow) =>
  row.Relation === "parent" || row.Relation === "parentAgent" ? 0 : row.MergeTarget ? 1 : 2;

// Follows orderWebThreadLineageRows, which reads createdAt as a decoded DateTime the wire lacks.
const byPinThenNewest = (left: ILineageRow, right: ILineageRow) =>
  pinRank(left) - pinRank(right) ||
  (left.CreatedAt === right.CreatedAt
    ? left.ThreadId.localeCompare(right.ThreadId)
    : left.CreatedAt === null
      ? 1
      : right.CreatedAt === null
        ? -1
        : right.CreatedAt.localeCompare(left.CreatedAt));

/**
 * The threads related to this one, grouped as ThreadRelationshipsPanel in
 * apps/web/src/components/chat/ThreadRelationshipsControl.tsx groups them, leaving out workflow
 * groups and the delegated-from row.
 */
export function threadLineage(input: ILineageInput): ILineage {
  const threadId = input.thread.id as ThreadId;
  const shells = new Map(input.shells.map((shell) => [shell.id as string, shell]));
  // The graph reads only lineage, forkedFrom, ids and statuses, which the wire form shares.
  const graph = deriveThreadRelationshipGraph({
    threads: input.shells as never,
    projection: {
      thread: input.thread,
      subagents: input.subagents.map(decoded),
      contextTransfers: input.contextTransfers,
    } as never,
  });
  const agentsByChild = latestByChild(input.subagents);
  const finished = new Set<string>();
  const mergeTarget = resolveMergeBackTargetThreadId({ thread: input.thread } as never);
  const lookup: string[] = [];

  const toRow = ({ threadId: relatedId, edge }: ThreadRelationshipWalkRow): ILineageRow | null => {
    const shell = shells.get(relatedId);
    const parent = isParentThreadRelationship(edge, threadId);
    const sideChat = !parent && shell?.lineage.sideChat === true;
    const agent = edge.kind === "subagent" && !parent ? agentsByChild.get(relatedId) : undefined;
    const ownTitle = agent === undefined ? null : (agent.title ?? promptTitle(agent.prompt));
    if (shell === undefined && (edge.kind !== "subagent" || ownTitle === null)) {
      lookup.push(relatedId);
      // Follows visibleRelationships: transfers can outlive their endpoints, so a transfer-only
      // row waits for the lookup.
      if (
        edge.kind !== "subagent" &&
        (input.titles === null
          ? edge.kind === "transfer" && graph.nodes.get(relatedId as ThreadId)?.missing === true
          : input.titles !== "failed" && !Object.hasOwn(input.titles, relatedId))
      )
        return null;
    }
    const titles = input.titles === "failed" ? null : input.titles;
    const title = titles?.[relatedId] ?? shell?.title ?? ownTitle;
    const status = threadRelationshipRowStatus(graph, { threadId: relatedId, edge });
    if (isFinishedAgentStatus(status)) finished.add(relatedId);
    const parked = agent?.status === "idle" && agent.parked === true;
    return {
      ThreadId: relatedId,
      Title: title !== null && edge.kind === "subagent" ? formatSubagentDisplayTitle(title) : title,
      Relation: sideChat
        ? "sideChat"
        : parent
          ? edge.kind === "subagent"
            ? "parentAgent"
            : "parent"
          : edge.kind === "parent"
            ? "fork"
            : edge.kind,
      Status: parked ? "waiting" : status,
      CreatedAt: shell?.createdAt ?? null,
      MergeTarget: relatedId === mergeTarget,
      Agent: agent === undefined || parked ? null : currentAgent(agent, shell),
      Remote: null,
    };
  };

  const rows = immediateThreadRelationships(graph, threadId)
    .flatMap((row) => toRow(row) ?? [])
    .toSorted(byPinThenNewest);
  const related: ILineageRow[] = [];
  const active: ILineageRow[] = [];
  const previous: ILineageRow[] = [];
  const sideChats: ILineageRow[] = [];
  for (const row of rows) {
    if (row.Relation === "sideChat") sideChats.push(row);
    else if (row.Relation !== "subagent") related.push(row);
    else (finished.has(row.ThreadId) ? previous : active).push(row);
  }
  // Each follow-up sent to a linked thread is its own task; the thread gets one row, like local ones.
  const remoteByChild = new Map<string, ISubagent>();
  for (const agent of input.subagents) {
    if (agent.remoteChild === undefined) continue;
    const key = `${agent.remoteChild.environmentId}\n${agent.remoteChild.threadId}`;
    const current = remoteByChild.get(key);
    if (current === undefined || isPreferredRemoteSubagent(decoded(agent), decoded(current)))
      remoteByChild.set(key, agent);
  }
  for (const agent of remoteByChild.values()) {
    const { remoteChild } = agent;
    if (remoteChild === undefined) continue;
    const title = agent.title ?? remoteChild.title ?? null;
    (isFinishedAgentStatus(agent.status) ? previous : active).push({
      ThreadId: remoteChild.threadId,
      Title: title === null ? null : formatSubagentDisplayTitle(title),
      Relation: "remote",
      Status: agent.status,
      CreatedAt: null,
      MergeTarget: false,
      Agent: { Status: agent.status, StartedAt: agent.startedAt, CompletedAt: agent.completedAt },
      Remote: remoteChild.label,
    });
  }
  const running =
    input.subagents.filter(
      (agent) =>
        agent.childThreadId === null &&
        agent.remoteChild === undefined &&
        agent.status === "running",
    ).length +
    active.filter(
      (row) =>
        (row.Relation === "subagent" || row.Relation === "remote") && row.Status === "running",
    ).length;
  return {
    Related: related,
    Active: active,
    Previous: previous,
    SideChats: sideChats,
    Running: running,
    Lookup: lookup,
  };
}

// Follows formatCompactElapsedSeconds in apps/web/src/components/chat/AgentElapsed.tsx.
export function compactElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  if (minutes >= 600) return `${Math.floor(minutes / 60)}h`;
  return fullElapsed(milliseconds);
}

// Follows formatElapsedSeconds in apps/web/src/components/chat/AgentElapsed.tsx.
export function fullElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds}s`;
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

// Follows threadRelationshipStatusLabel in apps/web/src/components/chat/ThreadRelationshipIcon.tsx.
export function lineageStatusLabel(status: string | null): string {
  switch (status) {
    case "preparing":
    case "starting":
      return "Starting";
    case "running":
    case "in_progress":
      return "Running";
    case "pending":
    case "queued":
      return "Queued";
    case "waiting":
    case "blocked":
      return "Waiting";
    case "completed":
      return "Done";
    case "failed":
    case "error":
      return "Failed";
    case "cancelled":
    case "interrupted":
      return "Stopped";
    case "rolled_back":
      return "Reverted";
    case "idle":
      return "Idle";
    default:
      return "Unknown";
  }
}
