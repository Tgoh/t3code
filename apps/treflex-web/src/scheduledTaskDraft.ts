// Follows apps/web/src/components/settings/scheduledTasksSettings.logic.ts, and the checks in
// `submit` of ScheduledTaskEditorForm in ScheduledTasksSettings.tsx beside it. The draft keeps
// stock's field names, since client-runtime's webhook helpers read them.
import {
  cannotInheritWebhookSettings,
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
  webhookDedupeDraft,
  type WebhookDedupeDraft,
  webhookDedupeDraftChanged,
  type WebhookFilterDraft,
  webhookFilterDrafts,
  webhookFilterDraftsChanged,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import type { ScheduledTaskTemplate } from "@t3tools/client-runtime/scheduled-task-templates";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { weekdayShortLabel } from "@t3tools/client-runtime/weekday-label";
import {
  clampManagedRuntimeMode,
  isWebhookDedupeTemplate,
  type ManagedPolicySummary,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ModelSelection,
  ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScheduledTask,
  ScheduledTaskId,
  type ScheduledTaskSchedule,
  type ScheduledTaskSendMode,
  type ScheduledTaskThreadMode,
  scheduledTaskThreadMode,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskUpsertSchedule,
  ThreadId,
} from "@t3tools/contracts";

import { dateTimeTimestamp, type ITimestampFormat, relativeTimeAgo, timeOfDay } from "./timestamps";

export const dayLabel = (day: number) => weekdayShortLabel(day, "en");

export function scheduleLabel(
  schedule: ScheduledTaskSchedule,
  format: ITimestampFormat,
  timeZone?: string,
  runAt?: string | null,
): string {
  if (schedule.type === "webhook") return "On webhook";
  if (schedule.type === "once") return `Once, ${dateTimeTimestamp(schedule.runAt, format)}`;
  if (schedule.type === "interval") {
    const minutes = schedule.everyMs / 60_000;
    return Number.isInteger(minutes)
      ? `Every ${minutes} min`
      : `Every ${Math.round(schedule.everyMs / 1000)} sec`;
  }
  const weekdays = [...new Set(schedule.weekdays ?? [])]
    .filter((day) => day >= 0 && day <= 6)
    .toSorted((left, right) => left - right);
  const zone = scheduleTimeZoneLabel(timeZone, runAt);
  const time = [timeOfDay(schedule.timeOfDay, format), zone].filter(Boolean).join(" ");
  if (weekdays.length === 0 || weekdays.length === 7) return `Daily at ${time}`;
  if (weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5))
    return `Weekdays at ${time}`;
  return `${weekdays.map(dayLabel).join(", ")} at ${time}`;
}

export function scheduledRelativeLabel(value: string | null, now: number): string {
  const at = value === null ? Number.NaN : Date.parse(value);
  if (value === null || Number.isNaN(at)) return "Not scheduled";
  if (at <= now) return relativeTimeAgo(value, now);
  const minutes = Math.ceil((at - now) / 60_000);
  if (minutes < 2) return "in under a minute";
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
}

const DELIVERY_LABELS: Record<string, string> = {
  dispatch_failed: "Run failed",
  duplicate: "Duplicate",
  coalesced: "Coalesced",
  filtered: "Filtered",
  rejected_signature: "Bad signature",
  disabled: "Task paused",
  rate_limited: "Rate limited",
  expired: "Too old",
};

interface IDeliveryOutcome {
  readonly outcome: string;
  readonly pendingWindow?: boolean | undefined;
}

export function deliveryLabel(delivery: IDeliveryOutcome): string {
  if (delivery.outcome === "accepted") return delivery.pendingWindow ? "Opened window" : "Ran";
  return DELIVERY_LABELS[delivery.outcome] ?? delivery.outcome.replaceAll("_", " ");
}

const SKIPPED = new Set(["duplicate", "coalesced", "disabled", "rate_limited", "expired"]);

