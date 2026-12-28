import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  compactBackgroundWorkLabels,
  deriveThreadPendingBackgroundTasks,
  presentPendingBackgroundWork,
} from "@t3tools/client-runtime/state/thread-execution";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import {
  type OrchestrationV2PendingBackgroundTask,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
  pullRequestWatchTaskId,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  entity,
  getData,
  inFlight,
  named,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
  startTimer,
  stopTimer,
} from "treflex";

import { stopThreadEffect, withCommandId } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import type { IWireThreadShell, IWireTurnItem } from "./Infrastructure/wire";
import { type ILineageAgent, utc } from "./lineage";
import type { IOpenThread } from "./OpenThread";
import { childRequest, type ISubagentRequest, runtimeStatus } from "./Shell";
import type { ISubagentItem } from "./subagents";
import {
  type ICommandOutputRow,
  type IThreadSession,
  openOutput,
  streamsCommandOutput,
  settleStopped,
  threadShowsCopy,
} from "./ThreadSession";

type ITask = OrchestrationV2PendingBackgroundTask;

/** `user` holds the work only the person can finish, `work` the rest. */
export type IBackgroundLineKind = "user" | "work";

export interface IBackgroundState {
  Open: Partial<Record<IBackgroundLineKind, true>>;
  /** What the last accepted Stop was for: it stays pending while any of these is listed. */
  Stopped?: string[];
}

export interface IBackgroundTask {
  Id: string;
  Kind: ITask["kind"];
  Title: string;
  Command: string | null;
  /** The command is all there is to say, so it stands in for the title. */
  CommandAsTitle: boolean;
  /** The running command whose output the server streams, and the thread that ran it. */
  Output: { ItemId: string; ThreadId: string } | null;
  Agent: ISubagentItem | null;
  ChildThreadId: string | null;
  Request: ISubagentRequest | null;
  Waiting: boolean;
  Timing: ILineageAgent | null;
}

export interface IBackgroundLine {
  Kind: IBackgroundLineKind;
  Icon: "user" | "command" | "agent";
  Title: string;
  /** A single command, shown in the code font after `Title`. */
  Command: string | null;
  Description: string | null;
  StartedAt: string | null;
  /** Details says nothing the line doesn't, unless the line is cut off. */
  Repeats: boolean;
  Open: boolean;
  Agents: IBackgroundTask[];
  Others: IBackgroundTask[];
  Watches: { Id: string; Label: string; Link: ThreadPullRequestLink | null }[];
}

export interface IBackgroundWork {
  User: IBackgroundLine | null;
  Work: IBackgroundLine | null;
  /** The thread's own turn is live, which a Stop would end instead of this work. */
  TurnLive: boolean;
}

const NONE: IBackgroundWork = { User: null, Work: null, TurnLive: false };

const LIVE_STATUSES = new Set<string>(["queued", "preparing", "starting", "running"]);

/** Apart from the timeline's own rows, which can show the same command's output. */
export const outputKey = (itemId: string): string => `background:${itemId}`;

const timesDecoded = (run: IOpenThread["Runs"][string]) => ({
  ...run,
  requestedAt: utc(run.requestedAt),
  startedAt: utc(run.startedAt),
  completedAt: utc(run.completedAt),
});

function pendingTasks(
  thread: IOpenThread | undefined,
  row: IWireThreadShell | undefined,
): ReadonlyArray<ITask> {
  const status = row === undefined ? null : runtimeStatus(row);
  const shell =
    row === undefined
      ? null
      : {
          pendingBackgroundTasks: row.pendingBackgroundTasks ?? [],
          runtime: status === null ? null : { status, activeRunId: row.activeRunId ?? null },
        };
  if (shell !== null && shell.runtime?.activeRunId == null && shell.runtime?.status !== "queued")
    return shell.pendingBackgroundTasks;
  if (thread?.Thread == null) return [];
  return deriveThreadPendingBackgroundTasks(
    {
      thread: thread.Thread,
      runs: Object.values(thread.Runs).map(timesDecoded),
      providerThreads: Object.values(thread.ProviderThreads),
      providerSessions: Object.values(thread.ProviderSessions),
      turnItems: Object.values(thread.TurnItems),
    } as never,
    shell as never,
  );
}

const KIND_LABEL: Record<ITask["kind"], string> = {
  subagent: "subagent",
  command: "command",
  monitor: "monitor",
  background_task: "background task",
};

function itemOf(task: ITask, items: ReadonlyArray<IWireTurnItem>): IWireTurnItem | undefined {
  const key = task.nativeItemId ?? task.taskId;
  return items.findLast((item) =>
    task.itemId === undefined
      ? item.id === key ||
        item.nativeItemRef?.nativeId === key ||
        (task.kind === "subagent" && item.type === "subagent" && item.subagentId === task.taskId)
      : item.id === task.itemId,
  );
}

const oneLine = (text: string | null | undefined) => text?.replace(/\s+/gu, " ").trim() || null;

