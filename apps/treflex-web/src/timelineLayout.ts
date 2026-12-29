import {
  workEntryDisplayIndicatesToolFailure,
  workEntryHiddenByToolCallVisibility,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  turnItemIsWithdrawnReply,
  turnItemIsWorkspacePreparation,
} from "@t3tools/client-runtime/state/turn-item-presentation";
import { isOrchestrationV2WorkActive, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import { claudeResumeCompactionAge } from "@t3tools/shared/claudeCompaction";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";

import { isCompactPrompt } from "./compaction";
import { embedOf } from "./embeds";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { type IOpenThread, isRowVisible, timelineItem } from "./OpenThread";
import { attribution, fromItem } from "./userMessage";
import { workEntryIsVisibleInGroup, workLogEntryIsToolLike, workLogEntry } from "./workLog";

/**
 * What the layout needs to know about one row, kept to fields that settle, so a streaming text
 * delta leaves it equal and the response isn't laid out again.
 */
export interface IEntryFacts {
  Id: string;
  /** An `embed` is a page or app shown inline, which a fold never hides, as stock's never are. */
  Kind:
    | "user"
    | "steer"
    | "assistant"
    | "sent"
    | "embed"
    | "plan"
    | "event"
    | "checkpoint"
    | "work";
  Type: IWireTurnItem["type"];
  RunId: string | null;
  At: string;
  End: string;
  Streaming: boolean;
  InProgress: boolean;
  ToolLike: boolean;
  Failed: boolean;
  Visible: boolean;
  VisibleLive: boolean;
  Standalone: boolean;
  Compaction: boolean;
  QuestionAnswer: boolean;
  FailedRun: "usage_limit" | "other" | null;
  Persistent: boolean;
  LiveSubagent: boolean;
  /** A live subagent's thread, the same for follow-ups to one linked thread, which count once. */
  LiveAgent: string | null;
  /** A failed or waiting subagent, which shows however many agents its run has. */
  AgentPinned: boolean;
  /** A subagent's child thread. */
  Child: string | null;
  /** A steer the provider hasn't placed in the transcript yet. */
  PendingSteer: boolean;
  /** A message from the person using this client, not a guest, an agent or an automation. */
  Own: boolean;
  /** A subagent's provider turn, which with its run decides the subagents it groups with. */
  Turn: string | null;
  /** A tool call the Tool calls in chat setting can hide, and whether it succeeded. */
  Hideable: "succeeded" | "other" | null;
  /** Work zen still shows: an error, a compaction, a notification or a question's answer. */
  Essential: boolean;
  /** The idle time a "compact before continuing?" answer to compact names. */
  ResumeAge: string | null;
  AttemptId: string | null;
  Superseded: boolean;
  /**
   * A reply that shows its attempt answered: a final answer, or, in a superseded attempt, one
   * that completed before the steer did.
   */
  Answer: "final" | "early" | null;
}

export interface IAttempt {
  Id: string;
  Status: string;
  CompletedAt: string | null;
}

/** The key of a superseded attempt's fold in `ExpandedRows`. */
export const attemptKey = (attemptId: string) => `attempt:${attemptId}`;

export type IAttemptsByRoot = ReadonlyMap<string, IAttempt & { RunId: string }>;

export function attemptsByRoot(open: Pick<IOpenThread, "Attempts">): IAttemptsByRoot {
  return new Map(
    Object.values(open.Attempts).map((attempt) => [
      attempt.rootNodeId,
      {
        Id: attempt.id,
        RunId: attempt.runId,
        Status: attempt.status,
        CompletedAt: attempt.completedAt ?? null,
      },
    ]),
  );
}

/** Follows resolveAttempt in deriveTimelineEntriesFromVisibleTurnItems, apps/web/src/session-logic.ts. */
export function attemptOf(
  open: Pick<IOpenThread, "Nodes">,
  byRoot: IAttemptsByRoot,
  item: IWireTurnItem,
): IAttempt | null {
  if (item.nodeId === null || item.runId === null) return null;
  const ofRun = (nodeId: string) => {
    const attempt = byRoot.get(nodeId);
    return attempt?.RunId === item.runId ? attempt : undefined;
  };
  const visited = new Set<string>();
  let nodeId: string | null = item.nodeId;
  while (nodeId !== null && !visited.has(nodeId)) {
    visited.add(nodeId);
    const node: IOpenThread["Nodes"][string] | undefined = open.Nodes[nodeId];
    const attempt = ofRun(nodeId) ?? (node === undefined ? undefined : ofRun(node.rootNodeId));
    if (attempt !== undefined)
      return { Id: attempt.Id, Status: attempt.Status, CompletedAt: attempt.CompletedAt };
    if (node === undefined) return null;
    nodeId = node.parentNodeId;
  }
  return null;
}

const STANDALONE_EVENTS = new Set<IWireTurnItem["type"]>([
  "fork",
  "handoff",
  "run_interrupt_request",
  "run_interrupt_result",
  "secret_request",
  "feedback_request",
  "handoff_request",
  "link_request",
  "subagent",
]);

const PERSISTENT_TYPES = new Set<IWireTurnItem["type"]>([
  "fork",
  "thread_created",
  "secret_request",
  "feedback_request",
  "handoff_request",
  "link_request",
]);

const isSteer = (item: IWireTurnItem) =>
  item.type === "user_message" &&
  (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer");

/** Follows timelineEntryStartsResponse in apps/web/src/components/chat/MessagesTimeline.logic.ts. */
export function startsResponse(item: IWireTurnItem): boolean {
  return (item.type === "user_message" && !isSteer(item)) || item.type === "notification";
}

const ANSWER_MESSAGE = "async-answer:";

/**
 * Whether a message only repeats the answer that its question's row already shows. An answer that
 * started a later run stays a message. `responseIds` is searched first because a reactive caller
 * re-runs whenever a list it read changes, and the whole timeline changes on every new row.
 */
// Follows foldedAnswerRunIdByMessageId in apps/web/src/session-logic.ts.
export function repeatsAnswer(
  item: IWireTurnItem,
  itemAt: (id: string) => IWireTurnItem | undefined,
  responseIds: readonly string[],
  timeline: () => readonly string[],
): boolean {
  if (item.type !== "user_message" || !item.messageId.startsWith(ANSWER_MESSAGE)) return false;
  const requestId = item.messageId.slice(ANSWER_MESSAGE.length);
  const questionIn = (ids: readonly string[]) => {
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const held = itemAt(ids[index]!);
      if (held?.type === "user_input_request" && held.questionAnswer?.requestId === requestId)
        return held;
    }
    return undefined;
  };
  const question = questionIn(responseIds) ?? questionIn(timeline());
  return question !== undefined && question.runId === item.runId;
}

/** Whether a row shows as a message from the user, rather than as nothing or as another row's part. */
export function showsUserMessage(draft: IOpenThread, id: string, ids: readonly string[]): boolean {
  const itemAt = (held: string) => timelineItem(draft, held);
  const item = itemAt(id);
  return (
    item?.type === "user_message" &&
    isRowVisible(draft, id) &&
    !isCompactPrompt(item) &&
    !repeatsAnswer(item, itemAt, ids, () => ids)
  );
}

const NO_WORK = {
  InProgress: false,
  ToolLike: false,
  Failed: false,
  Visible: false,
  VisibleLive: false,
  Standalone: false,
  Compaction: false,
  QuestionAnswer: false,
  FailedRun: null,
  Hideable: null,
  Essential: false,
  ResumeAge: null,
  Answer: null,
} as const;

// Follows retainedAssistantReplyEntryIds in MessagesTimeline.logic.ts: only an explicit final
// phase, or a reply completed before the steer superseded its attempt, proves it answered.
function answerOf(
  item: Extract<IWireTurnItem, { type: "assistant_message" }>,
  attempt: IAttempt | null,
): IEntryFacts["Answer"] {
  if (item.phase === "final_answer") return "final";
  return attempt?.Status === "superseded" &&
    attempt.CompletedAt !== null &&
    !item.streaming &&
    item.phase === undefined &&
    item.status === "completed" &&
    item.completedAt !== null &&
    Date.parse(item.completedAt) < Date.parse(attempt.CompletedAt)
    ? "early"
    : null;
}

/**
 * A row's facts, or null for a row the timeline doesn't show (a waiting approval, a withdrawn
 * reply, a checkpoint with no changed files of its own and `changedRepositories` false).
 */
export function entryFacts(
  item: IWireTurnItem,
  attempt: IAttempt | null = null,
  changedRepositories = false,
): IEntryFacts | null {
  const turnItem = item as unknown as OrchestrationV2TurnItem;
  if (
    turnItemIsWorkspacePreparation(turnItem) &&
    !("deferredWork" in item && item.deferredWork !== undefined)
  )
    return null;
  if (turnItemIsWithdrawnReply(turnItem)) return null;
  const at = item.startedAt ?? item.updatedAt;
  const base = {
    Id: item.id,
    Type: item.type,
    RunId: item.runId,
    At: at,
    End: at,
    Streaming: false,
    Persistent: PERSISTENT_TYPES.has(item.type),
    LiveSubagent: item.type === "subagent" && isOrchestrationV2WorkActive(item.status),
    LiveAgent:
      item.type === "subagent" && isOrchestrationV2WorkActive(item.status)
        ? item.remoteChild === undefined
          ? item.id
          : `${item.remoteChild.environmentId}\n${item.remoteChild.threadId}`
        : null,
    AgentPinned:
      item.type === "subagent" && (item.status === "failed" || item.status === "waiting"),
    Child: item.type === "subagent" ? item.childThreadId : null,
    PendingSteer: item.type === "user_message" && isSteer(item) && item.status === "pending",
    Own: item.type === "user_message" && attribution(fromItem(item)) === null,
    Turn: item.type === "subagent" ? item.providerTurnId : null,
    AttemptId: attempt?.Id ?? null,
    Superseded: attempt?.Status === "superseded",
    ...NO_WORK,
  };
  switch (item.type) {
    case "user_message":
      return { ...base, Kind: isSteer(item) ? "steer" : "user", Compaction: isCompactPrompt(item) };
    case "assistant_message":
      return {
        ...base,
        Kind: "assistant",
        Streaming: item.streaming,
        End: item.streaming ? at : item.updatedAt,
        Answer: answerOf(item, attempt),
      };
    case "proposed_plan":
      return { ...base, Kind: "plan" };
    case "checkpoint":
      return (item.filesTotal?.count ?? item.files.length) === 0 && !changedRepositories
        ? null
        : { ...base, Kind: "checkpoint" };
    case "approval_request":
      if (item.status === "waiting") return null;
      break;
    case "dynamic_tool":
      if (item.status === "completed" && sentMessageFromToolItem(item) !== undefined)
        return { ...base, Kind: "sent" };
      if (embedOf(item) !== null) return { ...base, Kind: "embed" };
      break;
    default:
      if (STANDALONE_EVENTS.has(item.type)) return { ...base, Kind: "event" };
  }
  const entry = workLogEntry(item);
  const failedError = item.type === "error" && item.status === "failed";
  const compaction = entry.sourceActivityKind === "context-compaction";
  return {
    ...base,
    Kind: "work",
    End:
      item.status === "interrupted" || item.status === "cancelled"
        ? later(at, item.completedAt)!
        : at,
    InProgress: entry.toolLifecycleStatus === "inProgress",
    ToolLike: workLogEntryIsToolLike(entry),
    Failed: workEntryDisplayIndicatesToolFailure(entry),
    Hideable: !workEntryHiddenByToolCallVisibility(entry, "hideAll")
      ? null
      : workEntryHiddenByToolCallVisibility(entry, "hideSuccessful")
        ? "succeeded"
        : "other",
    // Follows workShownAsFinalAnswerOnly in MessagesTimeline.logic.ts.
    Essential:
      entry.questionAnswer !== undefined ||
      compaction ||
      item.type === "notification" ||
      entry.tone === "error" ||
      entry.sourceActivityKind === "runtime.error" ||
      (item.type === "error" && entry.toolLifecycleStatus !== "completed"),
    ResumeAge:
      entry.questionAnswer === undefined ? null : claudeResumeCompactionAge(entry.questionAnswer),
    Visible: workEntryIsVisibleInGroup(entry, false),
    VisibleLive: workEntryIsVisibleInGroup(entry, true),
    Standalone:
      failedError ||
      entry.sourceActivityKind === "runtime.error" ||
      item.type === "system_notice" ||
      item.type === "notification" ||
      item.type === "todo_list" ||
      entry.questionAnswer !== undefined,
    Compaction: compaction,
    QuestionAnswer: entry.questionAnswer !== undefined,
    FailedRun:
      failedError && item.parentItemId === null
        ? item.failure.class === "usage_limit"
          ? "usage_limit"
          : "other"
        : null,
  };
}

export function sameFacts(left: IEntryFacts | null, right: IEntryFacts | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  for (const key of Object.keys(left) as Array<keyof IEntryFacts>) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

export interface ILatestRun {
  Id: string;
  Status: string;
  StartedAt: string | null;
  CompletedAt: string | null;
  /** The run still counts as active, but its provider turn has ended, as when it waits on subagents. */
  TurnEnded: boolean;
}

export interface IResponseInput {
  Entries: ReadonlyArray<IEntryFacts>;
  /** The entries left out, whose failures still decide how their run's work is grouped. */
  Hidden: ReadonlySet<string>;
  /** The thread's last response, the only one a running turn can be in. */
  Latest: boolean;
  LatestRun: ILatestRun | null;
  Working: boolean;
  /** The work belongs to no run, as a provider's own subagent's doesn't. */
  Runless: boolean;
  Expanded: (key: string) => boolean;
  Visibility: ToolCallVisibility;
  /** Child threads waiting on the user, whose subagents always show. */
  AgentRequests: ReadonlySet<string>;
  /** Whether the response above ends, and the one below starts, with the person's own message. */
  OwnAbove: boolean;
  OwnBelow: boolean;
}

/** The "Show N more" under a run's first `INLINE_AGENT_LIMIT` subagents. */
export interface IAgentMore {
  Key: string;
  Count: number;
  Expanded: boolean;
}

const INLINE_AGENT_LIMIT = 3;

export type ILayoutRow =
  /** `Files` is the id of the run's checkpoint, whose changed files a reply shows below its text. */
  | {
      Kind: "item";
      Key: string;
      Id: string;
      Meta: boolean;
      Files?: string;
      /** The row above is one of the person's steers too, so this one leaves its label out. */
      ContinuesSteer?: true;
      /** Another of the person's messages sits right above, or right below. */
      JoinsAbove?: true;
      JoinsBelow?: true;
    }
  | { Kind: "single"; Key: string; Id: string }
  | { Kind: "group"; Key: string; Ids: string[]; Expanded: boolean; At: string }
  | { Kind: "subagents"; Key: string; Ids: string[]; More: IAgentMore | null }
  | {
      Kind: "fold";
      Key: string;
      Label: string;
      Expanded: boolean;
      At: string;
      /** The run is still working, so the view times it live. */
      Running: boolean;
      /** The run's live subagents. */
      Agents: number;
    }
  | { Kind: "meta"; Key: string; Id: string }
  | { Kind: "attempt"; Key: string; Expanded: boolean }
  | { Kind: "compaction"; Key: string; Id: string; Age: string | null }
  /** A bare `/compact` prompt before its compaction arrives, `Pending` while its turn runs. */
  | { Kind: "compacting"; Key: string; Id: string; Pending: boolean };

export const groupKey = (anchorId: string) => `group:${anchorId}`;

const subagentsKey = (firstId: string) => `subagents:${firstId}`;

function elapsedMs(start: string, end: string): number | null {
  const from = Date.parse(start);
  const to = Date.parse(end);
  return Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from) : null;
}

function later(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  return Date.parse(right) > Date.parse(left) ? right : left;
}

const ACTIVE_RUN = new Set(["running", "starting", "waiting"]);

// After a send the previous turn stays active until the server creates its replacement.
function unsettledRunId(run: ILatestRun | null): string | null {
  if (run === null) return null;
  return run.CompletedAt !== null && !ACTIVE_RUN.has(run.Status) ? null : run.Id;
}

interface IFold {
  RunId: string;
  Key: string;
  Label: string;
  At: string;
  Running: boolean;
  Hidden: Set<string>;
}

const foldKey = (runId: string) => `fold:${runId}`;

const isBoundary = (entry: IEntryFacts) => entry.Kind === "user" || entry.Type === "notification";

/** Stands in for the run id of the work after a prompt that belongs to no run. */
const runlessKeyOf = (prompt: IEntryFacts | undefined) =>
  prompt?.RunId === null ? `runless:${prompt.Id}` : null;

interface ITurnGroup {
  Entries: IEntryFacts[];
  Terminal: IEntryFacts | null;
  Streaming: boolean;
  Start: string | null;
}

function foldRunId(entry: IEntryFacts, runlessKey: string | null): string | null {
  if (entry.Kind === "work")
    return entry.Type === "system_notice" ? null : (entry.RunId ?? runlessKey);
  if (entry.Kind === "assistant") return entry.RunId ?? runlessKey;
  if (entry.Kind === "event" && (entry.Persistent || entry.Type === "subagent"))
    return entry.RunId ?? runlessKey;
  return null;
}

const agentPinned = (input: IResponseInput, entry: IEntryFacts) =>
  entry.AgentPinned || (entry.Child !== null && input.AgentRequests.has(entry.Child));

// Follows the inline agent lists of deriveMessagesTimelineRows: past a run's first three
// subagents, running before settled, the rest wait behind "Show N more".
function agentLists(
  input: IResponseInput,
  entries: ReadonlyArray<IEntryFacts>,
  collapsed: ReadonlySet<string>,
): { Hidden: Set<string>; More: Map<string, IAgentMore> } {
  const byRun = new Map<string, IEntryFacts[]>();
  for (const entry of entries) {
    if (entry.Type !== "subagent") continue;
    const runId = entry.RunId ?? "runless";
    byRun.set(runId, [...(byRun.get(runId) ?? []), entry]);
  }
  const hidden = new Set<string>();
  const more = new Map<string, IAgentMore>();
  for (const [runId, agents] of byRun) {
    const listed = agents.filter((entry) => !agentPinned(input, entry) && !collapsed.has(entry.Id));
    const count = listed.length - INLINE_AGENT_LIMIT;
    if (count <= 0) continue;
    const key = `agents:${runId}`;
    const expanded = input.Expanded(key);
    if (!expanded) {
      const ordered = [
        ...listed.filter((entry) => entry.LiveSubagent),
        ...listed.filter((entry) => !entry.LiveSubagent),
      ];
      for (const entry of ordered.slice(INLINE_AGENT_LIMIT)) hidden.add(entry.Id);
    }
    const last = agents.findLast((entry) => !collapsed.has(entry.Id) && !hidden.has(entry.Id));
    if (last !== undefined) more.set(last.Id, { Key: key, Count: count, Expanded: expanded });
  }
  return { Hidden: hidden, More: more };
}

/** Follows countLiveSubagentTurnItems in packages/client-runtime/src/state/subagentRuntime.ts. */
function liveAgentsByRun(entries: ReadonlyArray<IEntryFacts>): Map<string, number> {
  const byRun = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (entry.LiveAgent === null || entry.RunId === null) continue;
    byRun.set(entry.RunId, (byRun.get(entry.RunId) ?? new Set()).add(entry.LiveAgent));
  }
  return new Map([...byRun].map(([runId, agents]) => [runId, agents.size]));
}

