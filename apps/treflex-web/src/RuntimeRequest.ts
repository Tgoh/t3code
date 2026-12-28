import {
  type ActionGenerator,
  attempt,
  getData,
  type OpenGenerator,
  type SelectorGenerator,
  type WithId,
  open,
  select,
  transientKind,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import { ServerError } from "./Infrastructure/serverError";
import {
  type IApprovalDecision,
  type IRespondRequest,
  type IWireModelSelection,
  respondRequestEffect,
  withCommandId,
} from "./Infrastructure/commandEffects";
import type { IWireProjection } from "./Infrastructure/wire";
import { showsCopy } from "./OpenThread";

export type IRuntimeRequest = WithId<IWireProjection["runtimeRequests"][number]>;

const outcome = transientKind("Request/Answer", { Error: null as string | null });

// Follows usePendingThreadRequests in apps/web: a message-mode question outlives its provider
// turn, but an approval needs the live provider session.
export function canAnswer(request: IRuntimeRequest): boolean {
  const capability = request.responseCapability.type;
  return request.kind === "user_input" ? capability !== "not_resumable" : capability === "live";
}

function* unconfirmed(draft: IRuntimeRequest, threadId: string): ActionGenerator<boolean> {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[threadId];
  return thread !== undefined && (yield* select(showsCopy, thread));
}

function* respond(
  draft: IRuntimeRequest,
  environmentId: string,
  threadId: string,
  response: Pick<
    IRespondRequest,
    "Decision" | "Answers" | "Attachments" | "Dismiss" | "ModelSelection" | "Feedback"
  >,
  heldCommandId: string | null = null,
): OpenGenerator {
  (yield* outcome(draft)).Error = null;
  const requestId = draft.id;
  const [failure] = yield* attempt(
    open(
      withCommandId((commandId) =>
        respondRequestEffect({
          EnvironmentId: environmentId,
          ThreadId: threadId,
          CommandId: heldCommandId ?? commandId,
          RequestId: requestId,
          ...response,
        }),
      ),
    ),
    ServerError,
  );
  if (failure) (yield* outcome(draft)).Error = failure.message;
}

export const answerRequest = action(
  function* answerRequest(
    draft: IRuntimeRequest,
    environmentId: string,
    threadId: string,
    decision: IApprovalDecision | null,
    answers: Record<string, string | ReadonlyArray<string>> | null,
    modelSelection: IWireModelSelection | null = null,
    attachments: IRespondRequest["Attachments"] | null = null,
  ): OpenGenerator {
    if (!canAnswer(draft) || (yield* unconfirmed(draft, threadId))) return;
    yield* respond(draft, environmentId, threadId, {
      Decision: decision,
      Answers: answers,
      ...(attachments === null ? {} : { Attachments: attachments }),
      ...(modelSelection === null ? {} : { ModelSelection: modelSelection }),
    });
  },
  { whileRunning: "ignore" },
);

/** Closes a message-mode question without answering it. */
export const dismissRequest = action(
  function* dismissRequest(
    draft: IRuntimeRequest,
    environmentId: string,
    threadId: string,
  ): OpenGenerator {
    if (yield* unconfirmed(draft, threadId)) return;
    yield* respond(draft, environmentId, threadId, {
      Decision: null,
      Answers: null,
      Dismiss: true,
    });
  },
  { whileRunning: "ignore" },
);

// Follows declinePendingApprovals and sendApprovalFeedback in
// packages/client-runtime/src/state/threadRequests.ts.
/**
 * Declines an approval for a message that redirects the agent, and answers why it failed.
 * `feedback` is the message itself, under its own command id, as the decline's reason.
 */
export const declineRequest = action(
  function* declineRequest(
    draft: IRuntimeRequest,
    environmentId: string,
    threadId: string,
    feedback: { Text: string; CommandId: string } | null,
  ): OpenGenerator<string | null> {
    if (!canAnswer(draft)) return null;
    yield* respond(
      draft,
      environmentId,
      threadId,
      {
        Decision: "decline",
        Answers: null,
        ...(feedback === null ? {} : { Feedback: feedback.Text }),
      },
      feedback?.CommandId,
    );
    return (yield* outcome(draft)).Error;
  },
  { whileRunning: "ignore" },
);

export const Responding = [answerRequest, dismissRequest, declineRequest];

export function* answerError(draft: IRuntimeRequest): SelectorGenerator<string | null> {
  return (yield* outcome(draft)).Error;
}

export default createProvider<IRuntimeRequest>("RuntimeRequest");
