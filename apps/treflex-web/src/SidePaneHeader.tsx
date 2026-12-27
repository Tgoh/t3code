import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import Environment, { addSideChatToDraft, deleteSideChat, openSideThread } from "./Environment";
import { ArrowUpRight, Trash2, X } from "./icons";
import OpenThread from "./OpenThread";
import { confirmThreadDelete } from "./Settings";
import { ThreadConfirmDialog } from "./ThreadCard";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";

function SideChatActions(props: { threadId: string; title: string }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const confirms = useSelect(confirmThreadDelete, environment);
  const deleting = useInFlight(deleteSideChat, () => environmentState());
  const [confirming, setConfirming] = createSignal(false);
  const row = () => environmentState().Replica.Shell.Threads[props.threadId];
  // Closing an unused side chat deletes it, which would leave the link unreadable.
  const canAdd = () => row()?.latestUserMessageAt != null;
  const remove = () => void dispatch(deleteSideChat, environment, props.threadId);
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        aria-disabled={canAdd() ? undefined : "true"}
        data-tip={
          canAdd()
            ? "Adds this side chat to the main thread's next message."
            : "Available after the first message."
        }
        data-tip-side="bottom"
        onClick={() => {
          if (canAdd()) void dispatch(addSideChatToDraft, environment, props.threadId);
        }}
      >
        Add to chat
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Delete side chat"
        data-tip="Delete side chat"
        data-tip-side="bottom"
        disabled={row() === undefined || deleting()}
        onClick={() => (confirms() ? setConfirming(true) : remove())}
      >
        <Trash2 />
      </Button>
      <Presence when={confirming()}>
        {() => (
          <ThreadConfirmDialog
            kind="deleteSideChat"
            title={props.title}
            onConfirm={remove}
            onClose={() => setConfirming(false)}
          />
        )}
      </Presence>
    </>
  );
}

// Follows the headers of apps/web/src/components/chat/SideThreadPane.tsx.
export function SidePaneHeader(props: { onClose: () => void }) {
  const threadState = useEntity(useProvider(OpenThread));
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const sideChat = () => threadState().Thread?.lineage.sideChat === true;
  const title = () => {
    const held = threadState().Thread;
    if (held === null) return "Loading thread…";
    return sideChat() ? held.title : formatSubagentDisplayTitle(held.title);
  };
  return (
    <div class="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1.5 pl-2">
      <h2 class="min-w-0 flex-1 truncate text-xs font-medium text-foreground" dir="auto">
        {title()}
      </h2>
      <Show when={sideChat()}>
        <SideChatActions threadId={threadState().ThreadId} title={title()} />
      </Show>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Open in main view"
        data-tip="Open in main view"
        data-tip-side="bottom"
        onClick={() => void dispatch(openSideThread, environment, threadState().ThreadId, "main")}
      >
        <ArrowUpRight />
      </Button>
      <Button variant="ghost-muted" size="icon-xs" aria-label="Close" onClick={props.onClose}>
        <X />
      </Button>
    </div>
  );
}
