import {
  canResumeThread,
  deriveResumableRunId,
} from "@t3tools/client-runtime/state/thread-execution";
import { missingWorkspacePath, WORKSPACE_MISSING_ERROR_CODE } from "@t3tools/contracts";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";

import type { IOpenThread } from "./OpenThread";
import { threadRuntimeError } from "./threadError";

export interface IResumePlan {
  /** The stopped or limited run to continue, or null to release the held queue alone. */
  RunId: string | null;
  QueueHeld: boolean;
}

const instant = (at: string | null | undefined) => (at == null ? null : DateTime.makeUnsafe(at));

// Follows resumableRunId and canResume in apps/web/src/components/ChatView.tsx. The shared rules
// read decoded dates, so the few they compare are decoded here.
/** What Resume would do for the thread, or null when it has nothing to resume. */
export function resumePlan(open: IOpenThread): IResumePlan | null {
  const runs = Object.values(open.Runs).map((run) => ({
    ...run,
    completedAt: instant(run.completedAt),
  })) as never;
  const failed = latestExecutedRun(runs)?.status === "failed";
  const error = failed ? threadRuntimeError(open) : null;
  if (
    error?.Code === WORKSPACE_MISSING_ERROR_CODE ||
    missingWorkspacePath(error?.Error) !== undefined
  )
    return null;
  const RunId = deriveResumableRunId(
    {
      runs,
      // Only a failed run's errors matter, and reading every item costs frames on a long thread.
      turnItems: failed
        ? Object.values(open.TurnItems)
            .filter((item) => item.type === "error")
            .map((item) => ({ ...item, updatedAt: instant(item.updatedAt) }))
        : [],
      attempts: Object.values(open.Attempts),
      providerTurns: Object.values(open.ProviderTurns),
      providerThreads: Object.values(open.ProviderThreads),
      providerSessions: Object.values(open.ProviderSessions),
    } as never,
    { lastErrorClass: error?.Class ?? null } as never,
  );
  const QueueHeld = Object.values(open.Runs).some(
    (run) => run.status === "queued" && run.queueHeld === true,
  );
  const requests = Object.values(open.RuntimeRequests);
  return canResumeThread({ runtimeRequests: requests } as never, RunId, QueueHeld)
    ? { RunId, QueueHeld }
    : null;
}