// Children can outlive their launching turn, so a batch with a live child stays in view.
function liveSubagentIds(entries: ReadonlyArray<IEntryFacts>): Set<string> {
  const visible = new Set<string>();
  let batch: IEntryFacts[] = [];
  const flush = () => {
    if (batch.some((entry) => entry.LiveSubagent)) for (const entry of batch) visible.add(entry.Id);
    batch = [];
  };
  for (const entry of entries) {
    if (entry.Type !== "subagent") {
      flush();
      continue;
    }
    if (batch.length > 0 && batch.at(-1)!.RunId !== entry.RunId) flush();
    batch.push(entry);
  }
  flush();
  return visible;
}

interface IRunFold {
  Members: ReadonlySet<IEntryFacts>;
  Running: boolean;
  Label: string;
  At: string;
  Late: ReadonlySet<IEntryFacts>;
}

interface IStretch {
  RunId: string;
  Index: number;
  Start: string;
  Held: IEntryFacts[];
}

// Follows deriveTurnFolds in apps/web/src/components/chat/MessagesTimeline.logic.ts, except that
// replies never fold, so each stretch of work between shown rows folds where it happened, and a
// running run folds as it will once settled, so settling changes only the first fold's label.
function turnFolds(
  input: IResponseInput,
  entries: ReadonlyArray<IEntryFacts>,
  unfolded: ReadonlySet<string>,
  running: ReadonlySet<string>,
): Map<string, IFold> {
  const interrupted = new Set<string>();
  for (const entry of entries) {
    if (
      entry.RunId !== null &&
      (entry.Type === "run_interrupt_request" || entry.Type === "run_interrupt_result")
    )
      interrupted.add(entry.RunId);
  }
  const terminalIds = terminalAssistantIds(entries);
  const live = liveSubagentIds(entries);

  const groups = new Map<string, ITurnGroup>();
  const runlessFailed = new Set<string>();
  let runlessKey: string | null = null;
  let boundary: string | null = null;
  for (const [index, entry] of entries.entries()) {
    if (isBoundary(entry)) {
      boundary = index + 1 < entries.length ? entry.At : null;
      runlessKey = runlessKeyOf(entry);
      continue;
    }
    const runId = foldRunId(entry, runlessKey);
    if (runId === null) continue;
    if (runId === runlessKey && entry.FailedRun !== null) runlessFailed.add(runId);
    let group = groups.get(runId);
    if (group === undefined) {
      group = {
        Entries: [],
        Terminal: null,
        Streaming: false,
        Start: boundary,
      };
      boundary = null;
      groups.set(runId, group);
    }
    group.Entries.push(entry);
    if (entry.Kind === "assistant") {
      if (terminalIds.has(entry.Id)) group.Terminal = entry;
      if (entry.Streaming) group.Streaming = true;
    }
  }

  const runs = new Map<string, IRunFold>();
  const hiddenRun = new Map<string, string>();
  for (const [runId, group] of groups) {
    if (unfolded.has(runId) || interrupted.has(runId) || runlessFailed.has(runId)) continue;
    const isRunning = running.has(runId);
    if (group.Streaming && !isRunning) continue;
    const hidden = new Set<string>();
    const terminalIndex = group.Terminal
      ? group.Entries.indexOf(group.Terminal)
      : group.Entries.length;
    // Folded dividers lose their place in the turn, so only the latest stays visible.
    const visibleCompaction = group.Entries.findLast((entry) => entry.Compaction)?.Id;
    for (const [index, entry] of group.Entries.entries()) {
      if (entry.Kind === "assistant") continue;
      const foldableTrailing =
        entry.Kind === "work" && (isRunning || (!entry.InProgress && !entry.Failed));
      if (!entry.Compaction && index > terminalIndex && !foldableTrailing) continue;
      if (
        entry.Id === visibleCompaction ||
        entry.Persistent ||
        live.has(entry.Id) ||
        agentPinned(input, entry)
      )
        continue;
      if (entry.Type === "notification" || entry.QuestionAnswer) continue;
      hidden.add(entry.Id);
    }
    if (!group.Entries.some((entry) => hidden.has(entry.Id) && !entry.Compaction)) continue;
    for (const id of hidden) hiddenRun.set(id, runId);
    const first = group.Entries[0]!;
    // A subagent card after the terminal entry was spawned by background work once the turn
    // settled, so it adds no turn time.
    const late = new Set(
      group.Entries.filter((entry, index) => index > terminalIndex && entry.Type === "subagent"),
    );
    const last = group.Entries.findLast((entry) => !late.has(entry)) ?? group.Entries.at(-1)!;
    const run = input.LatestRun?.Id === runId ? input.LatestRun : null;
    const elapsed =
      run?.StartedAt != null && run.CompletedAt != null
        ? elapsedMs(run.StartedAt, run.CompletedAt)
        : elapsedMs(group.Start ?? first.At, later(group.Terminal?.End ?? null, last.End)!);
    const duration = elapsed === null ? null : formatDuration(elapsed);
    const label =
      run?.Status === "interrupted"
        ? duration
          ? `You stopped after ${duration}`
          : "You stopped this response"
        : duration
          ? `Worked for ${duration}`
          : "Worked";
    runs.set(runId, {
      Members: new Set(group.Entries),
      Running: isRunning,
      Label: isRunning ? "Working" : label,
      At: group.Start ?? first.At,
      Late: late,
    });
  }

  // A stretch is a run's hidden rows between two shown rows; rows that render nothing don't end it.
  const stretches: IStretch[] = [];
  let open: IStretch | null = null;
  let shownEnd: string | null = null;
  for (const [index, entry] of entries.entries()) {
    const runId = hiddenRun.get(entry.Id);
    if (runId === undefined) {
      if (entry.Kind !== "checkpoint" && entry.Type !== "run_interrupt_request") {
        open = null;
        shownEnd = entry.End;
      }
      continue;
    }
    if (open === null || open.RunId !== runId) {
      open = { RunId: runId, Index: index, Start: shownEnd ?? entry.At, Held: [] };
      stretches.push(open);
    }
    open.Held.push(entry);
  }

  const folds = new Map<string, IFold>();
  const byRun = new Map<string, IStretch[]>();
  for (const stretch of stretches) {
    if (!stretch.Held.some((entry) => !entry.Compaction)) continue;
    byRun.set(stretch.RunId, [...(byRun.get(stretch.RunId) ?? []), stretch]);
  }
  for (const [runId, held] of byRun) {
    const run = runs.get(runId)!;
    for (const [index, stretch] of held.entries()) {
      const anchor = stretch.Held[0]!;
      const hidden = new Set(stretch.Held.map((entry) => entry.Id));
      if (index === 0) {
        folds.set(anchor.Id, {
          RunId: runId,
          Key: foldKey(runId),
          Label: run.Label,
          At: run.At,
          Running: run.Running,
          Hidden: hidden,
        });
        continue;
      }
      const end = entries
        .slice(stretch.Index, held[index + 1]?.Index ?? entries.length)
        .filter((entry) => run.Members.has(entry) && !run.Late.has(entry))
        .map((entry) => entry.End)
        .reduce<string | null>(later, null);
      const ms = elapsedMs(stretch.Start, end ?? stretch.Start);
      folds.set(anchor.Id, {
        RunId: runId,
        Key: `${foldKey(runId)}:${anchor.Id}`,
        Label: ms === null ? "Continued" : `Continued for ${formatDuration(ms)}`,
        At: stretch.Start,
        Running: false,
        Hidden: hidden,
      });
    }
  }
  return folds;
}