export function deliveryVariant(delivery: IDeliveryOutcome) {
  const outcome = delivery.pendingWindow ? "coalesced" : delivery.outcome;
  if (outcome === "accepted") return "success";
  if (SKIPPED.has(outcome)) return "warning";
  return outcome === "dispatch_failed" || outcome === "rejected_signature" ? "error" : "outline";
}

export type IScheduleMode = "fixed" | "once" | "interval" | "webhook";
export type IWorkspaceMode = "root" | "worktree" | "existing_worktree";

export interface ITaskDraft extends WebhookDedupeDraft {
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly scheduleMode: IScheduleMode;
  readonly intervalMinutes: string;
  readonly timeOfDay: string;
  /** A `datetime-local` input's value, such as 2026-11-02T15:00. */
  readonly runAt: string;
  /** The stored ISO run time, sent back unchanged when the field wasn't edited. */
  readonly savedRunAt: string;
  readonly weekdays: readonly number[];
  readonly projectId: string;
  readonly threadId: string;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly sendMode: ScheduledTaskSendMode;
  readonly workspaceMode: IWorkspaceMode;
  readonly baseRef: string;
  readonly startFromOrigin: boolean;
  readonly existingWorktreePath: string;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly gateScript: string;
  readonly signatureEnabled: boolean;
  readonly signatureHeader: string;
  readonly signatureEncoding: "hex" | "base64";
  readonly signaturePrefix: string;
  /** Write-only: empty keeps the secret already stored on the server. */
  readonly signatureSecret: string;
  readonly maxDeliveryAgeMinutes: string;
  readonly filters: ReadonlyArray<WebhookFilterDraft>;
  /** The filter rows the form opened with. */
  readonly savedFilters: ReadonlyArray<WebhookFilterDraft>;
}

const SIGNATURE_DEFAULTS = {
  signatureHeader: "x-hub-signature-256",
  signatureEncoding: "hex",
  signaturePrefix: "sha256=",
} as const;

export const EMPTY_TASK_DRAFT: ITaskDraft = {
  title: "",
  prompt: "",
  enabled: true,
  scheduleMode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  runAt: "",
  savedRunAt: "",
  weekdays: [1, 2, 3, 4, 5],
  projectId: "",
  threadId: "",
  threadMode: "new_thread",
  sendMode: "queue",
  workspaceMode: "worktree",
  baseRef: "",
  startFromOrigin: true,
  existingWorktreePath: "",
  modelSelection: null,
  runtimeMode: "full-access",
  interactionMode: "default",
  gateScript: "",
  signatureEnabled: false,
  ...SIGNATURE_DEFAULTS,
  signatureSecret: "",
  maxDeliveryAgeMinutes: "",
  replayKey: "",
  coalesceKey: "",
  coalesceWindowSeconds: "",
  filters: [],
  savedFilters: [],
};

export const templateDraft = (
  { schedule }: ScheduledTaskTemplate,
  title: string,
  prompt: string,
): Partial<ITaskDraft> => ({
  title,
  prompt,
  ...(schedule.type === "interval"
    ? { scheduleMode: "interval", intervalMinutes: String(schedule.everyMs / 60_000) }
    : {
        scheduleMode: "fixed",
        timeOfDay: schedule.timeOfDay,
        weekdays: schedule.weekdays ?? [],
      }),
});

/** A date as a `datetime-local` input's value, in the browser's time zone. */
export function toDateTimeLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const workspaceDraft = (strategy: ScheduledTask["workspaceStrategy"]) => ({
  workspaceMode: strategy.type,
  baseRef: strategy.type === "worktree" ? strategy.baseRef : "",
  startFromOrigin: strategy.type === "worktree" ? (strategy.startFromOrigin ?? false) : true,
  existingWorktreePath: strategy.type === "existing_worktree" ? strategy.worktreePath : "",
});