// Follows buildBackgroundSections in apps/web/src/components/chat/BackgroundWorkDetails.tsx.
function detailOf(
  task: ITask,
  item: IWireTurnItem | undefined,
  threadId: string,
  threads: Readonly<Record<string, IWireThreadShell>>,
  streams: boolean,
): IBackgroundTask {
  const command = task.command ?? (item?.type === "command_execution" ? item.input : undefined);
  const description = task.description?.trim();
  const describedApart = !!description && description !== command?.trim();
  const agent = task.kind === "subagent" && item?.type === "subagent" ? item : null;
  const childThreadId =
    task.kind === "subagent" ? (task.childThreadId ?? agent?.childThreadId ?? null) : null;
  const child = threads[childThreadId ?? ""];
  const waiting = item?.status === "waiting" || backgroundWorkHoldsCompletion([task]);
  return {
    Id: task.taskId,
    Kind: task.kind,
    Title: describedApart ? description : command ? "Command" : KIND_LABEL[task.kind],
    Command: command ? commandDisplayText(command) : null,
    CommandAsTitle: !!command && !describedApart,
    Output:
      streams && item?.type === "command_execution" && item.status === "running"
        ? { ItemId: item.id, ThreadId: task.sourceThreadId ?? item.threadId ?? threadId }
        : null,
    Agent: agent,
    ChildThreadId: childThreadId,
    Request: child === undefined ? null : childRequest(child),
    Waiting: waiting,
    Timing: item?.startedAt
      ? {
          Status: waiting && item.status === "running" ? "waiting" : item.status,
          StartedAt: item.startedAt,
          CompletedAt: null,
        }
      : null,
  };
}

// Follows backgroundWorkNowItem in apps/web/src/components/chat/ThreadActivityBanners.tsx.
function lineOf(
  kind: IBackgroundLineKind,
  tasks: ReadonlyArray<ITask>,
  items: ReadonlyArray<IWireTurnItem>,
  draft: IThreadSession,
  shell: { Threads: Readonly<Record<string, IWireThreadShell>> },
  streams: boolean,
): IBackgroundLine | null {
  const shown = presentPendingBackgroundWork(tasks);
  if (shown === null) return null;
  const itemByTask = new Map(tasks.map((task) => [task.taskId, itemOf(task, items)]));
  const details = tasks
    .filter((task) => !isPullRequestWatchTask(task))
    .map((task) =>
      detailOf(task, itemByTask.get(task.taskId), draft.ThreadId, shell.Threads, streams),
    );
  const only = shown.items.length === 1 ? shown.items[0]! : null;
  const onlyItem = only === null ? undefined : itemByTask.get(only.taskId);
  const onlyDetail = only === null ? undefined : details[0];
  const isCommand =
    only !== null &&
    onlyItem?.type === "command_execution" &&
    commandDisplayText(onlyItem.input) === only.label;
  const active = shown.items
    .flatMap(({ taskId, label }) => {
      const item = itemByTask.get(taskId);
      const progress = item?.type === "subagent" ? oneLine(item.progress) : null;
      return progress === null ? [] : [{ label, progress, at: Date.parse(item!.updatedAt) }];
    })
    .toSorted((left, right) => right.at - left.at)[0];
  const labels = compactBackgroundWorkLabels(shown.items)
    .map((held) => held.label)
    .join(", ");
  const forUser = kind === "user";
  const lineLabel = forUser ? undefined : only?.label;
  const links = new Map(
    (shell.Threads[draft.ThreadId]?.pullRequests ?? []).map((link) => [
      pullRequestWatchTaskId(link),
      link as unknown as ThreadPullRequestLink,
    ]),
  );
  const addsToLine =
    onlyDetail === undefined ||
    (!onlyDetail.CommandAsTitle &&
      onlyDetail.Title !== lineLabel &&
      onlyDetail.Title !== KIND_LABEL[onlyDetail.Kind]) ||
    (onlyDetail.Command !== null && onlyDetail.Command !== lineLabel) ||
    onlyDetail.ChildThreadId !== null ||
    onlyDetail.Agent !== null ||
    onlyDetail.Output !== null;
  return {
    Kind: kind,
    Icon: forUser
      ? "user"
      : shown.items.every((held) => held.kind !== "subagent")
        ? "command"
        : "agent",
    Title: forUser
      ? "Waiting on you"
      : isCommand
        ? `${shown.waiting ? "Waiting" : "Running"} · `
        : shown.title,
    Command: !forUser && isCommand ? only.label : null,
    Description: forUser
      ? labels
      : only !== null
        ? (active?.progress ?? null)
        : active === undefined
          ? labels
          : `${active.label}: ${active.progress}`,
    StartedAt: onlyItem?.startedAt ?? null,
    Repeats: !addsToLine,
    Open: draft.Background?.Open[kind] === true,
    // A subagent waiting on the user comes first.
    Agents: details
      .filter((held) => held.Kind === "subagent")
      .toSorted((left, right) => Number(right.Request !== null) - Number(left.Request !== null)),
    Others: details.filter((held) => held.Kind !== "subagent"),
    Watches: tasks.filter(isPullRequestWatchTask).map((task) => ({
      Id: task.taskId,
      Label: task.description ?? "Watching a pull request",
      Link: links.get(task.taskId) ?? null,
    })),
  };
}

