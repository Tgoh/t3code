// Follows apps/web/src/components/chat/pendingKeys.ts, and fillPendingSecretRequest in
// apps/web/src/components/chat/SecretRequestCard.tsx.
import type { detectPastedSecrets } from "@t3tools/client-runtime/secret-request";
import { createSignal } from "solid-js";
import { defineEffect, type Effect, implementation } from "treflex";

import type { IQuestionPlace } from "../questions";

type IDetectedKey = NonNullable<ReturnType<typeof detectPastedSecrets>>["secrets"][number];

export interface IPendingKey {
  readonly Id: number;
  readonly Name: string;
  readonly Value: string;
  /** The pasted line, which may name the key, for "Paste as is". */
  readonly Text: string;
}

type IKeys = readonly IPendingKey[];

const NONE: IKeys = [];
// Outside main state on purpose: a key there would reach the saved draft, the dev log and snapshots.
const held = new Map<string, IKeys>();
const [version, setVersion] = createSignal(0);
let lastId = 0;

const requestOwner = (threadId: string, requestId: string) => `${threadId}\n${requestId}\n`;

/** Whose keys they are: the message's, under its thread's id, or a question's answer's. */
export const keysOwner = (threadId: string, place: IQuestionPlace | null): string =>
  place === null ? threadId : requestOwner(threadId, place.RequestId) + place.QuestionId;

/** An owner's pasted keys that are neither saved nor dropped yet. */
export function pendingKeys(owner: string): IKeys {
  version();
  return held.get(owner) ?? NONE;
}

export function changePendingKeys(owner: string, change: (keys: IKeys) => IKeys) {
  const next = change(held.get(owner) ?? NONE);
  if (next.length > 0) held.set(owner, next);
  else if (!held.delete(owner)) return;
  setVersion((count) => count + 1);
}

export function addPendingKeys(owner: string, found: readonly IDetectedKey[]) {
  const added = found.map((key) => ({
    Id: ++lastId,
    Name: key.name,
    Value: key.value,
    Text: key.text,
  }));
  changePendingKeys(owner, (keys) => [...keys, ...added]);
}

/** Drops the keys of a thread's closed questions, giving the message those of unanswered ones. */
export function settlePendingKeys(
  threadId: string,
  pendingIds: ReadonlyArray<string>,
  unansweredIds: ReadonlyArray<string>,
) {
  const ownedBy = (ids: ReadonlyArray<string>, owner: string) =>
    ids.some((id) => owner.startsWith(requestOwner(threadId, id)));
  for (const [owner, keys] of Array.from(held)) {
    if (!owner.startsWith(`${threadId}\n`) || ownedBy(pendingIds, owner)) continue;
    if (ownedBy(unansweredIds, owner))
      changePendingKeys(threadId, (message) => [...message, ...keys]);
    changePendingKeys(owner, () => NONE);
  }
}

interface ISettlePendingKeysEffect extends Effect {
  $Type: "settlePendingKeys";
  ThreadId: string;
  PendingIds: ReadonlyArray<string>;
  UnansweredIds: ReadonlyArray<string>;
}

export const settlePendingKeysEffect = defineEffect<ISettlePendingKeysEffect, void>(
  "settlePendingKeys",
);

export const settlePendingKeysImpl = implementation(settlePendingKeysEffect, (effect) =>
  settlePendingKeys(effect.ThreadId, effect.PendingIds, effect.UnansweredIds),
);

interface IForgetPendingKeysEffect extends Effect {
  $Type: "forgetPendingKeys";
  ThreadId: string;
}

export const forgetPendingKeysEffect = defineEffect<IForgetPendingKeysEffect, void>(
  "forgetPendingKeys",
);

export const forgetPendingKeysImpl = implementation(forgetPendingKeysEffect, (effect) => {
  changePendingKeys(effect.ThreadId, () => NONE);
  settlePendingKeys(effect.ThreadId, [], []);
});

type IFill = (value: string) => boolean;
const cards = new Map<string, Set<IFill>>();

/** Offers a waiting secret card as the place a key pasted into its thread's message box goes. */
export function takesPastedKey(threadId: string, fill: IFill): () => void {
  const waiting = cards.get(threadId) ?? new Set<IFill>();
  cards.set(threadId, waiting.add(fill));
  return () => {
    waiting.delete(fill);
    if (waiting.size === 0) cards.delete(threadId);
  };
}

/** Puts a key in the thread's newest secret card with an empty field, and says whether one took it. */
export const fillSecretCard = (threadId: string, value: string): boolean =>
  [...(cards.get(threadId) ?? [])].reverse().some((fill) => fill(value));