function terminalAssistantIds(entries: ReadonlyArray<IEntryFacts>): Set<string> {
  const lastAssistant = new Map<string, string>();
  let unkeyed = 0;
  for (const entry of entries) {
    if (entry.Kind === "user") unkeyed += 1;
    else if (entry.Kind === "assistant")
      lastAssistant.set(entry.RunId ?? `unkeyed:${unkeyed}`, entry.Id);
  }
  return new Set(lastAssistant.values());
}

// Follows deriveInFlightSteerAnswerIds: the first reply after a steer, when another one follows it.
function steerAnswerIds(entries: ReadonlyArray<IEntryFacts>): Set<string> {
  const ids = new Set<string>();
  let awaitingReply = false;
  let candidate: string | null = null;
  for (const entry of entries) {
    if (entry.Type === "reasoning") continue;
    const reply = entry.Kind === "assistant";
    if (candidate !== null && reply) ids.add(candidate);
    candidate = null;
    if (entry.Kind === "steer") awaitingReply = true;
    else if (entry.Kind === "user") awaitingReply = false;
    else if (reply && awaitingReply) {
      candidate = entry.Id;
      awaitingReply = false;
    }
  }
  return ids;
}

// Follows retainedAssistantReplyEntryIds, except that any reply a superseded attempt finished
// before the steer keeps it, not only its last output.
function retainedReplies(entries: ReadonlyArray<IEntryFacts>): Set<string> {
  return new Set(entries.flatMap((entry) => (entry.Answer === null ? [] : [entry.Id])));
}