export function taskDraft(task: ScheduledTask): ITaskDraft {
  const { schedule } = task;
  const webhook = schedule.type === "webhook" ? schedule : null;
  const filters = webhookFilterDrafts(webhook?.filters);
  return {
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    scheduleMode: schedule.type === "fixed_time" ? "fixed" : schedule.type,
    intervalMinutes:
      schedule.type === "interval" ? String(Math.max(1, schedule.everyMs / 60_000)) : "15",
    // A time input shows nothing for an unpadded hour such as 9:05, which agents may save.
    timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay.padStart(5, "0") : "09:00",
    runAt: schedule.type === "once" ? toDateTimeLocal(new Date(schedule.runAt)) : "",
    savedRunAt: schedule.type === "once" ? schedule.runAt : "",
    weekdays:
      schedule.type === "fixed_time" && schedule.weekdays !== undefined && schedule.weekdays.length
        ? [...new Set(schedule.weekdays)]
        : [0, 1, 2, 3, 4, 5, 6],
    projectId: task.projectId,
    threadId: task.threadId ?? "",
    threadMode: scheduledTaskThreadMode(task),
    sendMode: task.sendMode,
    ...workspaceDraft(task.workspaceStrategy),
    modelSelection: task.modelSelection,
    runtimeMode: task.runtimeMode,
    interactionMode: task.interactionMode,
    gateScript: task.gateScript ?? "",
    ...(webhook?.signature == null
      ? { signatureEnabled: false, ...SIGNATURE_DEFAULTS }
      : {
          signatureEnabled: true,
          signatureHeader: webhook.signature.header,
          signatureEncoding: webhook.signature.encoding,
          signaturePrefix: webhook.signature.prefix,
        }),
    signatureSecret: "",
    ...webhookDedupeDraft(webhook?.dedupe),
    maxDeliveryAgeMinutes: String(webhook?.maxDeliveryAgeMinutes ?? ""),
    filters,
    savedFilters: filters,
  };
}

/** Leaves the thread but keeps the mode: a new thread stays out of the shared checkout. */
export function unbindThread(draft: ITaskDraft): ITaskDraft {
  if (draft.threadId === "") return draft;
  return {
    ...draft,
    threadId: "",
    ...(draft.workspaceMode === "root"
      ? { workspaceMode: "worktree" as const, startFromOrigin: true }
      : {}),
  };
}

/** Back in the task's own project, its saved thread and workspace return. */
export function changeProject(
  draft: ITaskDraft,
  projectId: string,
  saved: Pick<ScheduledTask, "projectId" | "threadId" | "workspaceStrategy"> | null,
): ITaskDraft {
  if (projectId === draft.projectId) return draft;
  if (saved !== null && projectId === saved.projectId) {
    const restored = {
      ...draft,
      ...workspaceDraft(saved.workspaceStrategy),
      projectId,
      threadId: saved.threadId ?? "",
    };
    return draft.threadMode === "new_thread" ? unbindThread(restored) : restored;
  }
  return { ...unbindThread(draft), projectId, baseRef: "", existingWorktreePath: "" };
}

export interface IDraftProblem {
  Title: string;
  Description: string;
}

const problem = (title: string, description: string): IDraftProblem[] => [
  { Title: title, Description: description },
];

function scheduleProblems(draft: ITaskDraft): IDraftProblem[] {
  if (draft.scheduleMode === "once") {
    const runAt = new Date(draft.runAt);
    if (Number.isNaN(runAt.getTime())) return problem("Invalid run time", "Pick a date and time.");
    // A time skipped by a daylight saving change parses to a different clock time.
    return toDateTimeLocal(runAt) === draft.runAt
      ? []
      : problem("Invalid run time", "That time does not exist in your time zone.");
  }
  if (draft.scheduleMode === "fixed")
    return draft.timeOfDay === "" ? problem("Invalid run time", "Pick a time.") : [];
  if (draft.scheduleMode === "interval") {
    const everyMs = intervalMs(draft);
    return Number.isSafeInteger(everyMs) && everyMs >= MIN_SCHEDULED_TASK_INTERVAL_MS
      ? []
      : problem("Invalid interval", "Enter an interval of at least one minute.");
  }
  if (parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes) === undefined)
    return problem(
      "Invalid age limit",
      `Enter whole minutes from 1 to ${MAX_WEBHOOK_DELIVERY_AGE_MINUTES}, or leave it blank.`,
    );
  const invalidKey = (key: string) => key.trim() !== "" && !isWebhookDedupeTemplate(key.trim());
  const window = draft.coalesceWindowSeconds.trim();
  const seconds = Number(window);
  return [
    invalidKey(draft.replayKey) &&
      "Duplicate request key must contain a valid request placeholder.",
    invalidKey(draft.coalesceKey) && "Coalesce key must contain a valid request placeholder.",
    window !== "" &&
      (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600) &&
      "Coalesce window must be whole seconds from 10 to 3600.",
  ].flatMap((text) => (text === false ? [] : problem("Invalid webhook settings", text)));
}

