import {
  countLiveSubagentTurnItems,
  waitingOnSubagentsLabel,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  liveThoughtLine,
  workEntryDisplayIndicatesToolFailure,
} from "@t3tools/client-runtime/work-log/presentation";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";

import type { IWireTurnItem } from "./Infrastructure/wire";
import type { ISubagent } from "./subagents";
import {
  liveWorkEntryLabel,
  workEntryIsActiveTurnActivity,
  workEntryIsVisibleInGroup,
  workLogEntry,
} from "./workLog";

// Reasoning past this length can't change the first line, so the preview reads no further.
const THOUGHT_PREVIEW_LENGTH = 8_192;

const sliceThought = (text: string) => text.slice(0, THOUGHT_PREVIEW_LENGTH);

export interface IActivityInput {
  Count: number;
  /** The timeline item at an index, or undefined for a row that isn't shown. */
  ItemAt: (index: number) => IWireTurnItem | undefined;
  /** The latest run, or null when the work belongs to no run, as a provider's own subagent's does. */
  RunId: string | null;
  Subagents: Readonly<Record<string, ISubagent>>;
  WorkspaceRoot: string | undefined;
  WindowsHost: boolean;
}

// Follows withoutSubagentDelegationRows in MessagesTimeline.logic.ts: the child's own card stands
// for a delegate_task call that launched an app-owned subagent.
function delegatesToShownChild(input: IActivityInput, item: IWireTurnItem): boolean {
  if (
    item.type !== "dynamic_tool" ||
    item.runId === null ||
    (item.status !== "running" && item.status !== "completed") ||
    resolveT3McpToolDefinition(item.toolName)?.summaryAction !== "delegate" ||
    workEntryDisplayIndicatesToolFailure(workLogEntry(item))
  )
    return false;
  const output = compactDynamicToolOutput(item.output);
  if (output === undefined || output.isError === true || output.taskId === undefined) return false;
  const child = input.Subagents[output.taskId];
  return child?.origin === "app_owned" && child.runId === item.runId;
}

// Follows runningSubagentsAtRunTail in apps/web/src/components/chat/MessagesTimeline.logic.ts.
function waitingOn(input: IActivityInput): number {
  const agents: IWireTurnItem[] = [];
  for (let index = input.Count - 1; index >= 0; index -= 1) {
    const item = input.ItemAt(index);
    if (item === undefined) continue;
    // The run's own finished reply is the parent parking on the children, not new work.
    if (item.type === "assistant_message" && !item.streaming && item.runId === input.RunId)
      continue;
    if (delegatesToShownChild(input, item)) continue;
    if (item.type !== "subagent" || item.runId !== input.RunId) break;
    agents.push(item);
  }
  return countLiveSubagentTurnItems(agents as never);
}

/** The turn is writing its reply, which shows for itself. */
export const REPLYING = "";

// Follows replyIsStreaming in apps/web/src/components/chat/MessagesTimeline.logic.ts.
/** What the turn is doing now: the latest tool or thought after the reply that's on screen. */
export function currentActivity(input: IActivityInput): string | null {
  const waiting = waitingOn(input);
  if (waiting > 0) return waitingOnSubagentsLabel(waiting);
  let tail = true;
  for (let index = input.Count - 1; index >= 0; index -= 1) {
    const item = input.ItemAt(index);
    if (item === undefined) continue;
    if (tail && item.type === "subagent" && item.runId === input.RunId) continue;
    tail = false;
    switch (item.type) {
      case "user_message":
      case "notification":
        return null;
      case "assistant_message":
        return item.streaming ? REPLYING : null;
      case "reasoning":
        return liveThoughtLine(item.text, sliceThought) || "Thinking";
    }
    const entry = workLogEntry(item);
    if (!workEntryIsVisibleInGroup(entry, true)) continue;
    return liveWorkEntryLabel(
      entry,
      input.WorkspaceRoot,
      workEntryIsActiveTurnActivity(entry),
      input.WindowsHost,
    );
  }
  return null;
}
