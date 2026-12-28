import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
  subagentDetailPreview,
  summarizeSubagentStatuses,
} from "@t3tools/client-runtime/state/subagent-display";
import {
  isTerminalSubagentStatus,
  promptTitle,
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  deriveThreadSubagentsOverview,
  filterNonRolledBackSubagentShells,
  hasAnyThreadSubagents,
  isSubagentShellActive,
  partitionProjectionSubagents,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { getData, type SelectorGenerator } from "treflex";

import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireProjection, IWireThreadShell } from "./Infrastructure/wire";
import { agentStop, decoded, type IAgentStop, type ILineageAgent, iso, utc } from "./lineage";
import type { IOlderRows } from "./olderSettled";
import { childRequest, type ISubagentRequest, threadsWithRead } from "./Shell";
import type { IThreadSession } from "./ThreadSession";

type ISubagent = IWireProjection["subagents"][number];

/** The threads around this one, which the shell leaves out once they're idle subagents. */
export interface ISubagentFamily {
  Read: "pending" | "failed" | "settled";
  /** Due to be read when the Subagents tab next shows. */
  Stale: boolean;
  /** The last rows read, kept while a later read runs or fails. */
  Rows: IOlderRows | null;
}

export interface ISubagentsTab {
  Available: boolean;
  Status: ISubagentRequest | "running" | null;
}

export interface ISubagentsRow {
  Key: string;
  Depth: number;
  /** Null for a task without a thread of its own here. */
  ThreadId: string | null;
  Title: string;
  /** The linked environment's label, for a remote task. */
  Remote: string | null;
  /** The task that started it, as the server sent it. */
  Task: ISubagent | null;
  Shell: IWireThreadShell | null;
  Workflow: SubagentWorkflowGroup | null;
  Status: ILineageAgent["Status"];
  /** What the row says: a parked agent is idle but still waits. */
  ShownStatus: string;
  Attention: ISubagentRequest | null;
  Timing: ILineageAgent;
  UpdatedAt: string | null;
  Active: boolean;
  SubtreeActive: boolean;
  ChildCount: number;
  Stop: IAgentStop | null;
  InstanceId: string | undefined;
  Driver: string | undefined;
  /** The model and options it was started with, or for an app-owned one, now uses. */
  Selection: IWireModelSelection | undefined;
  Preview: string | null;
  Result: string | null;
  Progress: string | null;
}

export interface ISubagentsOverview {
  Read: ISubagentFamily["Read"];
  Rows: ISubagentsRow[];
  /** The subagents a workflow's own agents started, by that agent's thread. */
  MemberDescendants: Record<string, ISubagentsRow[]>;
  Summary: string;
  /** Nothing is listed yet, but something is about to be. */
  Loading: boolean;
}

