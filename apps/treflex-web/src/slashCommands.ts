import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { getData, type SelectorGenerator } from "treflex";

import type { ISlashOffers } from "./composerMenu";
import type { IThreadSession } from "./ThreadSession";

export interface ISideChatOffer {
  /** Whether the `/` menu lists `/side`. */
  Listed: boolean;
  /** Why a side chat can't start from this thread, or null when one can. */
  Blocked: string | null;
}

const blocked = (Blocked: string, Listed = false): ISideChatOffer => ({ Listed, Blocked });

// Follows sideChatsOffered and sideChatDisabledReason in apps/web/src/components/ChatView.tsx.
export function* sideChatOffer(draft: IThreadSession): SelectorGenerator<ISideChatOffer> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  const kind = open?.Thread == null ? null : sideThreadKindOf(open.Thread);
  if (kind === "side-chat") return blocked("Side chats cannot start side chats.");
  if (kind !== null) return blocked("Subagent threads cannot start side chats.");
  if (replica?.Config == null)
    return blocked("Side chats are not ready yet. Try again in a moment.");
  if (replica.Config.environment.capabilities.sideChats !== true)
    return blocked("Update this environment's T3 Code server to use side chats.");
  if (open?.Thread == null) return blocked("Side chats start after the first message.");
  return orchestrationV2WorktreePending(
    open.Thread.worktreePath ?? null,
    Object.values(open.Runs) as never,
  )
    ? blocked("Available once the thread's worktree is set up.", true)
    : { Listed: true, Blocked: null };
}

// Follows freshSessionCommandAvailable in apps/web/src/components/ChatView.tsx.
/** Whether `/clear` can arm a fresh session for the next message. */
export function* canClear(draft: IThreadSession): SelectorGenerator<boolean> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  return (
    replica?.Config?.environment.capabilities.freshContext === true &&
    open?.Thread != null &&
    Object.keys(open.Runs).length > 0 &&
    // The composer's text answers a pending request rather than starting the next message.
    Object.values(open.RuntimeRequests).every((request) => request.status !== "pending")
  );
}

export function* slashOffers(draft: IThreadSession): SelectorGenerator<ISlashOffers> {
  const { Listed, Blocked } = yield* sideChatOffer(draft);
  return { SideChat: Listed ? { Blocked } : null, Clear: yield* canClear(draft) };
}