interface IAttemptFold {
  Key: string;
  Hidden: Set<string>;
}

// Follows deriveSupersededAttemptFolds in MessagesTimeline.logic.ts.
function attemptFolds(
  entries: ReadonlyArray<IEntryFacts>,
  unfolded: ReadonlySet<string>,
  live: ReadonlySet<string>,
  retained: ReadonlySet<string>,
): Map<string, IAttemptFold> {
  const kept = new Set(
    entries.flatMap((entry) =>
      entry.AttemptId !== null && retained.has(entry.Id) ? [entry.AttemptId] : [],
    ),
  );
  const byAttempt = new Map<string, IEntryFacts[]>();
  for (const entry of entries) {
    if (
      !entry.Superseded ||
      entry.AttemptId === null ||
      kept.has(entry.AttemptId) ||
      (entry.RunId !== null && unfolded.has(entry.RunId)) ||
      entry.Kind === "user" ||
      entry.Kind === "steer" ||
      entry.Kind === "embed" ||
      entry.Kind === "sent" ||
      entry.Type === "handoff" ||
      entry.Type === "system_notice" ||
      entry.Persistent ||
      live.has(entry.Id)
    )
      continue;
    const held = byAttempt.get(entry.AttemptId) ?? [];
    held.push(entry);
    byAttempt.set(entry.AttemptId, held);
  }
  const folds = new Map<string, IAttemptFold>();
  for (const [attemptId, held] of byAttempt) {
    folds.set(held[0]!.Id, {
      Key: attemptKey(attemptId),
      Hidden: new Set(held.map((entry) => entry.Id)),
    });
  }
  return folds;
}

