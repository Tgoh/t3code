import {
  attempt,
  type OpenGenerator,
  type SelectorGenerator,
  type WithId,
  open,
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

export type IRuntimeRequest = WithId<IWireProjection["runtimeRequests"][number]>;

const outcome = transientKind("Request/Answer", { Error: null as string | null });

// Follows usePendingThreadRequests in apps/web: a message-mode question outlives its provider
// turn, but an approval needs the live provider session.
export function canAnswer(request: IRuntimeRequest): boolean {
  const capability = request.responseCapability.type;
  return request.kind === "user_input" ? capability !== "not_resumable" : capability === "live";
}

function* respond(
  draft: IRuntimeRequest,
  environmentId: string,
  threadId: string,
  response: Pick<IRespondRequest, "Decision" | "Answers" | "Dismiss" | "ModelSelection">,
): OpenGenerator {
  (yield* outcome(draft)).Error = null;
  const requestId = draft.id;
  const [failure] = yield* attempt(
    open(
      withCommandId((commandId) =>
        respondRequestEffect({
          EnvironmentId: environmentId,
          ThreadId: threadId,
          CommandId: commandId,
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
  ): OpenGenerator {
    if (!canAnswer(draft)) return;
    yield* respond(draft, environmentId, threadId, {
      Decision: decision,
      Answers: answers,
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
    yield* respond(draft, environmentId, threadId, {
      Decision: null,
      Answers: null,
      Dismiss: true,
    });
  },
  { whileRunning: "ignore" },
);

export const Responding = [answerRequest, dismissRequest];

export function* answerError(draft: IRuntimeRequest): SelectorGenerator<string | null> {
  return (yield* outcome(draft)).Error;
}

export default createProvider<IRuntimeRequest>("RuntimeRequest");
