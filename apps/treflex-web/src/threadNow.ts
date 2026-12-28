import {
  presentProviderGoal,
  presentRunStop,
  providerGoalControls,
} from "@t3tools/client-runtime/state/thread-execution";
import type { OrchestrationV2ProviderGoal, ProviderDriverKind } from "@t3tools/contracts";
import {
  action,
  attempt,
  getData,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { backgroundWork, type IBackgroundWork } from "./backgroundWork";
import { forceStopEffect, type IForceStop } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { utc } from "./lineage";
import { type IOpenThread, pendingApprovalIds, threadSynchronized } from "./OpenThread";
import { asksUser, childInputs, type IChildInput } from "./Shell";
import { type IThreadSession, threadShowsCopy, threadWorking } from "./ThreadSession";

export interface IRunStop {
  RunId: string;
  RequestedAt: string;
  /** The agent didn't confirm the Stop in time, so Force stop is offered. */
  Unresponsive: boolean;
}

export interface IThreadNow {
  Stop: IRunStop | null;
  /** Subagents and side chats waiting on the user, none while the thread itself is. */
  Children: IChildInput[];
  Background: IBackgroundWork;
}

export interface IGoal {
  Title: string;
  Usage: string | null;
  Objective: string;
  CanResume: boolean;
  CanClear: boolean;
}

// Follows goalNowItem in apps/web/src/components/chat/ThreadActivityBanners.tsx.
export function* threadGoal(draft: IThreadSession): SelectorGenerator<IGoal | null> {
  const replica = yield* getData(draft, "Replica");
  const row = replica?.Shell.Threads[draft.ThreadId];
  if (replica === undefined || row?.goal == null) return null;
  const goal = row.goal as OrchestrationV2ProviderGoal;
  const working = yield* threadWorking(draft);
  const { instanceId } = row.modelSelection;
  const driver = replica.Providers.find((held) => held.InstanceId === instanceId)?.Driver;
  const shown = presentProviderGoal(goal, working, undefined, undefined);
  const controls = providerGoalControls({
    goal,
    driver: driver as ProviderDriverKind | undefined,
    busy: working,
  });
  return {
    Title: shown.title,
    Usage: shown.usage,
    Objective: shown.objective,
    CanResume: controls.canResume,
    CanClear: controls.canClear,
  };
}

function runStop(thread: IOpenThread): (IRunStop & { Background: boolean }) | null {
  const items = thread.StopItemIds.flatMap((id) => thread.TurnItems[id] ?? []);
  if (items.length === 0) return null;
  const stop = presentRunStop({
    runs: Object.values(thread.Runs),
    turnItems: items.map((item) => ({
      ...item,
      startedAt: utc(item.startedAt),
      updatedAt: utc(item.updatedAt),
    })),
  } as never);
  return stop === null
    ? null
    : {
        RunId: stop.runId,
        RequestedAt: stop.requestedAt,
        Unresponsive: stop.state === "unresponsive",
        Background: stop.background,
      };
}

function* inputsBelow(draft: IThreadSession): SelectorGenerator<IChildInput[]> {
  const replica = yield* getData(draft, "Replica");
  return replica === undefined ? [] : childInputs(replica.Shell.Threads, draft.ThreadId);
}

export interface IChildApproval {
  ThreadId: string;
  Title: string;
  RequestId: string;
}

// Follows createChildThreadApprovalsAtom in packages/client-runtime/src/state/threadRequests.ts.
/** The approvals that subagents and side chats below the thread wait for. */
export function* childApprovals(draft: IThreadSession): SelectorGenerator<IChildApproval[]> {
  const replica = yield* getData(draft, "Replica");
  const approvals: IChildApproval[] = [];
  for (const { ThreadId, Title, Request } of yield* select(inputsBelow, draft)) {
    const thread = replica?.OpenThreads[ThreadId];
    if (Request !== "approval" || thread === undefined) continue;
    // A stream that closed after the last answer can still hold that request as pending.
    if (!(yield* select(threadSynchronized, thread))) continue;
    for (const RequestId of yield* select(pendingApprovalIds, thread))
      approvals.push({ ThreadId, Title, RequestId });
  }
  return approvals;
}

// Follows attentionNow and workNow in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** What the lines at the end of the timeline show. */
export function* threadNow(draft: IThreadSession): SelectorGenerator<IThreadNow> {
  const background = yield* select(backgroundWork, draft);
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  const row = replica?.Shell.Threads[draft.ThreadId];
  const stop = thread === undefined ? null : runStop(thread);
  const ended = background.User === null && background.Work === null;
  return {
    Stop:
      stop === null || (stop.Background && ended)
        ? null
        : { RunId: stop.RunId, RequestedAt: stop.RequestedAt, Unresponsive: stop.Unresponsive },
    Children: row !== undefined && asksUser(row) ? [] : yield* select(inputsBelow, draft),
    Background: background,
  };
}

// Follows waitingLabel in apps/web/src/components/chat/ThreadActivityBanners.tsx.
/** What the scroll-to-end pill says about the subagents and side chats waiting on the user. */
export function* childrenWaiting(draft: IThreadSession): SelectorGenerator<string | null> {
  const { Children } = yield* select(threadNow, draft);
  if (Children.length === 0) return null;
  return Children.every((child) => child.SideChat) ? "Side chat waiting" : "Subagent waiting";
}

// Follows forceStopThread in apps/web/src/components/chat/useForceStopThread.ts.
export function* stopAgent(target: IForceStop): OpenGenerator {
  const [failure, result] = yield* attempt(open(forceStopEffect(target)), ServerError);
  if (failure) {
    yield* toastFailure("Could not force stop the agent", failure);
    return;
  }
  if (result.Outcome === "releasing")
    yield* toast({ Kind: "info", Title: "Turn stopped; the agent is still shutting down" });
  if (result.Outcome === "shared")
    yield* toast({
      Kind: "info",
      Title: "Turn stopped; the agent process kept running",
      Description:
        result.SharedWith === 0
          ? "It is shared with other working threads. Stop those to free it."
          : result.SharedWith === 1
            ? "It is shared with 1 working thread. Stop that thread to free it."
            : `It is shared with ${result.SharedWith} working threads. Stop those to free it.`,
    });
}

/** Kills the agent of a run that ignored Stop; the server refuses once a newer run has started. */
export const forceStop = action(
  function* forceStop(draft: IThreadSession, runId: string): OpenGenerator {
    if (yield* select(threadShowsCopy, draft)) return;
    yield* stopAgent({
      EnvironmentId: draft.EnvironmentId,
      ThreadId: draft.ThreadId,
      RunId: runId,
    });
  },
  { whileRunning: "ignore" },
);