// Follows timelineRowEntries in MessagesTimeline.logic.ts.
function shownEntries(
  entries: ReadonlyArray<IEntryFacts>,
  visibility: ToolCallVisibility,
  answering: boolean,
): ReadonlyArray<IEntryFacts> {
  if (visibility === "showAll") return entries;
  if (visibility !== "zen")
    return entries.filter(
      (entry) =>
        entry.Hideable === null || (visibility === "hideSuccessful" && entry.Hideable === "other"),
    );
  const steerAnswers = steerAnswerIds(entries);
  const retained = retainedReplies(entries);
  return entries.filter((entry) => {
    switch (entry.Kind) {
      case "assistant":
        return !answering || steerAnswers.has(entry.Id) || retained.has(entry.Id);
      case "event":
        return entry.Type !== "subagent";
      case "work":
        return entry.Essential;
      default:
        return true;
    }
  });
}

const breaksGroup = (entry: IEntryFacts) => entry.Standalone || entry.Compaction;

// Follows deriveMessagesTimelineRows in apps/web/src/components/chat/MessagesTimeline.logic.ts,
// for one response rather than the whole thread, so a delta costs the same at any thread length.
export function layoutResponse(input: IResponseInput): ILayoutRow[] {
  const working = input.Working && input.Latest;
  const zen = input.Visibility === "zen";
  const hidden = input.Entries.filter((entry) => input.Hidden.has(entry.Id));
  const shown = shownEntries(
    input.Entries.filter((entry) => !input.Hidden.has(entry.Id)),
    input.Visibility,
    working && input.LatestRun?.TurnEnded !== true,
  );
  const unsettled = unsettledRunId(input.LatestRun);
  // Follows isPendingSteer: a steer the provider hasn't placed yet waits after the run's work.
  const pendingSteers = shown.filter(
    (entry) => entry.PendingSteer && entry.RunId !== null && entry.RunId === unsettled,
  );
  const placed =
    pendingSteers.length === 0 ? shown : shown.filter((entry) => !pendingSteers.includes(entry));
  const latestIndex = input.Latest ? placed.length - 1 : -1;
  // A reasoning row that something followed has ended, whatever its status says.
  const entries = placed.map((entry, index) =>
    entry.Type === "reasoning" && entry.InProgress && index !== latestIndex
      ? { ...entry, InProgress: false }
      : entry,
  );
  const compactionRuns = new Set(
    entries.flatMap((entry) =>
      entry.Kind === "user" && entry.Compaction && entry.RunId !== null ? [entry.RunId] : [],
    ),
  );
  const failed = new Set<string>();
  if (input.LatestRun?.Status === "failed") failed.add(input.LatestRun.Id);
  const usageLimited = new Set<string>();
  const otherFailures = new Set<string>();
  for (const entry of [...entries, ...hidden]) {
    if (entry.FailedRun === null || entry.RunId === null) continue;
    failed.add(entry.RunId);
    (entry.FailedRun === "usage_limit" ? usageLimited : otherFailures).add(entry.RunId);
  }
  const itemized = new Set(
    [...failed].filter((runId) => !usageLimited.has(runId) || otherFailures.has(runId)),
  );
  const active = new Set<string>();
  if (unsettled !== null) active.add(unsettled);
  if (working) for (const entry of entries) if (entry.RunId !== null) active.add(entry.RunId);
  // A compaction's divider stands for its whole turn, so that turn gets no running fold.
  const running = new Set(
    working && unsettled !== null && !failed.has(unsettled) && !compactionRuns.has(unsettled)
      ? [unsettled]
      : [],
  );
  const liveRunless =
    working && input.Runless ? runlessKeyOf(entries.findLast((entry) => isBoundary(entry))) : null;
  if (liveRunless !== null) running.add(liveRunless);
  const unfolded = new Set([...active, ...failed].filter((runId) => !running.has(runId)));
  const retained = retainedReplies(entries);
  const folds = zen ? new Map<string, IFold>() : turnFolds(input, entries, unfolded, running);
  const collapsed = new Set<string>();
  for (const fold of folds.values()) {
    if (!input.Expanded(fold.Key)) for (const id of fold.Hidden) collapsed.add(id);
  }
  const agentList = agentLists(input, entries, collapsed);
  const liveAgents = liveAgentsByRun(entries);
  const attempts = attemptFolds(entries, failed, liveSubagentIds(entries), retained);
  const collapsedAttempts = new Set<string>();
  for (const fold of attempts.values()) {
    if (!input.Expanded(fold.Key)) for (const id of fold.Hidden) collapsedAttempts.add(id);
  }
  const inActiveRun = (entry: IEntryFacts) =>
    entry.InProgress && (entry.RunId === null ? liveRunless !== null : running.has(entry.RunId));
  const first = entries[0];
  const headerIndex =
    first !== undefined && (first.Kind === "user" || first.Type === "notification") ? 1 : 0;
  // A running run's fold shows from its start, before it has any rows to hide.
  const pendingFold = zen
    ? undefined
    : [...running].find((runId) => ![...folds.values()].some((fold) => fold.RunId === runId));

  // Follows deriveMessagesTimelineRows: the compaction row stands in for a bare `/compact` prompt,
  // and for the answered "compact before continuing?" question that asked for it.
  const compactedRuns = new Set(
    entries.flatMap((entry) => (entry.Kind === "work" && entry.Compaction ? [entry.RunId] : [])),
  );
  const resumeAges = new Map<string, string>();
  const askedAge = new Map<string, string>();
  for (const entry of entries) {
    if (entry.Kind !== "work" || entry.RunId === null) continue;
    const age = askedAge.get(entry.RunId);
    if (entry.Compaction && age !== undefined) {
      resumeAges.set(entry.Id, age);
      askedAge.delete(entry.RunId);
    }
    if (entry.ResumeAge !== null) askedAge.set(entry.RunId, entry.ResumeAge);
  }
  // Follows turnDiffSummaryByAssistantMessageId: a run's changed files show on its last reply.
  const lastReplies = new Map<string, string>();
  for (const entry of entries) {
    if (entry.Kind === "assistant" && entry.RunId !== null) lastReplies.set(entry.RunId, entry.Id);
  }
  const replyCards = new Map<string, string>();
  for (const entry of entries) {
    if (entry.Kind !== "checkpoint" || entry.RunId === null) continue;
    const reply = lastReplies.get(entry.RunId);
    if (reply !== undefined) replyCards.set(reply, entry.Id);
  }
  const rows: ILayoutRow[] = [];
  const rowRuns: IRowRun[] = [];
  let lastCompaction: IEntryFacts | null = null;
  let subagents: {
    Index: number;
    Ids: string[];
    RunId: string | null;
    Turn: string | null;
  } | null = null;
  const push = (row: ILayoutRow, runId: string | null = null, trail: ITrail = "other") => {
    rows.push(row);
    rowRuns.push({ RunId: runId, Trail: trail });
  };
  const pushPendingFold = () => {
    if (pendingFold === undefined) return;
    const key = foldKey(pendingFold);
    push({
      Kind: "fold",
      Key: key,
      Label: "Working",
      Expanded: input.Expanded(key),
      At: first?.At ?? "",
      Running: true,
      Agents: liveAgents.get(pendingFold) ?? 0,
    });
  };

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (index === headerIndex) pushPendingFold();
    if (entry.Type === "run_interrupt_request") continue;
    // A stopped compaction's own divider already says it stopped.
    if (
      entry.Type === "run_interrupt_result" &&
      entry.RunId !== null &&
      compactionRuns.has(entry.RunId) &&
      compactedRuns.has(entry.RunId)
    )
      continue;
    const fold = folds.get(entry.Id);
    if (fold !== undefined) {
      push({
        Kind: "fold",
        Key: fold.Key,
        Label: fold.Label,
        Expanded: input.Expanded(fold.Key),
        At: fold.At,
        Running: fold.Running,
        Agents: liveAgents.get(fold.RunId) ?? 0,
      });
    }
    if (collapsed.has(entry.Id) || agentList.Hidden.has(entry.Id)) continue;
    const attempt = attempts.get(entry.Id);
    if (attempt !== undefined)
      push(
        { Kind: "attempt", Key: attempt.Key, Expanded: input.Expanded(attempt.Key) },
        entry.RunId,
      );
    if (collapsedAttempts.has(entry.Id)) continue;
    if (entry.Kind === "user" && entry.Compaction) {
      if (compactedRuns.has(entry.RunId)) continue;
      if (entry.RunId !== null) {
        push(
          {
            Kind: "compacting",
            Key: `compaction:${entry.RunId}`,
            Id: entry.Id,
            Pending: working && entry.RunId === unsettled && !failed.has(entry.RunId),
          },
          entry.RunId,
        );
        continue;
      }
    }
    if (entry.ResumeAge !== null && entry.RunId !== null && compactedRuns.has(entry.RunId))
      continue;

    // Follows deriveMessagesTimelineRows: back-to-back subagents of one provider turn share a row.
    if (entry.Type === "subagent") {
      if (
        subagents !== null &&
        subagents.Index === rows.length - 1 &&
        subagents.RunId === entry.RunId &&
        subagents.Turn === entry.Turn
      ) {
        subagents.Ids.push(entry.Id);
        rows[subagents.Index] = {
          Kind: "subagents",
          Key: subagentsKey(subagents.Ids[0]!),
          Ids: [...subagents.Ids],
          More: agentList.More.get(entry.Id) ?? null,
        };
        continue;
      }
      push(
        {
          Kind: "subagents",
          Key: subagentsKey(entry.Id),
          Ids: [entry.Id],
          More: agentList.More.get(entry.Id) ?? null,
        },
        entry.RunId,
      );
      subagents = { Index: rows.length - 1, Ids: [entry.Id], RunId: entry.RunId, Turn: entry.Turn };
      continue;
    }
    if (entry.Kind !== "work") {
      if (entry.Kind === "checkpoint" && entry.RunId !== null && lastReplies.has(entry.RunId))
        continue;
      const meta =
        entry.Kind === "assistant" &&
        !(entry.RunId === null ? false : active.has(entry.RunId)) &&
        isTerminal(entries, index);
      const trail: ITrail =
        entry.Kind === "user" || entry.Kind === "steer" || entry.Kind === "assistant"
          ? "message"
          : "other";
      const files = replyCards.get(entry.Id);
      push(
        {
          Kind: "item",
          Key: entry.Id,
          Id: entry.Id,
          Meta: meta,
          ...(files === undefined ? {} : { Files: files }),
        },
        entry.RunId,
        trail,
      );
      continue;
    }
    if (entry.Compaction) {
      const row: ILayoutRow = {
        Kind: "compaction",
        Key: entry.Id,
        Id: entry.Id,
        Age: resumeAges.get(entry.Id) ?? null,
      };
      // Follows lastCompactionRunId in deriveMessagesTimelineRows: a retry replaces its run's
      // compaction just before it, unless that one failed.
      if (
        rows.at(-1)?.Kind === "compaction" &&
        lastCompaction !== null &&
        !lastCompaction.Failed &&
        lastCompaction.RunId === entry.RunId
      ) {
        rows[rows.length - 1] = row;
        rowRuns[rowRuns.length - 1] = { RunId: entry.RunId, Trail: "work" };
      } else push(row, entry.RunId, "work");
      lastCompaction = entry;
      continue;
    }
    if (entry.Standalone || (entry.RunId !== null && itemized.has(entry.RunId))) {
      const tool = entry.ToolLike || (entry.Type === "error" && entry.Failed);
      push(
        { Kind: "item", Key: entry.Id, Id: entry.Id, Meta: false },
        entry.RunId,
        tool ? "tool" : "work",
      );
      continue;
    }
    const grouped = [entry];
    let cursor = index + 1;
    while (cursor < entries.length) {
      const next = entries[cursor]!;
      if (
        next.Kind !== "work" ||
        breaksGroup(next) ||
        collapsed.has(next.Id) ||
        folds.has(next.Id) ||
        collapsedAttempts.has(next.Id) ||
        attempts.has(next.Id) ||
        next.RunId !== entry.RunId ||
        next.AttemptId !== entry.AttemptId
      )
        break;
      grouped.push(next);
      cursor += 1;
    }
    index = cursor - 1;
    const visible = grouped.filter((held) => (inActiveRun(held) ? held.VisibleLive : held.Visible));
    if (visible.length === 0) continue;
    const key = groupKey(entry.Id);
    if (visible.length === 1 && visible[0]!.ToolLike) {
      push({ Kind: "single", Key: entry.Id, Id: visible[0]!.Id }, entry.RunId, "tool");
    } else {
      push(
        {
          Kind: "group",
          Key: key,
          Ids: visible.map((held) => held.Id),
          Expanded: input.Expanded(key),
          At: entry.At,
        },
        entry.RunId,
        "trailing",
      );
    }
  }

  if (headerIndex >= entries.length) pushPendingFold();
  for (const steer of pendingSteers)
    push({ Kind: "item", Key: steer.Id, Id: steer.Id, Meta: false }, steer.RunId, "message");
  return joinOwnMessages(placeMeta(rows, rowRuns), shown, input);
}

