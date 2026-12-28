import { presentRunStop } from "@t3tools/client-runtime/state/thread-execution";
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
import { forceStopEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { utc } from "./lineage";
import { type IOpenThread, isInterrupt, newestRun } from "./OpenThread";
import { asksUser, childInputs, type IChildInput } from "./Shell";
import type { IThreadSession } from "./ThreadSession";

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

// presentRunStop searches every turn item. This reads only the newest run's, so an item landing in a
// long thread doesn't cost a pass over all of it.
function interruptItems(thread: IOpenThread, since: number): IWireTurnItem[] {
  const items: IWireTurnItem[] = [];
  for (let index = thread.Timeline.length - 1; index >= 0; index -= 1) {
    const item = thread.TurnItems[thread.Timeline[index]!];
    if (item === undefined || item.runId === null) continue;
    const run = thread.Runs[item.runId];
    if (run !== undefined && run.ordinal < since) break;
    if (isInterrupt(item)) items.push(item);
  }
  for (const id of thread.RowlessRequestItemIds) {
    const item = thread.TurnItems[id];
    if (item !== undefined && isInterrupt(item) && thread.Rows[id] === undefined) items.push(item);
  }
  return items.toReversed();
}

function runStop(thread: IOpenThread): (IRunStop & { Background: boolean }) | null {
  const newest = newestRun(thread);
  if (newest === null) return null;
  const items = interruptItems(thread, newest.ordinal);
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
    Children:
      replica === undefined || (row !== undefined && asksUser(row))
        ? []
        : childInputs(replica.Shell.Threads, draft.ThreadId),
    Background: background,
  };
}

// Follows forceStopThread in apps/web/src/components/chat/useForceStopThread.ts.
/** Kills the agent of a run that ignored Stop; the server refuses once a newer run has started. */
export const forceStop = action(
  function* forceStop(draft: IThreadSession, runId: string): OpenGenerator {
    const [failure, result] = yield* attempt(
      open(
        forceStopEffect({
          EnvironmentId: draft.EnvironmentId,
          ThreadId: draft.ThreadId,
          RunId: runId,
        }),
      ),
      ServerError,
    );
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
  },
  { whileRunning: "ignore" },
);
