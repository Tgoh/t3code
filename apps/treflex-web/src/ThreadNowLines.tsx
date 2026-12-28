import {
  type SideThreadOpenIntent,
  sideThreadOpenIntentOf,
} from "@t3tools/client-runtime/side-thread";
import { childThreadInputsTitle } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { BackgroundLine } from "./BackgroundWorkLines";
import Environment, { openSideThread } from "./Environment";
import { CircleStop, MessageCircle, ShieldQuestion, Target, TriangleAlert } from "./icons";
import type { IChildInput } from "./Shell";
import { forceStop, type IGoal, type IRunStop, threadGoal, threadNow } from "./threadNow";
import { ThreadNowDetail, ThreadNowLine } from "./ThreadNowLine";
import ThreadSession, { controlGoal, threadShowsCopy } from "./ThreadSession";
import { InlineButton } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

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
  const unconfirmed = useSelect(threadShowsCopy, session);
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
            disabled={stopping() || unconfirmed()}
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

function GoalLine(props: { goal: IGoal }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLElement>();
  return (
    <ThreadNowLine
      kind="goal"
      since={null}
      icon={<Target />}
      actions={
        <Show when={props.goal.CanClear}>
          <Show when={props.goal.CanResume}>
            <InlineButton onClick={() => void dispatch(controlGoal, session, "resume")}>
              Resume
            </InlineButton>
            <span aria-hidden="true">·</span>
          </Show>
          <InlineButton tone="muted" onClick={() => void dispatch(controlGoal, session, "clear")}>
            Clear
          </InlineButton>
        </Show>
      }
    >
      <InlineButton
        ref={(element: HTMLButtonElement) => {
          setTrigger(element);
        }}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        data-tip={open() ? undefined : props.goal.Objective}
        onClick={() => setOpen((held) => !held)}
      >
        {props.goal.Title}
        {props.goal.Usage === null ? null : ` · ${props.goal.Usage}`}
      </InlineButton>
      <ThreadNowDetail>{props.goal.Objective}</ThreadNowDetail>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            width="md"
            padding="compact"
            label="Goal objective"
            onClose={() => setOpen(false)}
          >
            <p class="text-sm wrap-anywhere whitespace-pre-wrap">{props.goal.Objective}</p>
          </PopoverPopup>
        )}
      </Presence>
    </ThreadNowLine>
  );
}

/**
 * What the thread is doing now, at the end of the timeline: what needs the user, then its work,
 * then its goal.
 */
export function ThreadNow() {
  const session = useProvider(ThreadSession);
  const now = useSelect(threadNow, session);
  const goal = useSelect(threadGoal, session);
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
      <Show when={goal()}>{(held) => <GoalLine goal={held()} />}</Show>
    </>
  );
}
