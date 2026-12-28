import {
  type RuntimeSubagent,
  workflowMemberModelSelection,
  type WorkflowOpening,
  workflowOpeningHeadline,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { MemberElapsed } from "./AgentElapsed";
import Environment, { openSideThread } from "./Environment";
import { ChevronRight, Workflow } from "./icons";
import { Markdown } from "./Markdown";
import { createSideThreadTrigger } from "./sideThreadTrigger";
import { type ISubagentHoverCard, SubagentHoverCard } from "./SubagentHoverCard";
import { SubagentAvatar } from "./SubagentRows";
import type { IStatus } from "./subagents";
import { memberDetail } from "./subagentsOverview";
import ThreadSession, { toggleRowExpanded } from "./ThreadSession";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { hoverCard } from "./ui/Tooltip";
import { scriptMarkdown } from "./workflowOpening";

// The folded script's `max-h-44`.
const FOLDED_HEIGHT_REM = 11;
const FOLDED =
  "max-h-44 overflow-hidden mask-[linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)]";
const MEMBER =
  "group/subagent flex w-full min-w-0 items-center gap-2.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-left";

// Follows apps/web/src/components/chat/WorkflowOpeningBlock.tsx.
/** Stands in place of the script that starts a workflow's own thread, in the row `id`. */
export function WorkflowOpeningBlock(props: { id: string; opening: WorkflowOpening }) {
  const headline = createMemo(() => workflowOpeningHeadline(props.opening));
  const phases = () =>
    props.opening.group?.phases.filter((phase) => phase.members.length > 0) ?? [];
  const members = (list: readonly RuntimeSubagent[]) => (
    <ul class="m-0 list-none p-0">
      <For each={list} keyed={(member) => member.id}>
        {(member) => <MemberRow member={member()} opening={props.opening} />}
      </For>
    </ul>
  );
  return (
    <section
      aria-label={`Workflow started: ${headline().title}`}
      class="flex min-w-0 flex-col gap-3 px-1 pt-0.5 pb-4"
      data-workflow-opening
    >
      <header class="flex min-w-0 items-start gap-2">
        <Workflow class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p class="m-0 text-2xs font-medium text-muted-foreground">Workflow started</p>
          <h3 dir="auto" class="m-0 truncate text-sm font-medium text-foreground">
            {headline().title}
          </h3>
          <Show when={headline().description}>
            {(description) => <p class="m-0 text-xs text-muted-foreground">{description()}</p>}
          </Show>
        </div>
        <Show when={headline().agents}>
          {(agents) => (
            <span aria-live="polite" class="shrink-0 text-2xs text-muted-foreground tabular-nums">
              {agents()}
            </span>
          )}
        </Show>
      </header>
      <For each={phases()} keyed={(phase) => phase.index}>
        {(phase) => (
          <section aria-label={`${phase().title} phase`}>
            <h4 class="m-0 flex items-baseline gap-2 px-2 pb-0.5 text-2xs font-medium text-muted-foreground">
              <span dir="auto" class="min-w-0 truncate">
                {phase().title}
              </span>
              <span class="shrink-0 font-normal tabular-nums">
                {`${phase().settledCount}/${phase().members.length}`}
              </span>
            </h4>
            {members(phase().members)}
          </section>
        )}
      </For>
      <Show when={props.opening.group?.unphasedMembers.length}>
        {members(props.opening.group?.unphasedMembers ?? [])}
      </Show>
      <Script id={props.id} script={props.opening.script} />
    </section>
  );
}

function MemberRow(props: { member: RuntimeSubagent; opening: WorkflowOpening }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const instanceId = () => props.opening.providerInstanceId ?? "";
  const card: ISubagentHoverCard = {
    get title() {
      return props.member.title;
    },
    remote: false,
    get driver() {
      return props.opening.driver ?? undefined;
    },
    get instanceId() {
      return instanceId();
    },
    get model() {
      return props.member.model;
    },
    get selection() {
      return workflowMemberModelSelection(
        props.member,
        instanceId() as never,
      ) as ISubagentHoverCard["selection"];
    },
    get status() {
      return props.member.status;
    },
    elapsed: () => <MemberElapsed member={props.member} full />,
    get result() {
      return props.member.result ?? props.member.error;
    },
    get progress() {
      return props.member.progress;
    },
    parent: undefined,
    child: undefined,
  };
  const content = () => (
    <>
      <SubagentAvatar
        driver={props.opening.driver ?? undefined}
        instanceId={instanceId()}
        status={props.member.status as IStatus}
      />
      <span class="min-w-0 flex-1">
        <span dir="auto" class="block truncate text-xs font-medium text-foreground">
          {props.member.title}
        </span>
        <Show when={memberDetail(props.member)}>
          {(detail) => (
            <span
              dir="auto"
              class="block truncate text-2xs leading-relaxed text-muted-foreground data-failed:text-destructive"
              data-failed={props.member.status === "failed" ? "" : undefined}
            >
              {detail()}
            </span>
          )}
        </Show>
      </span>
      <Show when={props.member.cached || props.member.startedAt}>
        <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
          <MemberElapsed member={props.member} full />
        </span>
      </Show>
    </>
  );
  return (
    <li>
      <Show
        when={props.member.childThreadId}
        fallback={
          <div
            class={MEMBER}
            aria-description={props.member.status}
            data-tip=""
            ref={hoverCard(SubagentHoverCard, card)}
          >
            {content()}
          </div>
        }
      >
        {(threadId) => {
          const trigger = createSideThreadTrigger(
            (intent) => void dispatch(openSideThread, environment, threadId(), intent),
          );
          return (
            <>
              <button
                type="button"
                class={`${MEMBER} cursor-pointer transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset`}
                aria-label={`Open ${props.member.title}`}
                aria-description={props.member.status}
                data-tip=""
                ref={hoverCard(SubagentHoverCard, card)}
                {...trigger.handlers}
              >
                {content()}
                <ChevronRight class="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover/subagent:text-foreground" />
              </button>
              {trigger.menu()}
            </>
          );
        }}
      </Show>
    </li>
  );
}

function Script(props: { id: string; script: string }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const [tall, setTall] = createSignal(false);
  const expanded = () => sessionState().ExpandedRows[props.id] === true;
  // Opening a fold at least doubles what's on screen, as useTallEnoughToFold.ts has it.
  const measure = cleanupRef((content: HTMLElement) => {
    const observer = new ResizeObserver(() => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setTall(content.offsetHeight >= FOLDED_HEIGHT_REM * 2 * rem);
    });
    observer.observe(content);
    return () => observer.disconnect();
  });
  return (
    <div>
      <div class={tall() && !expanded() ? FOLDED : undefined}>
        <div ref={measure}>
          <Markdown id={props.id} text={scriptMarkdown(props.script)} fromUser={false} />
        </div>
      </div>
      <Show when={tall()}>
        <Button
          size="xs"
          variant="ghost-muted"
          class="-ml-1"
          aria-expanded={expanded() ? "true" : "false"}
          onClick={() => void dispatch(toggleRowExpanded, session, props.id)}
        >
          {expanded() ? "Show less" : "Show full script"}
        </Button>
      </Show>
    </div>
  );
}