/** What runs on in the background once the turn that started it ends. */
export function* backgroundWork(draft: IThreadSession): SelectorGenerator<IBackgroundWork> {
  const replica = yield* getData(draft, "Replica");
  if (replica === undefined) return NONE;
  const thread = replica.OpenThreads[draft.ThreadId];
  const row = replica.Shell.Threads[draft.ThreadId];
  const tasks = pendingTasks(thread, row);
  if (tasks.length === 0) return NONE;
  const items = Object.values(thread?.TurnItems ?? {});
  const streams = yield* streamsCommandOutput(draft);
  const line = (kind: IBackgroundLineKind) =>
    lineOf(
      kind,
      tasks.filter((task) => (task.needsUserAction === true) === (kind === "user")),
      items,
      draft,
      replica.Shell,
      streams,
    );
  return {
    User: line("user"),
    Work: line("work"),
    TurnLive:
      row !== undefined &&
      (row.activeRunId != null || LIVE_STATUSES.has(runtimeStatus(row) ?? "idle")),
  };
}

function* pendingIds(draft: IThreadSession): SelectorGenerator<string[]> {
  const replica = yield* getData(draft, "Replica");
  return pendingTasks(
    replica?.OpenThreads[draft.ThreadId],
    replica?.Shell.Threads[draft.ThreadId],
  ).map((task) => task.taskId);
}

// Follows isBackgroundWorkStopPending in packages/client-runtime/src/state/threadExecution.ts: the
// server's reply doesn't end the tasks.
export function* stoppingBackgroundWork(draft: IThreadSession): SelectorGenerator<boolean> {
  if (yield* inFlight(stopBackgroundWork, draft)) return true;
  const stopped = draft.Background?.Stopped;
  if (stopped === undefined) return false;
  return (yield* pendingIds(draft)).some((id) => stopped.includes(id));
}

function stateOf(draft: IThreadSession): IBackgroundState {
  draft.Background ??= { Open: {} };
  // Read back through the draft: the assigned literal itself is frozen.
  return draft.Background;
}

export const Timeout = action(function* runBackgroundStopTimeout(
  draft: IThreadSession,
): ActionGenerator {
  yield* stopTimer(Timeout, draft);
  delete draft.Background?.Stopped;
});

named("BackgroundStop", { Timeout });

// Follows handleStopBackgroundWork in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** Stops everything the thread runs in the background. */
export const stopBackgroundWork = action(
  function* stopBackgroundWork(draft: IThreadSession): OpenGenerator {
    if (yield* select(threadShowsCopy, draft)) return;
    const environmentId = draft.EnvironmentId;
    const threadId = draft.ThreadId;
    const ids = yield* select(pendingIds, draft);
    const [failure] = yield* attempt(
      open(
        withCommandId((commandId) =>
          stopThreadEffect({
            EnvironmentId: environmentId,
            ThreadId: threadId,
            CommandId: commandId,
          }),
        ),
      ),
      ServerError,
    );
    yield* settleStopped(draft);
    if (failure) {
      yield* toastFailure("Could not stop background work", failure);
      return;
    }
    stateOf(draft).Stopped = ids;
    yield* stopTimer(Timeout, draft);
    yield* startTimer(Timeout, draft, { everyMs: BACKGROUND_WORK_STOP_RETRY_AFTER_MS });
  },
  { whileRunning: "ignore" },
);

/** Streams the output of the commands the open details show, and of no others. */
export const followBackgroundWork = action(function* followBackgroundWork(
  draft: IThreadSession,
): ActionGenerator {
  if (draft.Background === undefined) return;
  const { User, Work } = yield* select(backgroundWork, draft);
  if (User === null) delete draft.Background.Open.user;
  if (Work === null) delete draft.Background.Open.work;
  const wanted = new Map(
    [User, Work].flatMap((line) =>
      line?.Open
        ? line.Others.flatMap(({ Output }) =>
            Output === null ? [] : [[outputKey(Output.ItemId), Output] as const],
          )
        : [],
    ),
  );
  for (const key of Object.keys(draft.CommandOutputs)) {
    if (!key.startsWith(outputKey("")) || wanted.has(key)) continue;
    yield* closeResource(draft.CommandOutputs[key]!, "Command/Output");
    delete draft.CommandOutputs[key];
  }
  for (const [key, output] of wanted) {
    if (draft.CommandOutputs[key] !== undefined) continue;
    draft.CommandOutputs[key] = yield* entity<ICommandOutputRow>({ ...output });
    yield* openOutput(draft, draft.CommandOutputs[key]!);
  }
});

export const toggleBackgroundDetails = action(function* toggleBackgroundDetails(
  draft: IThreadSession,
  kind: IBackgroundLineKind,
): ActionGenerator {
  const { Open } = stateOf(draft);
  if (Open[kind]) delete Open[kind];
  else Open[kind] = true;
  yield* followBackgroundWork(draft);
});
