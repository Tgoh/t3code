import { makeUnconfirmedSideChatForks } from "@t3tools/client-runtime/unconfirmed-side-chat-fork";
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { defineEffect, type IEffect, implementation } from "treflex";

export interface ISideChatFork {
  TargetThreadId: string;
  CommandId: string;
}

interface IStoredSideChatForkEffect extends IEffect {
  Type: "storedSideChatFork";
  EnvironmentId: string;
  ThreadId: string;
}

/** `Fork` null forgets the stored fork, if it is still the one `CommandId` sent. */
interface IStoreSideChatForkEffect extends IEffect {
  Type: "storeSideChatFork";
  EnvironmentId: string;
  ThreadId: string;
  Fork: ISideChatFork | null;
  CommandId: string;
}

export const storedSideChatForkEffect = defineEffect<
  IStoredSideChatForkEffect,
  ISideChatFork | null
>("storedSideChatFork", { settles: "sync" });
export const storeSideChatForkEffect = defineEffect<IStoreSideChatForkEffect, void>(
  "storeSideChatFork",
  { settles: "sync" },
);

const forks = makeUnconfirmedSideChatForks(() => window.sessionStorage);

const parentOf = (effect: { EnvironmentId: string; ThreadId: string }) => ({
  environmentId: EnvironmentId.make(effect.EnvironmentId),
  threadId: ThreadId.make(effect.ThreadId),
});

// The action reads the shell itself, so the stored fork comes back whether or not it started.
export const storedSideChatForkImpl = implementation(storedSideChatForkEffect, (effect) => {
  const stored = forks.readReusable(parentOf(effect), () => null);
  return stored === null
    ? null
    : { TargetThreadId: stored.targetThreadId, CommandId: stored.commandId };
});

export const storeSideChatForkImpl = implementation(storeSideChatForkEffect, (effect) => {
  const parent = parentOf(effect);
  if (effect.Fork === null) forks.clear(parent, CommandId.make(effect.CommandId));
  else {
    forks.write(parent, {
      targetThreadId: ThreadId.make(effect.Fork.TargetThreadId),
      commandId: CommandId.make(effect.Fork.CommandId),
    });
  }
});
