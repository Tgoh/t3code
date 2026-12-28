import {
  type SideThreadOpenIntent,
  sideThreadOpenIntentOf,
} from "@t3tools/client-runtime/side-thread";
import { childThreadInputsTitle } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { BackgroundLine } from "./BackgroundWorkLines";
import Environment, { openSideThread } from "./Environment";
import { CircleStop, MessageCircle, ShieldQuestion, TriangleAlert } from "./icons";
import type { IChildInput } from "./Shell";
import { forceStop, type IRunStop, threadNow } from "./threadNow";
import { ThreadNowDetail, ThreadNowLine } from "./ThreadNowLine";
import ThreadSession from "./ThreadSession";
import { InlineButton } from "./ui/Button";

// Follows childInputNowItem in apps/web/src/components/chat/ThreadActivityBanners.tsx.
function ChildInputLine(props: { threads: IChildInput[] }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const openThread = (threadId: string, intent: SideThreadOpenIntent) =>
    void dispatch(openSideThread, environment, threadId, intent);
  const intentOf = (event: MouseEvent) =>
    sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform));
  const approval = () => props.threads[0]?.Request === "approval";
  return (
    <ThreadNowLine
      kind="child-input"
      alert
      since={null}
      icon={
        <Show when={approval()} fallback={<MessageCircle class="text-info-foreground" />}>
          <ShieldQuestion class="text-info-foreground" />
        </Show>
      }
      actions={
        <InlineButton
          onClick={(event) => {
            const first = props.threads[0];
            if (first !== undefined) openThread(first.ThreadId, intentOf(event));
          }}
        >
          {approval() ? "Open approval" : "Open question"}
        </InlineButton>
      }
    >
      {childThreadInputsTitle(
        props.threads.map((child) => ({
          hasPendingApprovals: child.Request === "approval",
          lineage: { sideChat: child.SideChat },
        })) as never,
      )}
      <ThreadNowDetail>
        <For each={props.threads} keyed={(child) => child.ThreadId}>
          {(child, index) => (
            <>
              {index() > 0 ? " " : null}
              <span class="whitespace-nowrap">
                <InlineButton
                  tone="muted"
                  onClick={(event) => openThread(child().ThreadId, intentOf(event))}
                >
                  {child().Title}
                </InlineButton>
                {index() < props.threads.length - 1 ? "," : null}
              </span>
            </>
          )}
        </For>
      </ThreadNowDetail>
    </ThreadNowLine>
  );
}

// Follows runStopNowItem in apps/web/src/components/chat/ThreadActivityBanners.tsx.
function RunStopLine(props: { stop: IRunStop }) {
  const session = useProvider(ThreadSession);
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const stopping = useInFlight(forceStop, session);
  const canForceStop = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope) &&
    environmentState().Replica.Config?.environment?.capabilities.threadForceStop === true;
  return (
    <ThreadNowLine
      kind="run-stop"
      alert={props.stop.Unresponsive}
      since={props.stop.RequestedAt}
      icon={
        <Show when={props.stop.Unresponsive} fallback={<CircleStop />}>
          <TriangleAlert class="text-warning-foreground" />
        </Show>
      }
      actions={
        <Show when={props.stop.Unresponsive && canForceStop()}>
          <InlineButton
            disabled={stopping()}
            onClick={() => void dispatch(forceStop, session, props.stop.RunId)}
          >
            {stopping() ? "Force stopping..." : "Force stop"}
          </InlineButton>
        </Show>
      }
    >
      <Show when={props.stop.Unresponsive} fallback="Stopping">
        Agent not responding to Stop
        <ThreadNowDetail>
          It may be short on memory. Force stop kills its processes.
        </ThreadNowDetail>
      </Show>
    </ThreadNowLine>
  );
}

/** What the thread is doing now, at the end of the timeline: what needs the user, then its work. */
export function ThreadNow() {
  const now = useSelect(threadNow, useProvider(ThreadSession));
  const unresponsive = () => now().Stop?.Unresponsive === true;
  return (
    <>
      <Switch>
        <Match when={unresponsive() && now().Stop}>{(stop) => <RunStopLine stop={stop()} />}</Match>
        <Match when={now().Background.User}>
          {(line) => (
            // One Stop ends all of it, so only the last line has it.
            <BackgroundLine
              line={line()}
              stop={now().Background.Work === null}
              live={now().Background.TurnLive}
            />
          )}
        </Match>
        <Match when={now().Children.length > 0}>
          <ChildInputLine threads={now().Children} />
        </Match>
      </Switch>
      <Switch>
        <Match when={!unresponsive() && now().Stop}>
          {(stop) => <RunStopLine stop={stop()} />}
        </Match>
        <Match when={now().Background.Work}>
          {(line) => <BackgroundLine line={line()} stop live={now().Background.TurnLive} />}
        </Match>
      </Switch>
    </>
  );
}