// Follows groupedWithNext, groupedWithPrevious and continuesSteer in deriveMessagesTimelineRows.
function joinOwnMessages(
  rows: ILayoutRow[],
  entries: ReadonlyArray<IEntryFacts>,
  { OwnAbove, OwnBelow }: IResponseInput,
): ILayoutRow[] {
  const own = new Map(entries.flatMap((entry) => (entry.Own ? [[entry.Id, entry.Kind]] : [])));
  const kindOf = (row: ILayoutRow | undefined) =>
    row?.Kind === "item" ? own.get(row.Id) : undefined;
  return rows.map((row, index) => {
    const kind = kindOf(row);
    if (row.Kind !== "item" || kind === undefined) return row;
    const above = kindOf(rows[index - 1]);
    const joinsAbove = index === 0 ? OwnAbove : above !== undefined;
    const joinsBelow = index === rows.length - 1 ? OwnBelow : kindOf(rows[index + 1]) !== undefined;
    return {
      ...row,
      ...(kind === "steer" && above === "steer" ? { ContinuesSteer: true } : {}),
      ...(joinsAbove ? { JoinsAbove: true } : {}),
      ...(joinsBelow ? { JoinsBelow: true } : {}),
    };
  });
}

/** Whether a response's first row is the person's own message. */
export function startsWithOwnMessage(
  draft: IOpenThread,
  ids: readonly string[],
  hidden: ReadonlySet<string>,
): boolean {
  for (const id of ids) {
    const item = timelineItem(draft, id);
    if (item === undefined || hidden.has(id) || !isRowVisible(draft, id)) continue;
    if (
      repeatsAnswer(
        item,
        (held) => timelineItem(draft, held),
        ids,
        () => draft.Timeline,
      )
    )
      continue;
    const facts = entryFacts(item);
    if (facts !== null) return facts.Own && !(facts.Compaction && facts.RunId !== null);
  }
  return false;
}