const intervalMs = (draft: ITaskDraft) => Math.round(Number(draft.intervalMinutes) * 60_000);

function onceRunAt(draft: ITaskDraft): string {
  const saved = draft.savedRunAt === "" ? null : new Date(draft.savedRunAt);
  if (saved === null) return new Date(draft.runAt).toISOString();
  if (toDateTimeLocal(saved) === draft.runAt) return draft.savedRunAt;
  // A `datetime-local` value has no offset. In an hour that repeats when clocks go back, keep the
  // saved time's offset; otherwise Date reads it as local time.
  const withSavedOffset = new Date(
    Date.parse(`${draft.runAt}Z`) + saved.getTimezoneOffset() * 60_000,
  );
  return toDateTimeLocal(withSavedOffset) === draft.runAt
    ? withSavedOffset.toISOString()
    : new Date(draft.runAt).toISOString();
}

function webhookSchedule(draft: ITaskDraft, sendAll: boolean): ScheduledTaskUpsertSchedule {
  const replayKey = draft.replayKey.trim();
  const coalesceKey = draft.coalesceKey.trim();
  const window = draft.coalesceWindowSeconds.trim();
  const secret = draft.signatureSecret.trim();
  const sendsFilters = sendAll || webhookFilterDraftsChanged(draft.savedFilters, draft.filters);
  const parsed = sendsFilters ? parseWebhookFilterDrafts(draft.filters) : null;
  return {
    type: "webhook",
    signature: draft.signatureEnabled
      ? {
          header: draft.signatureHeader.trim(),
          encoding: draft.signatureEncoding,
          prefix: draft.signaturePrefix,
          ...(secret === "" ? {} : { secret }),
        }
      : null,
    maxDeliveryAgeMinutes: parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes) ?? null,
    ...(sendAll || webhookDedupeDraftChanged(draft)
      ? {
          dedupe: {
            ...(replayKey === "" ? {} : { replayKey }),
            ...(coalesceKey === "" ? {} : { coalesceKey }),
            ...(window === "" ? {} : { coalesceWindowSeconds: Number(window) }),
          },
        }
      : {}),
    // Left out when unedited, so the server keeps filters another device changed meanwhile.
    ...(parsed !== null && "filters" in parsed ? { filters: parsed.filters } : {}),
  };
}

function upsertSchedule(draft: ITaskDraft, sendAll: boolean): ScheduledTaskUpsertSchedule {
  switch (draft.scheduleMode) {
    case "once":
      return { type: "once", runAt: onceRunAt(draft) };
    case "webhook":
      return webhookSchedule(draft, sendAll);
    case "interval":
      return { type: "interval", everyMs: intervalMs(draft) };
    case "fixed": {
      const everyDay = draft.weekdays.length === 0 || draft.weekdays.length === 7;
      return {
        type: "fixed_time",
        timeOfDay: draft.timeOfDay,
        ...(everyDay ? {} : { weekdays: draft.weekdays.toSorted((left, right) => left - right) }),
      };
    }
  }
}

