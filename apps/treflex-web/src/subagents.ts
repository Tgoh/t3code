import {
  notificationChildThreadId,
  type ProviderSubagentStatus,
} from "@t3tools/client-runtime/state/thread-execution";
import { isOrchestrationV2WorkActive, isProviderNativeSubagentThread } from "@t3tools/contracts";
import { backgroundWorkNeedsUserAction } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import type { IWireProjection, IWireThreadShell, IWireTurnItem } from "./Infrastructure/wire";
import type { IOpenThread } from "./OpenThread";

export type IStatus = IWireTurnItem["status"];
export type ISubagentItem = Extract<IWireTurnItem, { type: "subagent" }>;
export type INotificationItem = Extract<IWireTurnItem, { type: "notification" }>;
export type ISubagent = IWireProjection["subagents"][number];

export const SETTLED = new Set<IStatus>(["completed", "failed", "cancelled", "interrupted"]);
const ACTIVE = new Set<IStatus>(["pending", "running", "waiting"]);

type IOutcome = INotificationItem["outcome"];

// Follows the notification outcome tables in apps/web/src/components/chat/V2LifecycleRow.tsx.
const OUTCOME_STATUS: Record<IOutcome, IStatus | null> = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  updated: null,
  unknown: null,
};

const OUTCOME_LABEL: Record<IOutcome, string> = {
  completed: "Finished",
  failed: "Failed",
  cancelled: "Stopped",
  updated: "Updated",
  unknown: "Finished",
};

export interface ISubagentEvent {
  Status: IStatus | null;
  Label: string;
  At: string;
}

export const notifiedChildThreadId = (item: INotificationItem): string | null =>
  notificationChildThreadId(item.source) ?? null;

// Follows SubagentNotificationLink in apps/web/src/components/chat/V2LifecycleRow.tsx.
export function notifiedSubagent(
  subagents: Readonly<Record<string, ISubagent>>,
  item: INotificationItem,
): ISubagent | null {
  const childThreadId = notifiedChildThreadId(item);
  if (childThreadId === null) return null;
  const taskIds = item.source.kind === "delegated_task" ? item.source.taskIds : undefined;
  for (const agent of Object.values(subagents)) {
    if (taskIds === undefined ? agent.childThreadId === childThreadId : taskIds.includes(agent.id))
      return agent;
  }
  return null;
}

// Follows subagentResumedSince in apps/web/src/components/chat/V2LifecycleRow.logic.ts: Claude can
// reuse a resumed agent's id, so an outcome from before it started again no longer describes it.
function resumedSince(agent: ISubagent, notifiedAt: string): boolean {
  if (ACTIVE.has(agent.status)) return true;
  if (agent.startedAt === null) return false;
  const notified = Date.parse(notifiedAt);
  return !Number.isNaN(notified) && Date.parse(agent.startedAt) > notified;
}

/** The outcome a notification's card shows, or undefined when the task's live status is newer. */
export function notificationEvent(
  item: INotificationItem,
  agent: ISubagent,
): ISubagentEvent | undefined {
  const at = item.startedAt ?? item.updatedAt;
  const status = OUTCOME_STATUS[item.outcome];
  if (status !== null && resumedSince(agent, at)) return undefined;
  return { Status: status, Label: OUTCOME_LABEL[item.outcome], At: at };
}

// Follows deriveProviderSubagentStatus in packages/client-runtime/src/state/threadExecution.ts,
// which reads decoded times.
/** How a provider's own subagent is doing, or null before its work has started. */
export function providerSubagentStatus(
  thread: Pick<IOpenThread, "Thread" | "Nodes">,
): ProviderSubagentStatus | null {
  if (thread.Thread === null || !isProviderNativeSubagentThread(thread.Thread as never))
    return null;
  const node = Object.values(thread.Nodes).findLast(
    (held) => held.kind === "root_turn" && held.runId === null,
  );
  return node === undefined
    ? null
    : { status: node.status, startedAt: node.startedAt, completedAt: node.completedAt };
}

// Follows deriveRunlessWorkStartedAt in packages/client-runtime/src/state/threadExecution.ts.
/** When a provider's own subagent began the work it's still doing, which belongs to no run. */
export function runlessWorkStartedAt(thread: Pick<IOpenThread, "Thread" | "Nodes">): string | null {
  const held = providerSubagentStatus(thread);
  return held !== null && isOrchestrationV2WorkActive(held.status) ? held.startedAt : null;
}

// Follows deriveReportedModelSelection in packages/client-runtime/src/state/threadExecution.ts.
/** The model the provider says it runs, which can differ from the one asked for. */
export function reportedModel(thread: Pick<IOpenThread, "Thread" | "ProviderThreads">) {
  if (thread.Thread === null) return null;
  const { activeProviderThreadId, modelSelection } = thread.Thread;
  const held = thread.ProviderThreads[activeProviderThreadId ?? ""];
  return held?.providerInstanceId === modelSelection.instanceId
    ? (held.nativeMetadata?.modelSelection ?? null)
    : null;
}

const isChildRunLive = (thread: IWireThreadShell) =>
  thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : thread.status === "preparing" ||
      thread.status === "starting" ||
      thread.status === "running" ||
      thread.status === "waiting";

// Follows subagentRequest in packages/client-runtime/src/state/threadShell.ts, which isn't exported.
function waitsOnUserRequest(thread: IWireThreadShell): boolean {
  if (
    (thread.lineage.relationshipToParent !== "subagent" && thread.delegatedFrom === undefined) ||
    isProviderNativeSubagentThread(thread as never)
  )
    return false;
  const kind = thread.pendingRuntimeRequest?.kind;
  const request =
    kind !== undefined &&
    kind !== "auth_refresh" &&
    (isChildRunLive(thread) || thread.pendingRuntimeRequest?.userOnly === true);
  return request || backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? []);
}

/** A thread's child threads that wait on the user, joined, so it stays equal while none change. */
export function childRequestKey(threads: Iterable<IWireThreadShell>, parentId: string): string {
  const ids: string[] = [];
  for (const thread of threads) {
    if (thread.lineage.parentThreadId === parentId && waitsOnUserRequest(thread))
      ids.push(thread.id);
  }
  return ids.toSorted().join("\n");
}
