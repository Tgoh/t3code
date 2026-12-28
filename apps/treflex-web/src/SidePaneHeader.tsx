import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { createMemo, createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { AgentElapsed } from "./AgentElapsed";
import Environment, {
  addSideChatToDraft,
  deleteSideChat,
  openSideThread,
  stopAgent,
  subagentsHost,
} from "./Environment";
import { ArrowLeft, ArrowUpRight, Bot, Square, Trash2, X } from "./icons";
import { type ISideAgent, lineageStatusLabel, sideAgent } from "./lineage";
import { LineageIcon } from "./LineageIcon";
import OpenThread, { showsCopy } from "./OpenThread";
import { confirmThreadDelete } from "./Settings";
import { ThreadConfirmDialog } from "./ThreadCard";
import { openSubagents } from "./ThreadSession";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";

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

function SubagentStatus(props: { agent: ISideAgent }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const stopping = useInFlight(stopAgent, () => environmentState());
  const unconfirmed = useSelect(showsCopy, useProvider(OpenThread));
  const status = () => props.agent.Agent.Status;
  const timed = () =>
    deriveSubagentElapsedMs(
      {
        status: status() as never,
        startedAt: props.agent.Agent.StartedAt,
        completedAt: props.agent.Agent.CompletedAt,
      },
      0,
    ) !== null;
  const stop = () => {
    const target = props.agent.Stop;
    return target?.Kind === "workflow" &&
      !sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
      ? null
      : target;
  };
  return (
    <>
      <span class="flex shrink-0 items-center gap-1 text-2xs tabular-nums text-muted-foreground">
        <span
          class={
            isOrchestrationV2WorkActive(status() as never)
              ? "text-info"
              : status() === "failed"
                ? "text-destructive"
                : undefined
          }
        >
          {lineageStatusLabel(status())}
        </span>
        <Show when={timed()}>
          <span aria-hidden="true">·</span>
          <AgentElapsed agent={props.agent.Agent} />
        </Show>
      </span>
      <Show when={stop()}>
        {(target) => {
          const label = () =>
            target().Kind === "workflow" ? "Stop entire workflow" : "Stop subagent";
          return (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={label()}
              data-tip={label()}
              data-tip-side="bottom"
              disabled={stopping() || unconfirmed()}
              onClick={() => void dispatch(stopAgent, environment, target())}
            >
              <Show
                when={stopping()}
                fallback={<Square class="size-3 fill-current text-destructive" />}
              >
                <Spinner size="xs" />
              </Show>
            </Button>
          );
        }}
      </Show>
    </>
  );
}

// Follows the headers of apps/web/src/components/chat/SideThreadPane.tsx.
export function SidePaneHeader(props: { onClose: () => void }) {
  const threadState = useEntity(useProvider(OpenThread));
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const host = useSelect(subagentsHost, environment);
  const agent = createMemo(() => {
    const { Thread: thread, ThreadId: threadId, Runs: runs } = threadState();
    if (thread === null || thread.lineage.sideChat === true) return null;
    const { OpenThreads: open, Shell: shell } = environmentState().Replica;
    return sideAgent({
      thread,
      shell: shell.Threads[threadId],
      runs: Object.values(runs),
      siblings: Object.values(open[thread.lineage.parentThreadId ?? ""]?.Subagents ?? {}),
    });
  });
  const instanceId = () => threadState().Thread?.modelSelection.instanceId;
  const driver = () =>
    environmentState().Replica.Providers.find((held) => held.InstanceId === instanceId())?.Driver ??
    agent()?.Task?.driver;
  const sideChat = () => threadState().Thread?.lineage.sideChat === true;
  const title = () => {
    const held = threadState().Thread;
    if (held === null) return "Loading thread…";
    return sideChat() ? held.title : formatSubagentDisplayTitle(held.title);
  };
  return (
    <div class="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1.5 pl-2">
      <Show when={agent() === null ? null : host()}>
        {(held) => (
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label="Back to subagents"
            data-tip="Back to subagents"
            data-tip-side="bottom"
            onClick={() => void dispatch(openSubagents, held())}
          >
            <ArrowLeft />
          </Button>
        )}
      </Show>
      <Show when={agent()}>
        {(held) => (
          <LineageIcon
            fallback={Bot}
            driver={driver()}
            instanceId={instanceId()}
            status={held().Agent.Status}
          />
        )}
      </Show>
      <h2 class="min-w-0 flex-1 truncate text-xs font-medium text-foreground" dir="auto">
        {title()}
      </h2>
      <Show when={agent()}>{(held) => <SubagentStatus agent={held()} />}</Show>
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
