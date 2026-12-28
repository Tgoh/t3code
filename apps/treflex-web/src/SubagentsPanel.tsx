import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import {
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
  workflowMemberModelSelection,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import {
  AuthOrchestrationOperateScope,
  type ServerProvider,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { AgentElapsed, MemberElapsed } from "./AgentElapsed";
import Environment, { openSideThread, stopAgent } from "./Environment";
import { ArrowUpRight, Bot, ChevronDown, GitBranch, GitFork, Square } from "./icons";
import {
  type IAgentStop,
  type ILineageAgent,
  type IWorkflowPhase,
  lineageStatusLabel,
  phaseTiming,
} from "./lineage";
import OpenThread from "./OpenThread";
import { surfaceOf, threadSurfaceId } from "./RightPanel";
import { createSideThreadTrigger } from "./sideThreadTrigger";
import { type ISubagentHoverCard, SubagentHoverCard } from "./SubagentHoverCard";
import { SubagentAvatar } from "./SubagentRows";
import type { IStatus } from "./subagents";
import { type ISubagentsRow, memberDetail, subagentsOverview } from "./subagentsOverview";
import ThreadSession, { retryFamily, threadShowsCopy } from "./ThreadSession";
import { relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { ScrollArea } from "./ui/ScrollArea";
import { Spinner } from "./ui/Spinner";
import { hoverCard } from "./ui/Tooltip";

const ROW =
  "group/subagent-row relative flex w-full items-center gap-2.5 rounded-md py-1.5 pr-1.5 text-left transition-colors hover:bg-accent/60";
const GIVES_WAY =
  "transition-opacity group-hover/subagent-row:opacity-0 group-has-[[data-subagent-action]:focus-visible]/subagent-row:opacity-0 pointer-coarse:opacity-0";
const BODY = "flex min-w-0 flex-1 items-center gap-2.5 border-0 bg-transparent p-0 text-left";
const TRIGGER = `${BODY} cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70`;
const ACTIONS =
  "absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-r-md bg-background py-0.5 pr-0.5 pl-4 [mask-image:linear-gradient(to_right,transparent,black_1rem)] pointer-events-none opacity-0 group-hover/subagent-row:pointer-events-auto group-hover/subagent-row:opacity-100 has-[[data-subagent-action]:focus-visible]:pointer-events-auto has-[[data-subagent-action]:focus-visible]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100";
const PHASE =
  "flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent py-0 pr-2 text-left text-2xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground";

const MINUTE = 60_000;

interface IPanel {
  now: () => number;
  descendants: (threadId: string) => readonly ISubagentsRow[];
  isOpen: (threadId: string | null) => boolean;
  open: (threadId: string, intent: SideThreadOpenIntent) => void;
  mayStop: () => boolean;
  stopBusy: () => boolean;
  stopping: (key: string) => boolean;
  stop: (key: string, target: IAgentStop) => void;
}

const indent = (depth: number) => `${0.5 + Math.min(depth, 3) * 1.25}rem`;
const isTimed = (timing: ILineageAgent) =>
  deriveSubagentElapsedMs(
    {
      status: timing.Status as never,
      startedAt: timing.StartedAt,
      completedAt: timing.CompletedAt,
    },
    0,
  ) !== null;

// Follows SubagentRowLayout in apps/web/src/components/chat/ThreadSubagentsPanel.tsx.
function RowLayout(props: {
  depth: number;
  rail?: boolean;
  title: string;
  avatar: JSX.Element;
  badge?: JSX.Element;
  trailing: JSX.Element;
  /** Null when the row has no second line of its own. */
  meta: (() => JSX.Element) | null;
  updatedAt?: string | null;
  now: () => number;
  threadId: string | null;
  open: IPanel["open"];
  tip: string;
  card?: ((element: HTMLElement) => void) | undefined;
  accessory?: (() => JSX.Element) | null;
  actions?: (() => JSX.Element) | null;
}) {
  const trigger = createSideThreadTrigger((intent) => {
    if (props.threadId !== null) props.open(props.threadId, intent);
  });
  const givesWay = () => (props.actions ? GIVES_WAY : "");
  const body = () => (
    <>
      {props.avatar}
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="min-w-0 truncate text-sm font-medium text-foreground" dir="auto">
            {props.title}
          </span>
          {props.badge}
          <span
            class={`ml-auto flex shrink-0 items-center gap-1 text-2xs tabular-nums ${givesWay()}`}
          >
            {props.trailing}
          </span>
        </span>
        <Show when={props.meta || props.updatedAt}>
          <span class="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
            <Show when={props.meta !== null}>{props.meta?.()}</Show>
            <Show when={props.updatedAt}>
              {(at) => (
                <span class={`ml-auto shrink-0 whitespace-nowrap tabular-nums ${givesWay()}`}>
                  {relativeTimeAgo(at(), props.now())}
                </span>
              )}
            </Show>
          </span>
        </Show>
      </span>
    </>
  );
  return (
    <div class={ROW} style={{ "padding-left": indent(props.depth) }} data-subagent-row>
      <Show
        when={props.rail}
        fallback={
          <Show when={props.depth > 0}>
            <span
              aria-hidden="true"
              class="pointer-events-none absolute top-0 h-1/2 w-2 rounded-bl-sm border-b border-l border-border/70"
              style={{ left: `${1.25 + (Math.min(props.depth, 3) - 1) * 1.25}rem` }}
            />
          </Show>
        }
      >
        <span aria-hidden="true" class="-ml-2 h-7 w-px shrink-0 bg-border/70" />
      </Show>
      <Show
        when={props.threadId !== null}
        fallback={
          <div class={BODY} data-tip={props.tip} data-tip-side="left" ref={props.card}>
            {body()}
          </div>
        }
      >
        <button
          type="button"
          class={TRIGGER}
          data-tip={props.tip}
          data-tip-side="left"
          ref={props.card}
          {...trigger.handlers}
        >
          {body()}
        </button>
      </Show>
      <Show when={Boolean(props.accessory)}>{props.accessory?.()}</Show>
      <Show when={Boolean(props.actions)}>
        <span class={`${ACTIONS} ${props.accessory ? "right-9" : "right-1"}`}>
          <span aria-hidden="true" class="absolute inset-0 bg-accent/60" />
          {props.actions?.()}
        </span>
      </Show>
      {trigger.menu()}
    </div>
  );
}

function RowAction(props: {
  label: string;
  tip: string;
  disabled?: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      data-subagent-action=""
      variant="ghost"
      size="icon-micro"
      aria-label={props.label}
      data-tip={props.tip}
      disabled={props.disabled === true}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}

const OpenDot = () => <span class="size-1.5 shrink-0 rounded-full bg-primary/70" />;

const attentionLabel = (row: ISubagentsRow) =>
  row.Attention === null ? null : row.Attention === "approval" ? "Needs approval" : "Needs input";

// Follows SubagentRowTrailing in ThreadSubagentsPanel.tsx.
function Trailing(props: { row: ISubagentsRow }) {
  const failed = () => props.row.Status === "failed";
  const attention = () => attentionLabel(props.row);
  const timed = () => isTimed(props.row.Timing);
  const stands = () => props.row.Active || failed() || attention() !== null;
  const tone = () =>
    attention() !== null || props.row.Active
      ? "text-info"
      : failed()
        ? "text-destructive"
        : "text-muted-foreground";
  return (
    <span class={`flex items-center gap-1 ${tone()}`}>
      <Show when={stands() || props.row.ShownStatus === "waiting" || !timed()}>
        <span class={attention() === null ? undefined : "font-medium"}>
          {attention() ?? lineageStatusLabel(props.row.ShownStatus)}
        </span>
      </Show>
      <Show when={timed()}>
        <Show when={stands()}>
          <span aria-hidden="true">·</span>
        </Show>
        <span class="text-muted-foreground">
          <AgentElapsed agent={props.row.Timing} />
        </span>
      </Show>
    </span>
  );
}

function MemberRow(props: {
  member: RuntimeSubagent;
  depth: number;
  instanceId: string;
  driver: string | undefined;
  panel: IPanel;
}) {
  const failed = () => props.member.status === "failed";
  const card: ISubagentHoverCard = {
    get title() {
      return props.member.title;
    },
    remote: false,
    get driver() {
      return props.driver;
    },
    get instanceId() {
      return props.instanceId;
    },
    get model() {
      return props.member.model;
    },
    get selection() {
      return workflowMemberModelSelection(
        props.member,
        props.instanceId as never,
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
  return (
    <RowLayout
      depth={props.depth}
      rail
      now={props.panel.now}
      title={props.member.title}
      threadId={props.member.childThreadId}
      open={props.panel.open}
      tip=""
      card={hoverCard(SubagentHoverCard, card)}
      avatar={
        <SubagentAvatar
          driver={props.driver}
          instanceId={props.instanceId}
          status={props.member.status as IStatus}
        />
      }
      badge={
        <Show when={props.panel.isOpen(props.member.childThreadId)}>
          <OpenDot />
        </Show>
      }
      trailing={
        <span class={failed() ? "text-destructive" : "text-muted-foreground"}>
          <Show when={props.member.cached}>
            <span class="sr-only">{lineageStatusLabel(props.member.status)}</span>
          </Show>
          <Show
            when={props.member.cached || props.member.startedAt}
            fallback={lineageStatusLabel(props.member.status)}
          >
            <MemberElapsed member={props.member} />
          </Show>
        </span>
      }
      meta={
        memberDetail(props.member) === null
          ? null
          : () => (
              <span
                dir="auto"
                class={`min-w-0 flex-1 truncate ${failed() ? "text-destructive/90" : "text-muted-foreground/85"}`}
              >
                {memberDetail(props.member)}
              </span>
            )
      }
    />
  );
}

function WorkflowRows(props: {
  group: SubagentWorkflowGroup;
  depth: number;
  instanceId: string;
  driver: string | undefined;
  panel: IPanel;
}) {
  const [toggled, setToggled] = createSignal<Readonly<Record<number, boolean>>>({});
  const phases = () => props.group.phases.filter((phase) => phase.members.length > 0);
  const open = (phase: IWorkflowPhase) => toggled()[phase.index] ?? phase.state === "running";
  const members = (list: readonly RuntimeSubagent[]) => (
    <div role="list">
      <For each={list} keyed={(member) => member.id}>
        {(member) => (
          <>
            <div role="listitem">
              <MemberRow
                member={member()}
                depth={props.depth + 1}
                instanceId={props.instanceId}
                driver={props.driver}
                panel={props.panel}
              />
            </div>
            <For
              each={props.panel.descendants(member().childThreadId ?? "")}
              keyed={(row) => row.Key}
            >
              {(row) => (
                <SubagentRow
                  row={row()}
                  depth={props.depth + 1 + row().Depth}
                  panel={props.panel}
                />
              )}
            </For>
          </>
        )}
      </For>
    </div>
  );
  return (
    <div class="flex flex-col">
      <For each={phases()} keyed={(phase) => phase.index}>
        {(phase) => (
          <div class="flex flex-col">
            <button
              type="button"
              class={PHASE}
              style={{ "padding-left": indent(props.depth + 1) }}
              aria-expanded={open(phase()) ? "true" : "false"}
              onClick={() => setToggled({ ...toggled(), [phase().index]: !open(phase()) })}
            >
              <span aria-hidden="true" class="-ml-2 h-5 w-px shrink-0 bg-border/70" />
              <ChevronDown
                class={`size-3 shrink-0 transition-transform ${open(phase()) ? "" : "-rotate-90"}`}
              />
              <span dir="auto" class="min-w-0 flex-1 truncate">
                {phase().title}
              </span>
              <span class="shrink-0 tabular-nums">
                {`${phase().settledCount}/${phase().members.length}`}
              </span>
              <span class="shrink-0 tabular-nums empty:hidden">
                <AgentElapsed agent={phaseTiming(phase())} />
              </span>
            </button>
            <Show when={open(phase())}>{members(phase().members)}</Show>
          </div>
        )}
      </For>
      <Show when={props.group.unphasedMembers.length > 0}>
        {members(props.group.unphasedMembers)}
      </Show>
    </div>
  );
}

// Follows SubagentRowItem and RemoteSubagentRow in ThreadSubagentsPanel.tsx.
function SubagentRow(props: { row: ISubagentsRow; depth?: number; panel: IPanel }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const threadState = useEntity(useProvider(OpenThread));
  const remote = () => props.row.Remote;
  const depth = () => props.depth ?? props.row.Depth;
  const [expanded, setExpanded] = createSignal(untrack(() => props.row.SubtreeActive));
  const instanceId = () => props.row.InstanceId ?? "";
  // A linked environment's providers aren't known here.
  const driver = () =>
    remote() !== null
      ? undefined
      : (environmentState().Replica.Providers.find((held) => held.InstanceId === instanceId())
          ?.Driver ?? props.row.Driver);
  const model = createMemo(() => {
    if (remote() !== null) return null;
    const reported = props.row.Task?.model ?? null;
    const selection =
      props.row.Selection ??
      (reported === null ? props.row.Shell?.modelSelection : undefined) ??
      undefined;
    const providers = (environmentState().Replica.Config?.providers ??
      []) as unknown as readonly ServerProvider[];
    const { modelLabel, modelSlug } = resolveSubagentMetadata({
      model: reported,
      modelSelection: selection,
      provider: providers.find((held) => held.instanceId === instanceId()),
    });
    return modelSlug === null ? null : modelLabel;
  });
  const branch = () => {
    const held = props.row.Shell?.branch;
    return held && held !== threadState().Thread?.branch ? held : null;
  };
  const stopTarget = () => (props.panel.mayStop() ? props.row.Stop : null);
  const card: ISubagentHoverCard = {
    get title() {
      return props.row.Title;
    },
    remote: false,
    get driver() {
      return driver();
    },
    get instanceId() {
      return instanceId();
    },
    get model() {
      return props.row.Task?.model ?? null;
    },
    get selection() {
      return props.row.Selection;
    },
    get status() {
      return props.row.ShownStatus;
    },
    elapsed: () => <AgentElapsed agent={props.row.Timing} full />,
    get result() {
      return props.row.Result;
    },
    get progress() {
      return props.row.Progress;
    },
    get parent() {
      return threadState().Thread ?? undefined;
    },
    get child() {
      return props.row.Shell ?? undefined;
    },
  };
  // The list's key holds whether the row has a task, so this can't change under the row.
  const cardRef = untrack(() => props.row.Task !== null && remote() === null)
    ? hoverCard(SubagentHoverCard, card)
    : undefined;
  const tip = () => {
    if (cardRef !== undefined) return "";
    return remote() === null
      ? `${props.row.Title}: ${attentionLabel(props.row) ?? lineageStatusLabel(props.row.ShownStatus)}`
      : `${props.row.Title}: runs on ${remote()}`;
  };
  const failed = () => props.row.Status === "failed";
  return (
    <div
      role="listitem"
      class="[contain-intrinsic-size:auto_48px] not-has-[[data-workflow]]:[content-visibility:auto]"
    >
      <RowLayout
        depth={depth()}
        now={props.panel.now}
        title={props.row.Title}
        threadId={props.row.ThreadId}
        open={props.panel.open}
        tip={tip()}
        card={cardRef}
        avatar={
          <SubagentAvatar
            driver={driver()}
            instanceId={remote() === null ? instanceId() : undefined}
            status={props.row.Status as IStatus}
          />
        }
        badge={
          <>
            <Show when={props.panel.isOpen(props.row.ThreadId)}>
              <OpenDot />
            </Show>
            <Show when={remote()}>
              {(label) => (
                <span class="shrink-0 text-2xs text-muted-foreground">{`on ${label()}`}</span>
              )}
            </Show>
            <Show when={props.row.ChildCount > 0}>
              <span class="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
                <GitFork aria-hidden="true" class="size-3" />
                <span class="tabular-nums">{props.row.ChildCount}</span>
              </span>
            </Show>
          </>
        }
        trailing={<Trailing row={props.row} />}
        updatedAt={props.row.UpdatedAt}
        meta={
          !model() && !branch() && !props.row.Preview
            ? null
            : () => (
                <>
                  <Show when={model()}>{(label) => <span class="shrink-0">{label()}</span>}</Show>
                  <Show when={branch()}>
                    {(name) => (
                      <span class="inline-flex max-w-28 min-w-0 shrink-0 items-center gap-0.5 font-mono">
                        <GitBranch aria-hidden="true" class="size-2.5 shrink-0" />
                        <MiddleTruncate value={name()} showTitle={false} />
                      </span>
                    )}
                  </Show>
                  <Show when={props.row.Preview}>
                    {(preview) => (
                      <span
                        dir="auto"
                        class={`min-w-0 flex-1 truncate ${failed() ? "text-destructive/90" : "text-muted-foreground/85"}`}
                      >
                        {model() || branch() ? `· ${preview()}` : preview()}
                      </span>
                    )}
                  </Show>
                </>
              )
        }
        accessory={
          props.row.Workflow === null
            ? null
            : () => (
                <Button
                  variant="ghost"
                  size="icon-micro"
                  aria-expanded={expanded() ? "true" : "false"}
                  aria-label={`${expanded() ? "Collapse" : "Expand"} ${props.row.Title}`}
                  onClick={() => setExpanded(!expanded())}
                >
                  <ChevronDown
                    class={`size-3.5 transition-transform ${expanded() ? "rotate-180" : ""}`}
                  />
                </Button>
              )
        }
        actions={
          stopTarget() === null && props.row.ThreadId === null
            ? null
            : () => (
                <>
                  <Show when={stopTarget()}>
                    {(target) => (
                      <RowAction
                        label={
                          target().Kind === "workflow"
                            ? "Stop entire workflow"
                            : `Stop subagent ${props.row.Title}`
                        }
                        tip={
                          target().Kind === "workflow" ? "Stop entire workflow" : "Stop subagent"
                        }
                        disabled={props.panel.stopBusy()}
                        onClick={() => props.panel.stop(props.row.Key, target())}
                      >
                        <Show
                          when={props.panel.stopping(props.row.Key)}
                          fallback={
                            <Square
                              aria-hidden="true"
                              class="size-3 fill-current text-destructive"
                            />
                          }
                        >
                          <Spinner size="xs" />
                        </Show>
                      </RowAction>
                    )}
                  </Show>
                  <Show when={props.row.ThreadId}>
                    {(threadId) => (
                      <RowAction
                        label="Open in main view"
                        tip="Open in main view"
                        onClick={() => props.panel.open(threadId(), "main")}
                      >
                        <ArrowUpRight aria-hidden="true" class="size-3.5" />
                      </RowAction>
                    )}
                  </Show>
                </>
              )
        }
      />
      <Show when={expanded() && props.row.Workflow}>
        {(group) => (
          <div data-workflow>
            <WorkflowRows
              group={group()}
              depth={depth()}
              instanceId={instanceId()}
              driver={driver()}
              panel={props.panel}
            />
          </div>
        )}
      </Show>
    </div>
  );
}

const rowKey = (row: ISubagentsRow) => `${row.Key}:${row.Task === null ? "" : "task"}`;

function EmptyPanel(props: { loading: boolean; failed: boolean; onRetry: () => void }) {
  return (
    <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-background p-6 text-center">
      <Show
        when={props.loading}
        fallback={
          <>
            <Bot aria-hidden="true" class="size-6 text-muted-foreground/60" />
            <p class="m-0 text-sm font-medium">
              {props.failed ? "Could not load subagents" : "No subagents yet"}
            </p>
            <Show when={props.failed}>
              <Button size="xs" variant="outline" onClick={() => props.onRetry()}>
                Retry
              </Button>
            </Show>
          </>
        }
      >
        <Spinner size="sm" />
        <p class="m-0 text-xs text-muted-foreground">Loading…</p>
      </Show>
    </div>
  );
}

// Follows EnabledThreadSubagentsPanel in ThreadSubagentsPanel.tsx.
export function SubagentsPanel() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const overview = useSelect(subagentsOverview, session);
  const stopRunning = useInFlight(stopAgent, () => environmentState());
  const unconfirmed = useSelect(threadShowsCopy, session);
  const [stopped, setStopped] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const tick = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(tick);
  });
  const panel: IPanel = {
    now,
    descendants: (threadId) => overview().MemberDescendants[threadId] ?? [],
    isOpen: (threadId) =>
      threadId !== null &&
      surfaceOf(sessionState().Panels.Right, threadSurfaceId(threadId)) !== null,
    open: (threadId, intent) => void dispatch(openSideThread, environment, threadId, intent),
    mayStop: () => sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope),
    stopBusy: () => stopRunning() || unconfirmed(),
    stopping: (key) => stopRunning() && stopped() === key,
    stop: (key, target) => {
      setStopped(key);
      void dispatch(stopAgent, environment, target);
    },
  };
  const failed = () => overview().Read === "failed";
  const retry = () => void dispatch(retryFamily, session);
  return (
    <Show
      when={overview().Rows.length > 0}
      fallback={<EmptyPanel loading={overview().Loading} failed={failed()} onRetry={retry} />}
    >
      <div class="flex min-h-0 flex-1 flex-col bg-background" data-subagents-panel>
        <ScrollArea scrollFade overlayScrollbars class="min-h-0 flex-1">
          <div class="flex flex-col p-1.5">
            <div role="list" aria-label="Subagents">
              <For each={overview().Rows} keyed={rowKey}>
                {(row) => <SubagentRow row={row()} panel={panel} />}
              </For>
            </div>
            <Show when={failed()}>
              <div class="mt-2 flex items-center justify-between gap-2 border-t border-border/60 px-2 pt-2 text-xs text-muted-foreground">
                <span class="min-w-0 truncate">Could not load subagents</span>
                <Button size="xs" variant="outline" onClick={retry}>
                  Retry
                </Button>
              </div>
            </Show>
          </div>
        </ScrollArea>
        <footer class="flex items-center justify-between border-t border-border/60 px-2.5 py-1.5 text-2xs text-muted-foreground">
          <span class="min-w-0 truncate tabular-nums">{overview().Summary}</span>
        </footer>
      </div>
    </Show>
  );
}
