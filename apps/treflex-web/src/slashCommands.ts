import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { canForkFromRun } from "@t3tools/client-runtime/state/thread-workflows";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { getData, type SelectorGenerator } from "treflex";

import { hasCompactableConversation } from "./compaction";
import type { ISlashOffers } from "./composerMenu";
import { isRowVisible, threadSynchronized, timelineItem } from "./OpenThread";
import { canForkItem } from "./rewind";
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

export type ILatestFork =
  | { Kind: "run"; SourceThreadId: string; RunId: string }
  /** The loaded history holds no finished response, so an earlier page has to say. */
  | { Kind: "earlier"; Cursor: string };

// Follows latestForkTargetAtom in packages/client-runtime/src/state/threadDetail.ts.
/** What `/fork` forks from, or null when the last response can't be. */
export function* latestFork(draft: IThreadSession): SelectorGenerator<ILatestFork | null> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null) return null;
  const id = open.Timeline.findLast((entry) => {
    const item = timelineItem(open, entry);
    return (
      item?.type === "assistant_message" && item.status === "completed" && isRowVisible(open, entry)
    );
  });
  if (id === undefined) {
    const history = open.History;
    return history?.HasMore === true && history.Cursor !== null
      ? { Kind: "earlier", Cursor: history.Cursor }
      : null;
  }
  const item = timelineItem(open, id)!;
  if (item.runId === null) return null;
  const sourceThreadId = open.Rows[id]!.sourceThreadId;
  const source = replica?.OpenThreads[sourceThreadId] ?? open;
  const run = source.Runs[item.runId];
  if ((run !== undefined && !canForkFromRun(run)) || !canForkItem(source, item)) return null;
  return { Kind: "run", SourceThreadId: sourceThreadId, RunId: item.runId };
}

// Follows compactThreadUnavailable in apps/web/src/components/ChatView.tsx.
/** Whether the thread can take the provider's `/compact`. */
function* canCompact(draft: IThreadSession): SelectorGenerator<boolean> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null || !(yield* threadSynchronized(open))) return false;
  return (
    draft.Attachments.length === 0 &&
    draft.ReplyTo === undefined &&
    !orchestrationV2WorktreePending(
      open.Thread.worktreePath ?? null,
      Object.values(open.Runs) as never,
    ) &&
    Object.values(open.RuntimeRequests).every((request) => request.status !== "pending") &&
    hasCompactableConversation(
      open,
      replica?.Shell.Threads[draft.ThreadId]?.latestUserMessageAt ?? null,
    )
  );
}

export function* slashOffers(draft: IThreadSession): SelectorGenerator<ISlashOffers> {
  const { Listed, Blocked } = yield* sideChatOffer(draft);
  return {
    SideChat: Listed ? { Blocked } : null,
    Secret: (yield* getData(draft, "Replica"))?.Config?.pastedSecretFiles === true,
    Fork: (yield* latestFork(draft)) !== null,
    Clear: yield* canClear(draft),
    Compact: yield* canCompact(draft),
  };
}
