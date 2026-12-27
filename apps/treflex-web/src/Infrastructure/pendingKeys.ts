// Follows apps/web/src/components/chat/pendingKeys.ts, and fillPendingSecretRequest in
// apps/web/src/components/chat/SecretRequestCard.tsx.
import type { detectPastedSecrets } from "@t3tools/client-runtime/secret-request";
import { createSignal } from "solid-js";
import { defineEffect, type Effect, implementation } from "treflex";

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

/** A thread's pasted keys that are neither saved nor dropped yet. */
export function pendingKeys(threadId: string): IKeys {
  version();
  return held.get(threadId) ?? NONE;
}

export function changePendingKeys(threadId: string, change: (keys: IKeys) => IKeys) {
  const next = change(held.get(threadId) ?? NONE);
  if (next.length > 0) held.set(threadId, next);
  else if (!held.delete(threadId)) return;
  setVersion((count) => count + 1);
}

export function addPendingKeys(threadId: string, found: readonly IDetectedKey[]) {
  const added = found.map((key) => ({
    Id: ++lastId,
    Name: key.name,
    Value: key.value,
    Text: key.text,
  }));
  changePendingKeys(threadId, (keys) => [...keys, ...added]);
}

interface IForgetPendingKeysEffect extends Effect {
  $Type: "forgetPendingKeys";
  ThreadId: string;
}

export const forgetPendingKeysEffect = defineEffect<IForgetPendingKeysEffect, void>(
  "forgetPendingKeys",
);

export const forgetPendingKeysImpl = implementation(forgetPendingKeysEffect, (effect) =>
  changePendingKeys(effect.ThreadId, () => NONE),
);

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
