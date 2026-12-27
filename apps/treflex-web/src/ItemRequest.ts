import { handoffRequestTarget } from "@t3tools/client-runtime/handoff-request";
import { linkRequestAnswerInput } from "@t3tools/client-runtime/link-request";
import {
  secretRequestAnswerInput,
  type SecretRequestItem,
  type SecretRequestReply,
} from "@t3tools/client-runtime/secret-request";
import {
  type EnvironmentId,
  ThreadId,
  type ThreadHandoffOption,
  TurnItemId,
} from "@t3tools/contracts";
import {
  type ActionGenerator,
  attempt,
  type Entity,
  type OpenGenerator,
  type SelectorGenerator,
  type WithId,
  open,
  transientKind,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  answerFeedbackEffect,
  answerHandoffEffect,
  answerLinkEffect,
  answerSecretEffect,
  handoffOptionsEffect,
  type IHandoffAnswer,
  type IHandoffOptions,
} from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireTurnItem } from "./Infrastructure/wire";

/** A card an agent asked for: a turn item the server answers by its id, with no runtime request row. */
export type IItemRequest = WithId<{ id: string }>;

export const ANSWERED_ITEM_TYPES: ReadonlySet<string> = new Set([
  "secret_request",
  "link_request",
  "feedback_request",
  "handoff_request",
]);

export type ISecretReply = Extract<SecretRequestReply, { type: "save" | "decline" }>;
export type ISecretAsk = Pick<SecretRequestItem, "label" | "placeholder" | "fields">;
export type ILinkReply = Parameters<typeof linkRequestAnswerInput>[1];

const outcome = transientKind("ItemRequest/Answer", { Error: null as string | null });

const itemOf = (draft: IItemRequest, threadId: string) => ({
  id: TurnItemId.make(draft.id),
  threadId: ThreadId.make(threadId),
});

/** `send` throws the server's refusal, or answers with it when its effect is redacted. */
function* answer(
  draft: IItemRequest,
  send: () => ActionGenerator<string | null | void>,
): OpenGenerator<boolean> {
  (yield* outcome(draft)).Error = null;
  const [failure, answered] = yield* attempt(open(send()), ServerError);
  const refusal = failure ? failure.message : (answered ?? null);
  if (refusal === null) return true;
  (yield* outcome(draft)).Error = refusal;
  return false;
}

/** True once the server took the answer; the stream then ends the card. */
export const answerSecret = action(
  function* answerSecret(
    draft: IItemRequest,
    environmentId: string,
    threadId: string,
    ask: ISecretAsk,
    reply: ISecretReply,
  ): OpenGenerator<boolean> {
    const input = secretRequestAnswerInput({ ...ask, ...itemOf(draft, threadId) }, reply);
    if (input === null) return false;
    return yield* answer(draft, () =>
      answerSecretEffect({ EnvironmentId: environmentId, Input: input }),
    );
  },
  { whileRunning: "ignore", redactArgs: true },
);

export const answerLink = action(
  function* answerLink(
    draft: IItemRequest,
    environmentId: string,
    threadId: string,
    reply: ILinkReply,
  ): OpenGenerator<boolean> {
    const input = linkRequestAnswerInput(itemOf(draft, threadId), reply);
    if (input === null) return false;
    return yield* answer(draft, () =>
      answerLinkEffect({ EnvironmentId: environmentId, Input: input }),
    );
  },
  { whileRunning: "ignore", redactArgs: true },
);

export const answerFeedback = action(
  function* answerFeedback(
    draft: IItemRequest,
    environmentId: string,
    threadId: string,
    reply: "send" | "decline",
    includeConversation: boolean,
  ): OpenGenerator<boolean> {
    return yield* answer(draft, () =>
      answerFeedbackEffect({
        EnvironmentId: environmentId,
        Input: {
          threadId: ThreadId.make(threadId),
          turnItemId: TurnItemId.make(draft.id),
          answer: reply,
          includeConversation,
        },
      }),
    );
  },
  { whileRunning: "ignore" },
);

export const answerHandoff = action(
  function* answerHandoff(
    draft: IItemRequest,
    environmentId: string,
    threadId: string,
    reply: IHandoffAnswer,
  ): OpenGenerator<boolean> {
    return yield* answer(draft, () =>
      answerHandoffEffect({
        EnvironmentId: environmentId,
        ThreadId: threadId,
        ItemId: draft.id,
        Answer: reply,
      }),
    );
  },
  { whileRunning: "ignore" },
);

/** The machines a move card offers: a rendered card's own read, refreshed when it opens. */
export interface IHandoffTargets extends Entity<IHandoffTargets>, IHandoffOptions {
  Loaded: boolean;
  Error: string | null;
}

export const NO_HANDOFF_TARGETS = { Options: [], Scratch: false, Loaded: false, Error: null };

export const loadHandoffTargets = action(function* loadHandoffTargets(
  draft: IHandoffTargets,
  environmentId: string,
  threadId: string,
): ActionGenerator {
  draft.Error = null;
  const [failure, read] = yield* attempt(
    handoffOptionsEffect({ EnvironmentId: environmentId, ThreadId: threadId }),
    ServerError,
  );
  if (failure) draft.Error = failure.message;
  else {
    draft.Options = read.Options;
    draft.Scratch = read.Scratch;
  }
  draft.Loaded = true;
});

type IHandoffItem = Extract<IWireTurnItem, { type: "handoff_request" }>;

// Follows PendingHandoffRequest in apps/web/src/components/chat/HandoffRequestCard.tsx and
// useHandoffProject.tsx, without the machines to link and the projects synced from elsewhere.
/** The machine and project the card would move to, from the user's picks over the agent's. */
export function handoffChoice(
  options: ReadonlyArray<ThreadHandoffOption>,
  item: Pick<IHandoffItem, "environmentId" | "projectId">,
  picked: string | null,
  pickedProject: { EnvironmentId: string; ProjectId: string } | null,
) {
  const target = handoffRequestTarget(
    options,
    (picked ?? item.environmentId ?? null) as EnvironmentId | null,
  );
  const suggested = target?.environmentId === item.environmentId ? item.projectId : undefined;
  const needsProject = suggested === undefined && target?.projectSelectionRequired === true;
  const choices = needsProject ? (target?.projectChoices ?? []) : [];
  const project = choices.find(
    (choice) =>
      pickedProject?.EnvironmentId === target?.environmentId &&
      pickedProject?.ProjectId === choice.id,
  );
  return {
    Target: target ?? null,
    NeedsProject: needsProject,
    Choices: choices,
    Project: project ?? null,
    ProjectId: project?.id ?? suggested ?? null,
    CanMove: target !== undefined && (!needsProject || project !== undefined),
  };
}

export function* itemAnswerError(draft: IItemRequest): SelectorGenerator<string | null> {
  return (yield* outcome(draft)).Error;
}

export default createProvider<IItemRequest>("ItemRequest");
