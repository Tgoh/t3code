import { resolvePendingHandoff } from "@t3tools/client-runtime/handoff";
import {
  type ContextWindowSnapshot,
  deriveLatestContextWindowSnapshot,
  hasDismissedResumeCompaction,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
  shouldOfferResumeCompaction,
} from "@t3tools/client-runtime/state/context-window";
import {
  IDLE_COMPACTING_LABELS,
  IDLE_COMPACTION_TITLES,
} from "@t3tools/client-runtime/user-message";
import {
  contextCompactionLabel,
  contextCompactionTokenCounts,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  idleCompactionOf,
  isCompactionCommandMessage,
  isOrchestrationV2WorkActive,
  type OrchestrationV2IdleCompaction,
  type ProviderInstanceId,
  resolveIdleCompaction,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { SelectorGenerator } from "treflex";

import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { type IOpenThread, isRowVisible, timelineItem } from "./OpenThread";

export interface ICompactionInput {
  Thread: IOpenThread;
  /** The loaded timeline's visible items, oldest first. */
  Items: () => IWireTurnItem[];
  Selection: IWireModelSelection;
  Config: Pick<IWireServerConfig, "providers" | "settings">;
  Idle: boolean;
  Now: number;
  EnvironmentId: string;
  /** This device's `CompactionDismissed` preference. */
  Dismissed: readonly string[];
}

// Follows the `t3code:resume-compaction-dismissed:${environmentId}:${instanceId}` key in
// apps/web/src/components/ChatView.tsx, held here in one per-device preference.
export const compactionDismissalKey = (environmentId: string, instanceId: string) =>
  `${environmentId}:${instanceId}`;

/** Whether one of the thread's questions was answered "Don't ask again" to compacting. */
export function dismissedIn(open: Pick<IOpenThread, "RuntimeRequests">): boolean {
  return hasDismissedResumeCompaction(
    Object.values(open.RuntimeRequests).flatMap((request) =>
      request.kind === "user_input" && request.status === "resolved"
        ? [{ kind: "user-input.resolved", payload: { answers: request.answers } }]
        : [],
    ),
  );
}

const isPrompt = (item: IWireTurnItem) =>
  item.type === "user_message" &&
  (item.text.trim().toLowerCase() !== "/compact" || item.attachments.length > 0);

/**
 * Whether there is anything to compact. Follows hasCompactableConversation in
 * apps/web/src/components/ChatView.logic.ts: the loaded page may hold no message of a long turn.
 */
export function hasCompactableConversation(
  open: IOpenThread,
  latestUserMessageAt: string | null,
): boolean {
  if (open.History?.HasMore === true && latestUserMessageAt !== null) return true;
  return open.Timeline.some((id) => {
    const item = timelineItem(open, id);
    return item !== undefined && isPrompt(item) && isRowVisible(open, id);
  });
}

const activeProviderThread = (open: IOpenThread) => {
  const id = open.Thread?.activeProviderThreadId;
  return id == null ? undefined : open.ProviderThreads[id];
};

function liveTokenUsage(
  open: IOpenThread,
  counts: (turn: { providerThreadId: string | null }) => boolean,
  /** Whether a fork that hasn't run yet reads the usage of the conversation it came from. */
  fromSource: boolean,
) {
  return latestProviderTurnTokenUsage(
    keptProviderTurns({
      providerTurns: Object.values(open.ProviderTurns),
      runs: Object.values(open.Runs),
      attempts: Object.values(open.Attempts),
    } as never).filter(counts),
    (fromSource
      ? { thread: open.Thread, contextTransfers: Object.values(open.ContextTransfers) }
      : null) as never,
    (activeProviderThread(open) ?? null) as never,
  );
}

const dated = (iso: string | null | undefined) => (iso == null ? null : DateTime.makeUnsafe(iso));

/** The shared snapshot, which reads times as `DateTime` where this client holds wire strings. */
function contextSnapshot(
  open: IOpenThread,
  live: ReturnType<typeof latestProviderTurnTokenUsage>,
  items: readonly IWireTurnItem[],
): ContextWindowSnapshot | null {
  const compactions = items.flatMap((item) =>
    item.type === "compaction"
      ? [
          {
            item: {
              ...item,
              startedAt: dated(item.startedAt),
              completedAt: dated(item.completedAt),
              updatedAt: dated(item.updatedAt),
            },
          },
        ]
      : [],
  );
  const providerThread = activeProviderThread(open);
  return deriveLatestContextWindowSnapshot(
    compactions as never,
    live,
    (providerThread === undefined
      ? null
      : { ...providerThread, updatedAt: dated(providerThread.updatedAt) }) as never,
  );
}

/** How full the thread's context is, as `activeContextWindow` in stock's ChatView.tsx. */
export function* contextWindow(
  draft: IOpenThread,
): SelectorGenerator<ContextWindowSnapshot | null> {
  if (draft.Thread === null) return null;
  const compactions = draft.Timeline.flatMap((id) => {
    const item = timelineItem(draft, id);
    return item?.type === "compaction" && isRowVisible(draft, id) ? [item] : [];
  });
  return contextSnapshot(
    draft,
    liveTokenUsage(draft, () => true, true),
    compactions,
  );
}

/**
 * The tokens the next send compacts first, or null when it sends as is.
 * Follows compactBeforeSendTokens in packages/client-runtime/src/state/contextWindow.ts.
 */
export function compactBeforeSendTokens(input: ICompactionInput): number | null {
  const open = input.Thread;
  const thread = open.Thread;
  const provider = input.Config.providers.find(
    (entry) => entry.instanceId === input.Selection.instanceId,
  );
  if (
    thread == null ||
    provider === undefined ||
    input.Dismissed.includes(compactionDismissalKey(input.EnvironmentId, provider.instanceId)) ||
    !input.Idle ||
    !provider.slashCommands.some((command) => command.name === "compact") ||
    resolveIdleCompaction(
      input.Config.settings as never,
      provider.instanceId as ProviderInstanceId,
    ) === "off"
  )
    return null;
  const runs = Object.values(open.Runs).sort((left, right) => left.ordinal - right.ordinal);
  const requests = Object.values(open.RuntimeRequests);
  if (
    requests.some((request) => request.status === "pending") ||
    runs.some((run) => run.status === "queued" && run.queueHeld === true)
  )
    return null;
  const items = input.Items();
  const hasPrompt = items.some(isPrompt);
  const promptRuns = hasPrompt
    ? null
    : new Set(items.flatMap((item) => (item.type === "user_message" ? [item.runId] : [])));
  if (
    !hasPrompt &&
    !runs.some(
      (run) => run.status !== "rolled_back" && run.startedAt !== null && !promptRuns!.has(run.id),
    )
  )
    return null;
  if (
    resolvePendingHandoff(
      { runs, visibleTurnItems: items } as never,
      input.Selection as never,
      input.Config.providers as never,
    ) !== null
  )
    return null;
  if (dismissedIn(open)) return null;
  const live = liveTokenUsage(
    open,
    (turn) => turn.providerThreadId === thread.activeProviderThreadId,
    input.Selection.instanceId === thread.modelSelection.instanceId,
  );
  const usage = contextSnapshot(open, live, items);
  return usage !== null &&
    shouldOfferResumeCompaction({
      provider: provider.driver,
      usedTokens: usage.usedTokens,
      updatedAt: usage.updatedAt,
      promptCacheTtlMs: live?.promptCacheTtlMs,
      now: DateTime.formatIso(DateTime.makeUnsafe(input.Now)),
    })
    ? usage.usedTokens
    : null;
}

type ICompactionItem = Extract<IWireTurnItem, { type: "compaction" }>;

/** Why T3 Code sent the `/compact` that ran this item, or undefined for one someone asked for. */
export function compactionReason(
  open: Pick<IOpenThread, "Runs" | "Messages">,
  item: Pick<IWireTurnItem, "runId">,
): OrchestrationV2IdleCompaction | undefined {
  const run = item.runId === null ? undefined : open.Runs[item.runId];
  const message = run === undefined ? undefined : open.Messages[run.userMessageId];
  return message === undefined ? undefined : idleCompactionOf(message as never);
}

/**
 * Follows the context-compaction row in deriveMessagesTimelineRows,
 * apps/web/src/components/chat/MessagesTimeline.logic.ts.
 */
export function compactionLabel(
  item: ICompactionItem,
  reason: OrchestrationV2IdleCompaction | undefined,
  /** The idle time named by the answered "compact before continuing?" question that ran it. */
  age: string | null = null,
): string {
  const label = contextCompactionLabel(item as never);
  const title =
    reason !== undefined
      ? IDLE_COMPACTION_TITLES[reason]
      : age !== null
        ? `Context compacted after ${age} idle`
        : undefined;
  if (
    title === undefined ||
    item.status === "failed" ||
    item.status === "cancelled" ||
    item.status === "interrupted"
  )
    return label;
  if (isOrchestrationV2WorkActive(item.status))
    return reason === undefined ? label : IDLE_COMPACTING_LABELS[reason];
  const tokens = contextCompactionTokenCounts(item as never);
  return tokens === null ? title : `${title} ${tokens.before} → ${tokens.after} tokens`;
}

/** The provider's reason a compaction failed, when it gave one. */
export const compactionFailure = (item: ICompactionItem): string | null =>
  item.status === "failed" ? item.summary?.trim() || null : null;

/** A bare `/compact` prompt, which stock shows as its compaction row rather than a message. */
export const isCompactPrompt = (item: IWireTurnItem) =>
  item.type === "user_message" &&
  isCompactionCommandMessage({ role: "user", text: item.text, attachments: item.attachments });

// Follows formatContextWindowTokens in apps/web/src/lib/contextWindow.ts.
export function formatContextTokens(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (value < 1_000) return `${Math.round(value)}`;
  if (value < 10_000) return `${Math.round(value / 100) / 10}k`;
  if (value < 999_500) return `${Math.round(value / 1_000)}k`;
  return `${Math.round(value / 100_000) / 10}m`;
}
