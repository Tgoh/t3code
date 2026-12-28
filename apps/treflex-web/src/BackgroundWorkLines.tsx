import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { AgentElapsed } from "./AgentElapsed";
import {
  backgroundWork,
  type IBackgroundLine,
  type IBackgroundTask,
  outputKey,
  stopBackgroundWork,
  stoppingBackgroundWork,
  toggleBackgroundDetails,
} from "./backgroundWork";
import { CommandOutput } from "./CommandOutput";
import Environment, { openSideThread } from "./Environment";
import { CircleDashed, Terminal, UserExclamation } from "./icons";
import { PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import { createSideThreadTrigger } from "./sideThreadTrigger";
import { COMPACT_CARD, COMPACT_TITLE, OpenRequest, SubagentCard } from "./SubagentRows";
import ThreadSession from "./ThreadSession";
import { ShellCommand } from "./ToolInspector";
import { InlineButton } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";

// Follows PendingSubagentRow in apps/web/src/components/chat/BackgroundWorkDetails.tsx.
/** A subagent whose own row in the timeline isn't loaded. */
function UnloadedAgent(props: { task: IBackgroundTask }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const content = () => (
    <>
      <span class={COMPACT_TITLE}>{props.task.Title}</span>
      <Show when={props.task.Request} fallback={props.task.Waiting ? "Waiting" : "Running"}>
        {(request) => <OpenRequest request={request()} />}
      </Show>
    </>
  );
  return (
    <Show when={props.task.ChildThreadId} fallback={<div class={COMPACT_CARD}>{content()}</div>}>
      {(threadId) => {
        const trigger = createSideThreadTrigger((intent) =>
          dispatch(openSideThread, environment, threadId(), intent),
        );
        return (
          <>
            <button
              type="button"
              class={`${COMPACT_CARD} cursor-pointer hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset`}
              aria-label={`Open ${props.task.Title}`}
              {...trigger.handlers}
            >
              {content()}
            </button>
            {trigger.menu()}
          </>
        );
      }}
    </Show>
  );
}

function TaskStatus(props: { task: IBackgroundTask }) {
  return (
    <span class="ms-auto flex shrink-0 items-baseline gap-2 text-xs text-muted-foreground tabular-nums">
      <Show when={props.task.Timing?.Status !== "running"}>
        {props.task.Waiting ? "Waiting" : "Running"}
      </Show>
      <Show when={props.task.Timing}>
        {(timing) => (
          <span class="min-w-14 text-right">
            <AgentElapsed agent={timing()} full />
          </span>
        )}
      </Show>
    </span>
  );
}

function TaskRow(props: { task: IBackgroundTask }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const output = () => {
    const held = props.task.Output;
    if (held === null) return null;
    const key = outputKey(held.ItemId);
    return sessionState().CommandOutputs[key] === undefined ? null : key;
  };
  return (
    <div class="space-y-1 px-1.5 py-0.5 text-xs">
      <Show when={!props.task.CommandAsTitle}>
        <div class="flex items-baseline gap-2">
          <span class="font-medium wrap-anywhere text-muted-foreground">{props.task.Title}</span>
          <TaskStatus task={props.task} />
        </div>
      </Show>
      <Show when={props.task.Command}>
        {(command) => (
          <div class="overflow-hidden rounded-lg border border-border bg-code select-text">
            <div class="flex items-baseline gap-2 bg-foreground/5 px-3 py-1.5 font-mono text-[11px] leading-relaxed wrap-anywhere whitespace-pre-wrap">
              <span aria-hidden="true" class="text-muted-foreground select-none">
                $
              </span>
              <div class="min-w-0 flex-1">
                <ShellCommand command={command()} />
              </div>
              <Show when={props.task.CommandAsTitle}>
                <TaskStatus task={props.task} />
              </Show>
            </div>
            <Show when={output()} keyed>
              {(key) => (
                <div
                  role="region"
                  aria-label="Output"
                  class="border-t border-border px-3 py-1.5 empty:hidden"
                >
                  <CommandOutput itemId={key} />
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}

// Follows BackgroundWorkBranchRow in apps/web/src/components/chat/BackgroundWorkDetails.tsx.
function Branch(props: { last: boolean; children: JSX.Element }) {
  return (
    <div class="relative ps-6">
      <span
        aria-hidden="true"
        class="pointer-events-none absolute start-2.5 -top-px bottom-0 w-3 text-muted-foreground opacity-45"
      >
        <Show when={!props.last}>
          <span class="absolute inset-y-0 start-0 border-s border-current" />
        </Show>
        <span class="absolute start-0 top-0 h-[calc(50%+1px)] w-full rounded-es-md border-s border-b border-current" />
      </span>
      {props.children}
    </div>
  );
}

function Details(props: { id: string; line: IBackgroundLine }) {
  const headed = () => props.line.Others.length + props.line.Watches.length > 0;
  return (
    <div
      id={props.id}
      role="region"
      aria-label="Background work"
      class="relative mb-1.5 max-h-96 overflow-y-auto pe-0.5 [&>section:not(:first-child)]:pt-1"
    >
      <Show when={props.line.Agents.length > 0}>
        <section>
          <h3
            class={
              headed()
                ? "m-0 flex min-h-5 items-center ps-6 text-xs font-medium text-muted-foreground/75"
                : "sr-only"
            }
          >
            Subagents
          </h3>
          <For each={props.line.Agents} keyed={(task) => task.Id}>
            {(task, index) => (
              <Branch last={index() === props.line.Agents.length - 1 && !headed()}>
                <Show when={task().Agent} fallback={<UnloadedAgent task={task()} />}>
                  {(agent) => (
                    <SubagentCard
                      item={agent()}
                      childThreadId={task().ChildThreadId}
                      compact={{ Title: task().Title, Request: task().Request }}
                    />
                  )}
                </Show>
              </Branch>
            )}
          </For>
        </section>
      </Show>
      <Show when={props.line.Others.length > 0}>
        <section
          aria-label={
            props.line.Others.every((task) => task.Kind === "command") ? "Commands" : "Tasks"
          }
        >
          <For each={props.line.Others} keyed={(task) => task.Id}>
            {(task, index) => (
              <Branch
                last={index() === props.line.Others.length - 1 && props.line.Watches.length === 0}
              >
                <TaskRow task={task()} />
              </Branch>
            )}
          </For>
        </section>
      </Show>
      <Show when={props.line.Watches.length > 0}>
        <section class="ps-6 text-xs">
          <h3 class="m-0 flex min-h-7 items-center px-1.5 text-xs font-medium text-muted-foreground/75">
            Watching {props.line.Watches.length} pull request
            {props.line.Watches.length === 1 ? "" : "s"}
          </h3>
          <ul class="m-0 list-none p-0">
            <For each={props.line.Watches} keyed={(watch) => watch.Id}>
              {(watch) => (
                <Show when={watch().Link} fallback={<li class="px-1.5 py-1">{watch().Label}</li>}>
                  {(link) => (
                    <li>
                      <a
                        class="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-muted-foreground no-underline hover:bg-accent/20 pointer-coarse:py-2"
                        href={link().url}
                        target="_blank"
                        rel="noopener"
                      >
                        <PullRequestIcon look={pullRequestLook(link().snapshot)} class="size-3" />
                        <span class="shrink-0 font-mono tabular-nums">#{link().number}</span>
                        <span class="min-w-0 truncate text-foreground/75">
                          {link().snapshot?.title ?? link().repository}
                        </span>
                      </a>
                    </li>
                  )}
                </Show>
              )}
            </For>
          </ul>
        </section>
      </Show>
    </div>
  );
}

// Follows ThreadNowLine in apps/web/src/components/chat/ThreadNow.tsx.
function Line(props: { line: IBackgroundLine; stop: boolean; live: boolean }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const stopping = useSelect(stoppingBackgroundWork, session);
  const id = createUniqueId();
  const [cutOff, setCutOff] = createSignal(false);
  const measure = cleanupRef((text: HTMLSpanElement) => {
    const observer = new ResizeObserver(() => setCutOff(text.scrollWidth > text.clientWidth));
    observer.observe(text);
    return () => observer.disconnect();
  });
  return (
    <div>
      <div
        class="flex w-full min-w-0 items-baseline gap-1.5 px-1 pb-2 text-xs text-muted-foreground data-open:pb-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5"
        data-background-line={props.line.Kind}
        data-open={props.line.Open ? "" : undefined}
      >
        <span aria-hidden="true" class="flex size-3.5 shrink-0 items-center self-center">
          <Switch fallback={<CircleDashed />}>
            <Match when={props.line.Icon === "user"}>
              <UserExclamation class="text-info-foreground" />
            </Match>
            <Match when={props.line.Icon === "command"}>
              <Terminal />
            </Match>
          </Switch>
        </span>
        {/* The timer stays outside the alert, or every tick would be announced. */}
        <span
          role={props.line.Kind === "user" ? "alert" : undefined}
          dir="auto"
          class="min-w-0 truncate"
          ref={measure}
        >
          {props.line.Title}
          <Show when={props.line.Command}>
            {(command) => <span class="font-mono">{command()}</span>}
          </Show>
          <Show when={props.line.Description}>
            {(description) => (
              <span class="ms-1.5 text-muted-foreground/60 light:text-muted-foreground/80">
                {description()}
              </span>
            )}
          </Show>
        </span>
        <span class="ms-1.5 flex shrink-0 items-baseline gap-2.5">
          <Show when={props.line.StartedAt}>
            {(startedAt) => (
              <span class="tabular-nums">
                <AgentElapsed
                  agent={{ Status: "running", StartedAt: startedAt(), CompletedAt: null }}
                  full
                />
              </span>
            )}
          </Show>
          <Show when={props.line.Open || cutOff() || !props.line.Repeats}>
            <InlineButton
              aria-expanded={props.line.Open ? "true" : "false"}
              aria-controls={id}
              onClick={() => void dispatch(toggleBackgroundDetails, session, props.line.Kind)}
            >
              {props.line.Open ? "Hide" : "Details"}
            </InlineButton>
          </Show>
          <Show when={props.stop}>
            <InlineButton
              disabled={props.live || stopping()}
              onClick={() => void dispatch(stopBackgroundWork, session)}
            >
              {stopping() ? "Stopping..." : "Stop"}
            </InlineButton>
          </Show>
        </span>
      </div>
      <Show when={props.line.Open}>
        <Details id={id} line={props.line} />
      </Show>
    </div>
  );
}

/** What the thread still runs once its turn has ended, at the end of the timeline. */
export function BackgroundWork() {
  const session = useProvider(ThreadSession);
  const work = useSelect(backgroundWork, session);
  const lines = createMemo(() => [work().User, work().Work].filter((line) => line !== null));
  return (
    <For each={lines()} keyed={(line) => line.Kind}>
      {(line, index) => (
        // One Stop ends all of it, so only the last line has it.
        <Line line={line()} stop={index() === lines().length - 1} live={work().TurnLive} />
      )}
    </For>
  );
}
