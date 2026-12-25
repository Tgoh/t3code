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
  type IActionGenerator,
  type IEntity,
  type IOpenGenerator,
  type ISelectorGenerator,
  type IWithId,
  leading,
  open,
  redactArgs,
  transient,
} from "treflex";
import { createEntityFeature } from "treflex-solid";

import {
  answerFeedbackEffect,
  answerHandoffEffect,
  answerLinkEffect,
  answerSecretEffect,
  handoffOptionsEffect,
  type IHandoffAnswer,
  type IHandoffOptions,
} from "./Infrastructure/commandEffects";
import { serverError } from "./Infrastructure/serverError";
import type { IWireTurnItem } from "./Infrastructure/wire";

/** A card an agent asked for: a turn item the server answers by its id, with no runtime request row. */
export type IItemRequest = IWithId<{ id: string }>;

export const ANSWERED_ITEM_TYPES: ReadonlySet<string> = new Set([
  "secret_request",
  "link_request",
  "feedback_request",
  "handoff_request",
]);

export type ISecretReply = Extract<SecretRequestReply, { type: "save" | "decline" }>;
export type ISecretAsk = Pick<SecretRequestItem, "label" | "placeholder" | "fields">;
export type ILinkReply = Parameters<typeof linkRequestAnswerInput>[1];

const outcome = (draft: IItemRequest) =>
  transient(draft, "ItemRequest/Answer", { Error: null as string | null });

const itemOf = (draft: IItemRequest, threadId: string) => ({
  id: TurnItemId.make(draft.id),
  threadId: ThreadId.make(threadId),
});

function* answer(draft: IItemRequest, send: () => IActionGenerator): IOpenGenerator<boolean> {
  (yield* outcome(draft)).Error = null;
  try {
    yield* open(send());
    return true;
  } catch (error) {
    (yield* outcome(draft)).Error = serverError(error).message;
    return false;
  }
}

/** True once the server took the answer; the stream then ends the card. */
export function* answerSecret(
  draft: IItemRequest,
  environmentId: string,
  threadId: string,
  ask: ISecretAsk,
  reply: ISecretReply,
): IOpenGenerator<boolean> {
  const input = secretRequestAnswerInput({ ...ask, ...itemOf(draft, threadId) }, reply);
  if (input === null) return false;
  return yield* answer(draft, () =>
    answerSecretEffect({ EnvironmentId: environmentId, Input: input }),
  );
}
leading(answerSecret);
redactArgs(answerSecret);

export function* answerLink(
  draft: IItemRequest,
  environmentId: string,
  threadId: string,
  reply: ILinkReply,
): IOpenGenerator<boolean> {
  const input = linkRequestAnswerInput(itemOf(draft, threadId), reply);
  if (input === null) return false;
  return yield* answer(draft, () =>
    answerLinkEffect({ EnvironmentId: environmentId, Input: input }),
  );
}
leading(answerLink);
redactArgs(answerLink);

export function* answerFeedback(
  draft: IItemRequest,
  environmentId: string,
  threadId: string,
  reply: "send" | "decline",
  includeConversation: boolean,
): IOpenGenerator<boolean> {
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
}
leading(answerFeedback);

export function* answerHandoff(
  draft: IItemRequest,
  environmentId: string,
  threadId: string,
  reply: IHandoffAnswer,
): IOpenGenerator<boolean> {
  return yield* answer(draft, () =>
    answerHandoffEffect({
      EnvironmentId: environmentId,
      ThreadId: threadId,
      ItemId: draft.id,
      Answer: reply,
    }),
  );
}
leading(answerHandoff);

/** The machines a move card offers: a rendered card's own read, refreshed when it opens. */
export interface IHandoffTargets extends IEntity, IHandoffOptions {
  Loaded: boolean;
  Error: string | null;
}

export const NO_HANDOFF_TARGETS = { Options: [], Scratch: false, Loaded: false, Error: null };

export function* loadHandoffTargets(
  draft: IHandoffTargets,
  environmentId: string,
  threadId: string,
): IActionGenerator {
  draft.Error = null;
  try {
    const read = yield* handoffOptionsEffect({ EnvironmentId: environmentId, ThreadId: threadId });
    draft.Options = read.Options;
    draft.Scratch = read.Scratch;
  } catch (error) {
    draft.Error = serverError(error).message;
  }
  draft.Loaded = true;
}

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

export function* itemAnswerError(draft: IItemRequest): ISelectorGenerator<string | null> {
  return (yield* outcome(draft)).Error;
}

export default createEntityFeature<IItemRequest>("ItemRequest")(
  { answerSecret, answerLink, answerFeedback, answerHandoff },
  { itemAnswerError },
);
