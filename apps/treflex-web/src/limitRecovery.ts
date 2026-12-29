import {
  limitRecoveryOwnsSnooze,
  withoutUsageLimitNoticeRows,
} from "@t3tools/client-runtime/state/thread-execution";
import { RunId } from "@t3tools/contracts";
import { usageLimitNoticeResetAt } from "@t3tools/shared/orchestrationV2ThreadError";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import {
  action,
  attempt,
  getData,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { sendThreadCommand } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import type { IWireThreadShell, IWireTurnItem } from "./Infrastructure/wire";
import { showsCopy } from "./OpenThread";
import { threadRuntimeError } from "./threadError";
import type { IThreadSession } from "./ThreadSession";
import { type ITimestampFormat, upcomingTimestamp } from "./timestamps";

export interface ILimitStop {
  Thread: IWireThreadShell;
  RunId: string;
  Code: string | null;
}

// Follows limitRecoveryRun in apps/web/src/components/ChatView.tsx.
/** The run a provider's usage limit stopped, while the thread is still stopped there. */
export function* limitStop(draft: IThreadSession): SelectorGenerator<ILimitStop | null> {
  if (draft.NewThreadProjectId !== null) return null;
  const replica = yield* getData(draft, "Replica");
  const held = replica?.OpenThreads[draft.ThreadId];
  const row = replica?.Shell.Threads[draft.ThreadId];
  if (held === undefined || row?.latestRunId == null) return null;
  const error = threadRuntimeError(held);
  if (error?.Class !== "usage_limit") return null;
  return { Thread: row, RunId: row.latestRunId, Code: error.Code };
}

// Follows deriveUsageLimitNoticeRows in packages/client-runtime/src/state/threadExecution.ts.
/** The timeline rows that say only what the usage limit banner does. */
export function* limitNoticeRows(draft: IThreadSession): SelectorGenerator<string[]> {
  if ((yield* limitStop(draft)) === null) return [];
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  const failure = thread?.TurnItems[threadRuntimeError(thread)?.ItemId ?? ""];
  if (thread === undefined || failure === undefined) return [];
  const rootNodeId = thread.Runs[failure.runId ?? ""]?.rootNodeId;
  const rows: string[] = [];
  let last: IWireTurnItem | null = null;
  for (const item of Object.values(thread.TurnItems)) {
    if (item.runId !== failure.runId) continue;
    const ownTurn = item.providerTurnId !== null && item.providerTurnId === failure.providerTurnId;
    if (item.type === "error") {
      const limited = item.status === "failed" && item.failure.class === "usage_limit";
      if (limited && item.nodeId === rootNodeId) rows.push(item.id);
    } else if (item.type === "system_notice") {
      const pauses =
        item.nativeItemRef?.driver === "claudeAgent" &&
        item.nativeItemRef.nativeId?.startsWith(`usage-limit:${item.providerTurnId}:`) === true;
      if (ownTurn && pauses && item.nodeId === rootNodeId && item.parentItemId === null)
        rows.push(item.id);
    } else if (item.type === "assistant_message" && ownTurn && item.parentItemId === null) {
      if (last === null || item.ordinal > last.ordinal) last = item;
    }
  }
  if (last !== null && saysOnlyTheLimit(last)) rows.push(last.id);
  return rows;
}

const saysOnlyTheLimit = (item: IWireTurnItem) =>
  withoutUsageLimitNoticeRows([{ item }] as never, {
    itemIds: new Set(),
    providerNoticeItemId: item.id as never,
  }).length === 0;

const millis = (at: string | null | undefined) => (at == null ? null : Date.parse(at));

export interface ILimitRecovery {
  RunId: string;
  ResetAt: string | null;
  Kind: "limit" | "chatGpt" | "chatGptWorkspace";
  Description: string;
  /** The reset or retry time, for a workspace limit whose description says something else. */
  Retry: string | null;
  CanSchedule: boolean;
  AutoResume: boolean;
  /** The snooze this notice set still holds the thread. */
  Snoozed: boolean;
  ResetPassed: boolean;
}

// Follows limitRecoveryScheduleState and usageLimitRecoveryBannerItem in
// apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx.
export function limitRecovery(
  stop: ILimitStop,
  now: number,
  format: ITimestampFormat,
): ILimitRecovery {
  const { Thread: thread, Code: code } = stop;
  const runId = RunId.make(stop.RunId);
  const recovery = thread.limitRecovery ?? null;
  const snoozedUntil = thread.snoozedUntil ?? null;
  const stoppedAt = Date.parse(
    thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt,
  );
  const providerResetAt = thread.usageLimitResetAt ?? null;
  const resetAt = usageLimitNoticeResetAt({
    runId,
    resetAt: providerResetAt,
    stoppedAtMs: stoppedAt,
    recovery,
    snoozedUntilMs: millis(snoozedUntil),
    nowMs: now,
  });
  const passed = (at: string | null) => at !== null && Date.parse(at) <= now;
  // The server refuses recovery changes while a request is pending.
  const canSchedule =
    thread.settledOverride !== "settled" &&
    thread.pendingRuntimeRequest == null &&
    resetAt !== null &&
    Date.parse(resetAt) > stoppedAt;
  const autoResume =
    canSchedule &&
    recovery?.runId === runId &&
    recovery.resetAt === resetAt &&
    recovery.autoResume === true;
  const displayAt =
    autoResume && snoozedUntil !== null && Date.parse(snoozedUntil) > Date.parse(resetAt)
      ? snoozedUntil
      : resetAt;
  const resumesLater = autoResume && !passed(displayAt);
  const shownAt = resumesLater ? displayAt : resetAt;
  const isRetry = resetAt !== providerResetAt;
  const when = () => {
    if (isRetry && passed(displayAt)) return "Waiting to retry";
    if (shownAt === null) return "Reset time unavailable; retry manually";
    const verb = resumesLater ? "Resumes" : passed(resetAt) ? "Reset" : "Resets";
    return `${verb} ${upcomingTimestamp(shownAt, now, format)}`;
  };
  const workspace = code === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;
  return {
    RunId: stop.RunId,
    ResetAt: resetAt,
    Kind: workspace ? "chatGptWorkspace" : code === CHATGPT_USAGE_LIMIT_CODE ? "chatGpt" : "limit",
    Description: workspace
      ? "You've reached your workspace's limit for using your ChatGPT plan in other apps."
      : when(),
    Retry: workspace && isRetry && autoResume ? when() : null,
    CanSchedule: canSchedule,
    AutoResume: autoResume,
    Snoozed:
      limitRecoveryOwnsSnooze({ runId, resetAt, recovery: recovery as never, snoozedUntil }) &&
      !passed(resetAt),
    ResetPassed: passed(resetAt),
  };
}

interface ILimitTarget {
  RunId: string;
  ResetAt: string;
}

function* changeRecovery(
  draft: IThreadSession,
  target: ILimitTarget,
  change: { AutoResume: boolean } | { Snooze: boolean },
  refusal: string,
): OpenGenerator {
  const held = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (held !== undefined && (yield* select(showsCopy, held))) return;
  const [failure] = yield* attempt(
    open(
      sendThreadCommand(draft.EnvironmentId, draft.ThreadId, {
        Kind: "limitRecovery",
        RunId: target.RunId,
        ResetAt: target.ResetAt,
        ...change,
      }),
    ),
    ServerError,
  );
  if (failure) yield* toastFailure(refusal, failure);
}

/** Has the server continue the thread once the limit resets, or straight away if it has. */
export const setLimitAutoResume = action(
  function* setLimitAutoResume(
    draft: IThreadSession,
    target: ILimitTarget,
    autoResume: boolean,
  ): OpenGenerator {
    yield* changeRecovery(
      draft,
      target,
      { AutoResume: autoResume },
      "Could not change auto-resume",
    );
  },
  { whileRunning: "ignore" },
);

export const setLimitSnooze = action(
  function* setLimitSnooze(
    draft: IThreadSession,
    target: ILimitTarget,
    snooze: boolean,
  ): OpenGenerator {
    yield* changeRecovery(draft, target, { Snooze: snooze }, "Could not snooze thread");
  },
  { whileRunning: "ignore" },
);