/**
 * Whether a response can end with the person's own message: none of its replies comes after the last
 * one. What the work after that message shows as takes the response's whole layout to know.
 */
export function mayEndWithOwnMessage(draft: IOpenThread, ids: readonly string[]): boolean {
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    const item = timelineItem(draft, ids[index]!);
    if (item === undefined || !isRowVisible(draft, item.id)) continue;
    if (item.type === "user_message") return true;
    if (
      item.type === "assistant_message" &&
      !turnItemIsWithdrawnReply(item as unknown as OrchestrationV2TurnItem)
    )
      return false;
  }
  return false;
}

export function endsWithOwnMessage(input: IResponseInput): boolean {
  const last = layoutResponse(input).at(-1);
  return last?.Kind === "item" && input.Entries.some((entry) => entry.Id === last.Id && entry.Own);
}

function isTerminal(entries: ReadonlyArray<IEntryFacts>, index: number): boolean {
  const entry = entries[index]!;
  for (let next = index + 1; next < entries.length; next += 1) {
    const later = entries[next]!;
    if (later.Kind === "assistant" && later.RunId === entry.RunId) return false;
  }
  return true;
}

/**
 * How a row counts when a reply's actions look for the work after it: a message ends the search, a
 * summary is trailing work, and a single work row is when it's a tool.
 */
