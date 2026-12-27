import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
  promptTitle,
  type SubagentWorkflowGroup,
} from "@t3tools/client-runtime/state/subagentRuntime";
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
  type OverviewSubagentStopTarget,
  resolveOverviewSubagentStopTarget,
  resolveShellReconciledSubagentTiming,
} from "@t3tools/client-runtime/state/thread-subagents";
import { resolveActiveThreadRun } from "@t3tools/client-runtime/state/thread-workflows";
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

export type IAgentStop =
  | { Kind: "workflow"; ThreadId: string; SubagentId: string }
  | { Kind: "subagent"; ThreadId: string; SubagentId: string | null };

type IRunTiming = Pick<
  IWireThreadShell,
  | "status"
  | "activityRunStatus"
  | "activityRunStartedAt"
  | "latestRunRequestedAt"
  | "latestRunStartedAt"
  | "latestRunCompletedAt"
>;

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
  /** The task as the server sent it, whose status and times `Agent` may have moved on from. */
  Task: ISubagent | null;
  /** The phases and agents of the workflow this task runs. */
  Workflow: SubagentWorkflowGroup | null;
  /** What a stop button on the row would stop. */
  Stop: "subagent" | "workflow" | null;
}

export interface ILineage {
  /** The thread on a linked environment whose agent delegated this one. */
  DelegatedFrom: { Title: string; Label: string | null } | null;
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

const ACTIVE = new Set(["pending", "running", "waiting"]);

export const utc = (value: string | null | undefined) =>
  value == null ? null : DateTime.makeUnsafe(value);
export const iso = (value: DateTime.Utc | null) =>
  value === null ? null : DateTime.formatIso(value);

/**
 * Follows reconcileProjectedSubagent in apps/web/src/components/chat/threadSubagentsPanel.logic.ts:
 * a finished task whose child thread has since run again takes that run's status and times.
 */
function currentAgent(agent: ISubagent, child: IRunTiming | undefined): ILineageAgent {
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

// Follows canStop and canStopWorkflow in renderRelationshipRow, ThreadRelationshipsControl.tsx.
function stopOf(
  task: ISubagent,
  agent: ILineageAgent,
  group: SubagentWorkflowGroup | undefined,
): ILineageRow["Stop"] {
  const claude = task.origin === "provider_native" && task.driver === "claudeAgent";
  if (group !== undefined) return claude && group.workflow.status === "running" ? "workflow" : null;
  if (agent.StartedAt === null || !ACTIVE.has(agent.Status)) return null;
  const native =
    claude &&
    task.runId !== null &&
    task.nativeTaskRef?.strength === "strong" &&
    task.nativeTaskRef.nativeId !== null &&
    ACTIVE.has(task.status);
  return task.origin === "app_owned" || native ? "subagent" : null;
}

export function agentStop(target: OverviewSubagentStopTarget | null): IAgentStop | null {
  if (target === null) return null;
  return target.kind === "thread"
    ? { Kind: "subagent", ThreadId: target.input.threadId, SubagentId: null }
    : {
        Kind: target.kind,
        ThreadId: target.input.threadId,
        SubagentId: target.input.subagentId,
      };
}

/** A task with the decoded times stock's subagent helpers read, which the wire form lacks. */
export const decoded = (agent: ISubagent): OrchestrationV2Subagent =>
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

// Follows projectionToTimingSource in apps/web/src/components/chat/threadSubagentsPanel.logic.ts.
function runTiming(runs: ReadonlyArray<IWireProjection["runs"][number]>): IRunTiming {
  const ordered = runs.toSorted((left, right) => left.ordinal - right.ordinal);
  const live = resolveActiveThreadRun({ runs: ordered } as never);
  const latest = ordered.at(-1);
  return {
    status: (live?.status ?? latest?.status ?? "idle") as IRunTiming["status"],
    activityRunStatus: (live?.status ?? null) as IRunTiming["activityRunStatus"],
    activityRunStartedAt: ordered.find((held) => held.id === live?.id)?.startedAt ?? null,
    latestRunRequestedAt: latest?.requestedAt ?? null,
    latestRunStartedAt: latest?.startedAt ?? null,
    latestRunCompletedAt: latest?.completedAt ?? null,
  };
}

export interface ISideAgent {
  /** The task that started the subagent, when its parent's record is here. */
  Task: ISubagent | null;
  Agent: ILineageAgent;
  Stop: IAgentStop | null;
}

/**
 * The subagent a side pane shows, as SideThreadPane in
 * apps/web/src/components/chat/SideThreadPane.tsx reads it for its header.
 */
export function sideAgent(input: {
  thread: IWireProjection["thread"];
  shell: IWireThreadShell | undefined;
  runs: ReadonlyArray<IWireProjection["runs"][number]>;
  /** The tasks of the thread that started it. */
  siblings: ReadonlyArray<ISubagent>;
}): ISideAgent {
  const { thread } = input;
  const task = latestByChild(input.siblings).get(thread.id) ?? null;
  const timing = input.shell ?? runTiming(input.runs);
  const own: ILineageAgent =
    task === null
      ? {
          Status: normalizeSubagentStatus(timing.activityRunStatus ?? timing.status),
          StartedAt: timing.activityRunStartedAt ?? timing.latestRunStartedAt ?? null,
          CompletedAt: timing.latestRunCompletedAt ?? null,
        }
      : currentAgent(task, task.workflow === undefined ? timing : undefined);
  const active = isOrchestrationV2WorkActive(own.Status as never);
  const target = resolveOverviewSubagentStopTarget({
    subagent: task === null ? null : decoded(task),
    childThreadId: thread.id,
    childShell: (input.shell ?? thread) as never,
    active,
  });
  return {
    Task: task,
    Agent: active ? { ...own, CompletedAt: null } : own,
    Stop: agentStop(target),
  };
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
 * apps/web/src/components/chat/ThreadRelationshipsControl.tsx groups them.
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
  const workflows = new Map(
    deriveWorkflowGroups(projectedSubagentsToRuntime(input.subagents.map(decoded))).map((group) => [
      group.workflow.id,
      group,
    ]),
  );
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
    const workflow = agent === undefined ? undefined : workflows.get(agent.id);
    const title =
      workflow?.workflow.workflowName ?? titles?.[relatedId] ?? shell?.title ?? ownTitle;
    const status =
      workflow?.workflow.status ??
      threadRelationshipRowStatus(graph, { threadId: relatedId, edge });
    if (isFinishedAgentStatus(status)) finished.add(relatedId);
    const parked = agent?.status === "idle" && agent.parked === true;
    const current =
      agent === undefined ? null : currentAgent(agent, workflow === undefined ? shell : undefined);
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
      Agent: parked ? null : current,
      Remote: null,
      Task: agent ?? null,
      Workflow: workflow ?? null,
      Stop: agent === undefined || current === null ? null : stopOf(agent, current, workflow),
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
      Task: null,
      Workflow: null,
      Stop: null,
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
  const { delegatedFrom, linkOrigin } = input.thread;
  return {
    DelegatedFrom:
      delegatedFrom === undefined
        ? null
        : { Title: delegatedFrom.title, Label: linkOrigin?.label ?? null },
    Related: related,
    Active: active,
    Previous: previous,
    SideChats: sideChats,
    Running: running,
    Lookup: lookup,
  };
}

export type IWorkflowPhase = SubagentWorkflowGroup["phases"][number];

// Follows phaseElapsed in apps/web/src/components/chat/ThreadLineageWorkflowRow.tsx.
export function phaseTiming(phase: IWorkflowPhase): ILineageAgent {
  const instants = (key: "startedAt" | "completedAt") =>
    phase.members.flatMap((member) => member[key] ?? []).sort();
  const running = phase.state === "running";
  const completedAt = running ? null : (instants("completedAt").at(-1) ?? null);
  return {
    Status: running ? "running" : "completed",
    StartedAt: running || completedAt !== null ? (instants("startedAt")[0] ?? null) : null,
    CompletedAt: completedAt,
  };
}

// Follows phaseStatusLabel in ThreadLineageWorkflowRow.tsx.
export function phaseStatus(phase: IWorkflowPhase): string {
  if (phase.state === "running") return "running";
  const statuses = new Set(phase.members.map((member) => member.status));
  if (statuses.has("failed")) return "failed";
  if (statuses.has("cancelled") || statuses.has("interrupted")) return "stopped";
  return phase.state === "done" ? "done" : "not started";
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
