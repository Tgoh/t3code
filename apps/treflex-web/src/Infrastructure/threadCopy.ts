import { ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION } from "@t3tools/client-runtime/platform";
import {
  isOrchestrationV2WorkActive,
  OrchestrationV2ThreadDetailSnapshot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation } from "treflex";

import { dropCopy, keepCopy, keepOnlyCopiesOf, readCopy } from "./deviceCache";
import { type IWireThreadSnapshot, wireCodec } from "./wire";

/** A thread as the device keeps it: the snapshot a cold open would get, in the tree's form. */
export type IThreadCopy = Omit<IWireThreadSnapshot, "kind" | "idTable" | "snapshotHash">;

interface IKeepThreadEffect extends Effect {
  $Type: "keepThread";
  EnvironmentId: string;
  ThreadId: string;
  Copy: IThreadCopy;
}

interface IDropThreadCopyEffect extends Effect {
  $Type: "dropThreadCopy";
  EnvironmentId: string;
  ThreadId: string;
}

// Redacted so the thread's content stays out of the record stream.
export const keepThreadEffect = defineEffect<IKeepThreadEffect, void>("keepThread", {
  redact: true,
});
export const dropThreadCopyEffect = defineEffect<IDropThreadCopyEffect, void>("dropThreadCopy");

const VERSION = `1.${ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION}`;
const keyOf = (environmentId: string, threadId: string) => `${environmentId}:${threadId}`;

export const keepThreadImpl = implementation(keepThreadEffect, (effect) => {
  // Not awaited: nothing in the tree follows from the save, and packing takes a while.
  void keepCopy("thread", keyOf(effect.EnvironmentId, effect.ThreadId), {
    Version: VERSION,
    Sequence: effect.Copy.snapshotSequence,
    Text: JSON.stringify(effect.Copy),
  });
});

export const dropThreadCopyImpl = implementation(dropThreadCopyEffect, (effect) =>
  dropCopy("thread", keyOf(effect.EnvironmentId, effect.ThreadId)),
);

interface IKeepOnlyCopiesOfEffect extends Effect {
  $Type: "keepOnlyCopiesOf";
  EnvironmentId: string | null;
}

/** Drops the device's copies from every environment but this one, or from all of them for null. */
export const keepOnlyCopiesOfEffect = defineEffect<IKeepOnlyCopiesOfEffect, void>(
  "keepOnlyCopiesOf",
);

export const keepOnlyCopiesOfImpl = implementation(keepOnlyCopiesOfEffect, (effect) => {
  // Not awaited: opening the page doesn't wait on it.
  void keepOnlyCopiesOf(effect.EnvironmentId);
});

const decode = Schema.decodeUnknownSync(
  wireCodec(
    OrchestrationV2ThreadDetailSnapshot.mapFields((fields) => ({
      ...fields,
      turnItemsOmitLocalVisible: Schema.optionalKey(Schema.Literal(true)),
    })),
  ),
);

/** `value` itself once it matches the wire's schema, which it must before the tree holds it. */
export function checkedCopy(value: unknown, threadId: string): IThreadCopy {
  decode(value);
  const copy = value as IThreadCopy;
  if (copy.projection.thread.id !== threadId) throw new Error("It is another thread's.");
  return copy;
}

// Follows hasMissingPendingQuestionCard in packages/client-runtime/src/state/environmentThreads.ts:
// a replay never brings the card.
function lacksQuestionCard({ projection }: IThreadCopy): boolean {
  const pending = new Set(
    projection.runtimeRequests
      .filter((request) => request.kind === "user_input" && request.status === "pending")
      .map((request) => request.id),
  );
  if (pending.size === 0) return false;
  for (const { item } of projection.visibleTurnItems)
    if (item.type === "user_input_request") pending.delete(item.requestId);
  for (const item of projection.turnItems)
    if (item.type === "user_input_request") pending.delete(item.requestId);
  return pending.size > 0;
}

/**
 * The device's copy of a thread to show until the server answers, or null. Its `snapshotSequence`
 * is where the stream can resume, or 0 where only a new snapshot will do.
 */
export async function threadCopy(
  environmentId: string,
  threadId: string,
): Promise<IThreadCopy | null> {
  const copy = await readCopy("thread", keyOf(environmentId, threadId), VERSION, (value) =>
    checkedCopy(value, threadId),
  );
  if (copy === null || lacksQuestionCard(copy)) return null;
  // Follows forceSnapshot in environmentThreads.ts: a subagent can settle without an event.
  const working = copy.projection.subagents.some(({ status }) =>
    isOrchestrationV2WorkActive(status),
  );
  return working ? { ...copy, snapshotSequence: 0 } : copy;
}
