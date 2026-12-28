import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment, { openThreadLink } from "./Environment";
import type { IReplyRecord } from "./reply";
import { toastManager } from "./ui/toastStore";

/** Asks the thread's timeline to scroll to one of its replies. */
export const SHOW_REPLY_EVENT = "treflex:show-reply";

export interface IShowReply {
  ThreadId: string;
  RowId: string;
  /** Set by the timeline that has it. */
  Shown: boolean;
}

// Follows openAssistantCitation in apps/web/src/lib/assistantCitationNavigation.ts.
/** Goes to the response a message replies to, or opens its thread when that isn't on screen. */
export function useShowReply() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  return ({ citation, itemId }: Pick<IReplyRecord, "citation" | "itemId">) => {
    const request: IShowReply = { ThreadId: citation.threadId, RowId: itemId, Shown: false };
    window.dispatchEvent(new CustomEvent(SHOW_REPLY_EVENT, { detail: request }));
    if (request.Shown) return;
    const { EnvironmentId, Local, Replica } = environmentState();
    const elsewhere =
      citation.environmentId === EnvironmentId &&
      citation.threadId !== Local.SelectedThreadId &&
      Replica.Shell.Threads[citation.threadId] !== undefined;
    if (elsewhere) void dispatch(openThreadLink, environment, citation.threadId);
    else
      toastManager.add({
        type: "info",
        title: "That response isn't loaded here",
        description: "Load earlier messages to see it.",
      });
  };
}