type ITrail = "message" | "trailing" | "work" | "tool" | "other";

interface IRowRun {
  RunId: string | null;
  Trail: ITrail;
}

// Follows attachTrailingToolGroupsToAssistant: a reply's copy and time move below the tool work
// that followed it in its run.
function placeMeta(rows: ILayoutRow[], runs: ReadonlyArray<IRowRun>): ILayoutRow[] {
  const after = new Map<number, ILayoutRow>();
  const moved = new Set<number>();
  for (const [index, row] of rows.entries()) {
    const runId = runs[index]!.RunId;
    if (row.Kind !== "item" || !row.Meta || runId === null) continue;
    let last = -1;
    let trailing = false;
    for (let next = index + 1; next < rows.length; next += 1) {
      const { RunId, Trail } = runs[next]!;
      if (Trail === "message") break;
      if (RunId !== runId || Trail === "other") continue;
      if (Trail !== "work") trailing = true;
      if (trailing) last = next;
    }
    if (last < 0) continue;
    moved.add(index);
    after.set(last, { Kind: "meta", Key: `meta:${row.Id}`, Id: row.Id });
  }
  const result: ILayoutRow[] = [];
  for (const [index, row] of rows.entries()) {
    result.push(moved.has(index) && row.Kind === "item" ? { ...row, Meta: false } : row);
    const meta = after.get(index);
    if (meta !== undefined) result.push(meta);
  }
  return result;
}

const NO_ROWS: readonly string[] = [];

/** The rows of the responses above and below each one. */
export function responseNeighbours(
  held: IResponseSegments,
): ReadonlyMap<string, { Above: readonly string[]; Below: readonly string[] }> {
  const rowsAt = (index: number) => held.Segments[held.Starts[index] ?? ""] ?? NO_ROWS;
  return new Map(
    held.Starts.map((start, index) => [
      start,
      { Above: rowsAt(index - 1), Below: rowsAt(index + 1) },
    ]),
  );
}

export interface IResponseSegments {
  Ids: readonly string[];
  Starts: string[];
  Segments: Record<string, string[]>;
}

/**
 * Splits rows into responses, each keyed by its first id. When the rows only grew past the last
 * response's start, the earlier responses keep their arrays and only the last is split again.
 */
export function segmentResponses(
  previous: IResponseSegments | undefined,
  ids: readonly string[],
  starts: (id: string) => boolean,
): IResponseSegments {
  let from = 0;
  const kept: string[] = [];
  const segments: Record<string, string[]> = {};
  const lastStart = previous?.Starts.at(-1);
  if (previous !== undefined && lastStart !== undefined) {
    const lastIndex = previous.Ids.length - previous.Segments[lastStart]!.length;
    let shared = lastIndex <= ids.length;
    for (let index = 0; shared && index <= lastIndex && index < previous.Ids.length; index += 1) {
      if (previous.Ids[index] !== ids[index]) shared = false;
    }
    if (shared) {
      for (const start of previous.Starts.slice(0, -1)) {
        kept.push(start);
        segments[start] = previous.Segments[start]!;
      }
      from = lastIndex;
    }
  }
  let current: string[] | null = null;
  for (let index = from; index < ids.length; index += 1) {
    const id = ids[index]!;
    if (current === null || starts(id)) {
      current = [];
      kept.push(id);
      segments[id] = current;
    }
    current.push(id);
  }
  return { Ids: ids, Starts: kept, Segments: segments };
}