// Follows formatCompactPreview in apps/web/src/components/chat/ThreadSubagentsPanel.tsx.
export function compactPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^\n]+?\.(?=\s|$)\s*/i, "")
    // Brackets that are no link are matched and kept whole, up to the last `](` that the same
    // whitespace breaks: retrying from each `[` is quadratic.
    .replace(
      /\[([^\]]+)(?:$|\](?:(\([^)\s]*(?:\)|$))|\((?:[^)\s]*\]\()?)?)/g,
      (match, label: string, destination?: string) => (destination === undefined ? match : label),
    )
    .replace(/[*`#]+/g, "")
    .trim();
  return subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
}

export const memberDetail = (member: RuntimeSubagent): string | null =>
  subagentCardDetail(
    isTerminalSubagentStatus(member.status)
      ? (member.error ?? member.result ?? member.progress)
      : member.progress,
  );

// Follows descendantSubagentsAtomFamily in packages/client-runtime/src/state/threadShell.ts.
function descendantsOf(
  threads: ReadonlyArray<IWireThreadShell>,
  threadId: string,
): IWireThreadShell[] {
  const children = new Map<string, IWireThreadShell[]>();
  for (const thread of threads) {
    const { parentThreadId, relationshipToParent, sideChat } = thread.lineage;
    if (parentThreadId === null || relationshipToParent !== "subagent" || sideChat === true)
      continue;
    const held = children.get(parentThreadId);
    if (held === undefined) children.set(parentThreadId, [thread]);
    else held.push(thread);
  }
  const seen = new Set([threadId]);
  const found: IWireThreadShell[] = [];
  const queue = [threadId];
  for (const parentId of queue)
    for (const child of children.get(parentId) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      found.push(child);
      queue.push(child.id);
    }
  return found;
}

const decodedShell = (thread: IWireThreadShell): OrchestrationV2ThreadShell =>
  ({
    ...thread,
    createdAt: utc(thread.createdAt),
    updatedAt: utc(thread.updatedAt),
    activityRunStartedAt: utc(thread.activityRunStartedAt),
    latestRunRequestedAt: utc(thread.latestRunRequestedAt),
    latestRunStartedAt: utc(thread.latestRunStartedAt),
    latestRunCompletedAt: utc(thread.latestRunCompletedAt),
  }) as never;

interface ISubagentSources {
  Runs: IWireProjection["runs"][number][];
  Subagents: ISubagent[];
  Descendants: IWireThreadShell[];
  Row: IWireThreadShell | undefined;
}

function* sourcesOf(draft: IThreadSession): SelectorGenerator<ISubagentSources | null> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  if (replica === undefined || thread === undefined || thread.Thread === null) return null;
  const threads = yield* threadsWithRead(replica.Shell, draft.Panels.Right.Family?.Rows ?? null);
  return {
    Runs: Object.values(thread.Runs).toSorted((left, right) => left.ordinal - right.ordinal),
    Subagents: Object.values(thread.Subagents),
    Descendants: descendantsOf(threads, draft.ThreadId),
    Row: replica.Shell.Threads[draft.ThreadId],
  };
}

const readOf = (draft: IThreadSession) => draft.Panels.Right.Family?.Read ?? "pending";

const startsSubagents = (row: IWireThreadShell | undefined): boolean =>
  (row?.runningSubagentCount ?? 0) > 0 ||
  (row?.pendingBackgroundTasks ?? []).some((task) => task.kind === "subagent");

function standing(sources: ISubagentSources) {
  // These helpers read ids, statuses and lineage only, which the wire form shares.
  const projection = { runs: sources.Runs, subagents: sources.Subagents } as never;
  const { eligible, rolledBackOnlyChildThreadIds } = partitionProjectionSubagents(projection);
  const shells = filterNonRolledBackSubagentShells(
    sources.Descendants as never,
    rolledBackOnlyChildThreadIds,
  );
  const starting = startsSubagents(sources.Row);
  const running =
    starting ||
    eligible.some((agent) => isOrchestrationV2WorkActive(agent.status)) ||
    shells.some(isSubagentShellActive);
  return { projection, eligible, shells, starting, running };
}

export interface ISubagentOffers {
  /** The thread's subagents, comma-joined, each as its records joined by `|`. */
  Key: string | null;
  /** The same for those working. */
  ActiveKey: string | null;
  Active: boolean;
}

function childKey(agent: Pick<OrchestrationV2Subagent, "childThreadId" | "remoteChild">) {
  if (agent.childThreadId !== null) return `thread:${agent.childThreadId}`;
  const remote = agent.remoteChild;
  return remote === undefined ? null : `remote:${remote.environmentId}:${remote.threadId}`;
}

// Follows deriveProactiveSubagentsKey and hasActiveFamilySubagents in
// apps/web/src/components/chat/threadSubagentsPanel.logic.ts.
/** Which subagents the panel can open for by itself. A workflow stands for its own agents. */
export function* subagentOffers(draft: IThreadSession): SelectorGenerator<ISubagentOffers> {
  const sources = yield* sourcesOf(draft);
  if (sources === null) return { Key: null, ActiveKey: null, Active: false };
  const { eligible, shells, running } = standing(sources);
  const working = new Set<string>(shells.filter(isSubagentShellActive).map((shell) => shell.id));
  const listed = new Set<string>();
  const children = new Map<string, { Ids: string[]; Active: boolean }>();
  for (const agent of eligible) {
    const members = (agent.workflow?.agents ?? []).flatMap((member) => member.childThreadId ?? []);
    const threads = [...(agent.childThreadId === null ? [] : [agent.childThreadId]), ...members];
    for (const id of threads) listed.add(id);
    const active =
      isOrchestrationV2WorkActive(agent.status) || threads.some((id) => working.has(id));
    const child = childKey(agent);
    const held = children.get(child ?? agent.id);
    if (held === undefined)
      children.set(child ?? agent.id, {
        Ids: child === null ? [agent.id] : [child, agent.id],
        Active: active,
      });
    else {
      held.Ids.push(agent.id);
      held.Active ||= active;
    }
  }
  const all: string[] = [];
  const active: string[] = [];
  for (const child of children.values()) {
    const entry = child.Ids.sort().join("|");
    all.push(entry);
    if (child.Active) active.push(entry);
  }
  for (const id of working) {
    if (listed.has(id)) continue;
    all.push(`thread:${id}`);
    active.push(`thread:${id}`);
  }
  const joined = (entries: string[]) => (entries.length === 0 ? null : entries.sort().join(","));
  return { Key: joined(all), ActiveKey: joined(active), Active: running };
}

// Follows subagentsSurfaceAvailable and subagentsTabStatus in apps/web/src/components/ChatView.tsx.
export function* subagentsTab(draft: IThreadSession): SelectorGenerator<ISubagentsTab> {
  const sources = yield* sourcesOf(draft);
  if (sources === null) return { Available: false, Status: null };
  const { projection, shells, starting, running } = standing(sources);
  const requests = shells.map((shell) => childRequest(shell as never));
  return {
    Available:
      starting ||
      hasAnyThreadSubagents({
        currentThreadId: draft.ThreadId as ThreadId,
        projection,
        shells,
        childShellsComplete: readOf(draft) === "settled",
      }),
    Status: requests.includes("approval")
      ? "approval"
      : requests.includes("user_input")
        ? "user_input"
        : running
          ? "running"
          : null,
  };
}

const nonEmpty = (value: string | null | undefined): string | null => value?.trim() || null;

function toRow(
  row: ThreadSubagentOverviewRow,
  tasks: ReadonlyMap<string, ISubagent>,
  shells: ReadonlyMap<string, IWireThreadShell>,
): ISubagentsRow {
  const { subagent, rawSubagent } = row;
  const task = tasks.get(rawSubagent?.id ?? "") ?? null;
  const shell = shells.get(row.childThreadId ?? "") ?? null;
  const remote = subagent?.remoteChild;
  const selection = (
    subagent?.origin === "app_owned" ? shell?.modelSelection : task?.modelSelection
  ) as IWireModelSelection | undefined;
  const preview = subagent === null ? null : subagentDetailPreview(subagent);
  const message = shell?.latestVisibleMessage;
  return {
    Key: row.key,
    Depth: row.depth,
    ThreadId: row.childThreadId,
    Title: formatSubagentDisplayTitle(
      nonEmpty(row.workflowGroup?.workflow.workflowName) ??
        nonEmpty(shell?.title) ??
        nonEmpty(subagent?.title) ??
        nonEmpty(remote?.title) ??
        (nonEmpty(subagent?.prompt) === null ? null : promptTitle(subagent!.prompt)) ??
        "Subagent",
    ),
    Remote: remote?.label ?? null,
    Task: task,
    Shell: shell,
    Workflow: row.workflowGroup,
    Status: row.status,
    ShownStatus: row.status === "idle" && rawSubagent?.parked === true ? "waiting" : row.status,
    Attention: shell === null ? null : childRequest(shell),
    Timing: {
      Status: row.status,
      StartedAt: iso(row.startedAt),
      CompletedAt: iso(row.completedAt),
    },
    UpdatedAt: row.active ? null : iso(row.updatedAt),
    Active: row.active,
    SubtreeActive: row.subtreeActive,
    ChildCount: row.childCount,
    Stop: agentStop(row.stopTarget),
    InstanceId:
      selection?.instanceId ?? subagent?.providerInstanceId ?? shell?.modelSelection.instanceId,
    Driver: subagent?.driver,
    Selection: selection,
    Preview: compactPreview(
      preview ?? (remote === undefined && message?.role === "assistant" ? message.text : null),
    ),
    Result: subagent?.result ?? null,
    Progress: subagent?.progress ?? null,
  };
}

// Follows EnabledThreadSubagentsPanel in apps/web/src/components/chat/ThreadSubagentsPanel.tsx.
export function* subagentsOverview(draft: IThreadSession): SelectorGenerator<ISubagentsOverview> {
  const sources = yield* sourcesOf(draft);
  const read = readOf(draft);
  if (sources === null)
    return { Read: read, Rows: [], MemberDescendants: {}, Summary: "", Loading: true };
  const overview = deriveThreadSubagentsOverview({
    currentThreadId: draft.ThreadId as ThreadId,
    projection: {
      runs: sources.Runs,
      subagents: sources.Subagents.map(decoded) as OrchestrationV2Subagent[],
    } as never,
    shells: sources.Descendants.map(decodedShell),
    childShellsComplete: read === "settled",
  });
  const tasks = new Map(sources.Subagents.map((task) => [task.id as string, task]));
  const shells = new Map(sources.Descendants.map((shell) => [shell.id as string, shell]));
  const rowsOf = (rows: ReadonlyArray<ThreadSubagentOverviewRow>) =>
    rows.map((row) => toRow(row, tasks, shells));
  const count = overview.totalCount;
  return {
    Read: read,
    Rows: rowsOf(overview.rows),
    MemberDescendants: Object.fromEntries(
      [...overview.workflowMemberDescendants].map(([id, rows]) => [id, rowsOf(rows)]),
    ),
    Summary: `${summarizeSubagentStatuses(overview.statuses)} · ${count} ${count === 1 ? "subagent" : "subagents"}`,
    Loading: read === "pending" || (read !== "failed" && startsSubagents(sources.Row)),
  };
}