export interface ITaskSaveContext {
  /** The task as the form opened with it, or null for a new one. */
  Task: ScheduledTask | null;
  /** The task as the server holds it now. */
  LiveTask: ScheduledTask | null;
  /** Null unless the project is one the form offers. */
  ProjectId: string | null;
  Selection: ModelSelection | null;
  BaseRef: string;
  OffersOnce: boolean;
  OffersThreadModes: boolean;
  OffersGateScripts: boolean;
  ManagedPolicy: ManagedPolicySummary | undefined;
}

/** What saving the form sends, or why it can't be sent. */
export function taskInput(
  draft: ITaskDraft,
  context: ITaskSaveContext,
):
  | { Input: ScheduledTaskUpsertInput; Problems: null }
  | { Input: null; Problems: IDraftProblem[] } {
  const refused = (problems: IDraftProblem[]) => ({ Input: null, Problems: problems });
  const { Task: task, LiveTask: liveTask, Selection: selection } = context;
  if (
    draft.title.trim() === "" ||
    draft.prompt.trim() === "" ||
    context.ProjectId === null ||
    selection === null
  )
    return refused(
      problem("Scheduled task is incomplete", "Add a title, prompt, project, and model."),
    );
  const sendAll = cannotInheritWebhookSettings(task?.schedule.type, liveTask?.schedule.type);
  if (
    draft.scheduleMode === "webhook" &&
    (sendAll || webhookFilterDraftsChanged(draft.savedFilters, draft.filters))
  ) {
    const parsed = parseWebhookFilterDrafts(draft.filters);
    if ("error" in parsed) return refused(problem("Invalid filter", parsed.error));
  }
  const problems = scheduleProblems(draft);
  if (problems.length > 0) return refused(problems);
  const hasSecret = liveTask?.schedule.type === "webhook" && liveTask.webhook?.hasSecret === true;
  if (
    draft.scheduleMode === "webhook" &&
    draft.signatureEnabled &&
    (draft.signatureHeader.trim() === "" || (draft.signatureSecret.trim() === "" && !hasSecret))
  )
    return refused(problem("Signing secret is required", "Enter the signature header and secret."));
  if (draft.scheduleMode === "once" && !context.OffersOnce)
    return refused(
      problem(
        "Once is not available here",
        "This environment runs an older T3 Code. Update it to schedule a one-time task, or pick another schedule.",
      ),
    );
  if (draft.workspaceMode === "existing_worktree" && draft.existingWorktreePath.trim() === "")
    return refused(
      problem("Checkout path is required", "Enter the path of the checkout to run in."),
    );
  const unbound = draft.threadId === "" && task?.threadId != null;
  return {
    Problems: null,
    Input: {
      ...(task === null ? {} : { id: ScheduledTaskId.make(task.id), requireExisting: true }),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: draft.enabled,
      schedule: upsertSchedule(draft, sendAll),
      projectId: ProjectId.make(context.ProjectId),
      threadId: draft.threadId === "" ? null : ThreadId.make(draft.threadId),
      ...(unbound ? { unbindThread: true } : {}),
      ...(context.OffersThreadModes ? { threadMode: draft.threadMode } : {}),
      // Only an edited mode is sent, so a stale form keeps a mode changed elsewhere.
      ...(draft.sendMode === (task?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy:
        draft.workspaceMode === "root"
          ? { type: "root" }
          : draft.workspaceMode === "existing_worktree"
            ? { type: "existing_worktree", worktreePath: draft.existingWorktreePath.trim() }
            : {
                type: "worktree",
                baseRef: context.BaseRef,
                startFromOrigin: draft.startFromOrigin,
              },
      modelSelection: selection,
      // Tasks have no mode picker; a mode above the administrator's ceiling would fail every run.
      runtimeMode:
        clampManagedRuntimeMode(context.ManagedPolicy, draft.runtimeMode) ?? draft.runtimeMode,
      interactionMode: draft.interactionMode,
      ...(context.OffersGateScripts ? { gateScript: draft.gateScript.trim() || null } : {}),
      creationSource: "web",
    },
  };
}
