import {
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
  workflowMemberCachedLabel,
  workflowMemberModelSelection,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { type Component, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { AgentElapsed } from "./AgentElapsed";
import { hasProviderIcon, ProviderIcon } from "./brand";
import Environment, { openSideThread, selectThread } from "./Environment";
import {
  ArrowRight,
  Bot,
  ChevronDown,
  CornerLeftUp,
  Ellipsis,
  GitFork,
  GitMerge,
  MessagesSquare,
  Plus,
  Square,
  Unplug,
} from "./icons";
import {
  type ILineage,
  type ILineageRelation,
  type ILineageRow,
  type IWorkflowPhase,
  lineageStatusLabel,
  phaseStatus,
  phaseTiming,
  threadLineage,
} from "./lineage";
import { lineageTitles } from "./lineageTitles";
import { createSideThreadTrigger } from "./sideThreadTrigger";
import { type ISubagentHoverCard, SubagentHoverCard } from "./SubagentHoverCard";
import {
  ACTION,
  ICON_ACTION,
  LABEL,
  ROW,
  ROW_BASE,
  SECTION,
  SUB_HEADING,
} from "./threadDetailsStyles";
import ThreadSession, {
  canDisconnect,
  disconnectSession,
  mergeBack,
  mergeBackRunId,
  stopAgent,
} from "./ThreadSession";
import { CollapsibleSectionHeader, SectionHeaderStatus } from "./ui/CollapsibleSectionHeader";
import { MenuItem, MenuItemLabel, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { hoverCard } from "./ui/Tooltip";

type IParent = ISubagentHoverCard["parent"];

interface IStops {
  /** Whether this session may stop workflows. */
  workflows: () => boolean;
  busy: () => boolean;
  stopping: (subagentId: string) => boolean;
  stop: (kind: "subagent" | "workflow", subagentId: string) => void;
}

const RELATIONS: Record<ILineageRelation, { Icon: Component; Name: string; Untitled: string }> = {
  parent: { Icon: CornerLeftUp, Name: "parent thread", Untitled: "Parent thread" },
  parentAgent: { Icon: CornerLeftUp, Name: "parent agent", Untitled: "Parent agent" },
  fork: { Icon: GitFork, Name: "fork", Untitled: "Fork" },
  transfer: { Icon: GitFork, Name: "context transfer", Untitled: "Context transfer" },
  subagent: { Icon: Bot, Name: "subagent", Untitled: "Subagent" },
  remote: { Icon: Bot, Name: "subagent", Untitled: "Subagent" },
  sideChat: { Icon: MessagesSquare, Name: "side chat", Untitled: "Side chat" },
};

const INITIAL_COUNT = 6;
const PAGE_COUNT = 12;
const STATUS_TEXT =
  "flex-none text-[11px] font-normal text-muted-foreground tabular-nums group-data-failed/lineage:text-destructive";
// Touch has no hover to swap the time for the stop button, so there the button always shows.
const GIVES_WAY =
  "group-hover/lineage:opacity-0 group-focus-within/lineage:opacity-0 [@media(hover:none)]:opacity-0";
const STOP =
  "pointer-events-none absolute top-1/2 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-destructive opacity-0 group-focus-within/lineage:pointer-events-auto group-focus-within/lineage:opacity-100 group-hover/lineage:pointer-events-auto group-hover/lineage:opacity-100 hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)] disabled:cursor-default [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";
const WORKFLOW_PRIMARY = `${ROW_BASE} ${ACTION} flex-1 rounded-[8px_0_0_8px] px-2.5 py-0`;

const isFailed = (status: string | null) => status === "failed" || status === "error";

const DOTS: Record<string, string> = {
  running: "bg-info",
  in_progress: "bg-info",
  pending: "bg-info",
  waiting: "bg-info",
  failed: "bg-destructive",
  error: "bg-destructive",
  completed: "bg-success",
};

// Follows ThreadRelationshipIcon in apps/web/src/components/chat/ThreadRelationshipIcon.tsx.
function LineageIcon(props: {
  fallback: Component<{ class?: string }>;
  driver?: string | undefined;
  instanceId?: string | undefined;
  status: string | null;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const badges = () => environmentState().Replica.InstanceBadges;
  return (
    <span
      aria-hidden="true"
      class="relative inline-flex h-4 min-w-4 flex-none items-center justify-center text-muted-foreground"
    >
      <Show
        when={hasProviderIcon(props.driver)}
        fallback={<Dynamic component={props.fallback} class="size-4 flex-none" />}
      >
        <ProviderIcon driver={props.driver} badge={badges()[props.instanceId ?? ""]} />
      </Show>
      <span
        class={`absolute left-3 size-2 rounded-full border-2 border-card data-badged:-top-1 not-data-badged:-bottom-1 ${DOTS[props.status ?? ""] ?? "bg-muted-foreground/45"}`}
        data-badged={Object.keys(badges()).length > 0 ? "" : undefined}
      />
    </span>
  );
}

function StopButton(props: {
  kind: "subagent" | "workflow";
  subagentId: string;
  title: string;
  stops: IStops;
}) {
  return (
    <button
      type="button"
      class={`${STOP} ${props.kind === "workflow" ? "right-9" : "right-1"}`}
      aria-label={`Stop ${props.kind} ${props.title}`}
      data-tip={props.kind === "workflow" ? "Stop entire workflow" : "Stop subagent"}
      data-tip-side="left"
      disabled={props.stops.busy()}
      onClick={() => props.stops.stop(props.kind, props.subagentId)}
    >
      <Show
        when={props.stops.stopping(props.subagentId)}
        fallback={<Square aria-hidden="true" class="size-3 fill-current" />}
      >
        <Spinner aria-hidden="true" size="xs" />
      </Show>
    </button>
  );
}

function MemberElapsed(props: { member: RuntimeSubagent; full?: boolean }) {
  return (
    <Show
      when={!props.member.cached}
      fallback={<span class="flex-none">{workflowMemberCachedLabel()}</span>}
    >
      <AgentElapsed
        agent={{
          Status: props.member.status,
          StartedAt: props.member.startedAt,
          CompletedAt: props.member.completedAt,
        }}
        full={props.full === true}
      />
    </Show>
  );
}

function MemberRow(props: {
  member: RuntimeSubagent;
  instanceId: string;
  driver: string | undefined;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const threadId = () => props.member.childThreadId;
  const trigger = createSideThreadTrigger((intent: SideThreadOpenIntent) => {
    const held = threadId();
    if (held !== null) void dispatch(openSideThread, environment, held, intent);
  });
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
    <li>
      <button
        type="button"
        class={ROW}
        aria-label={`Open ${props.member.title} chat`}
        aria-description={props.member.status}
        aria-disabled={threadId() === null ? "true" : undefined}
        data-tip=""
        data-tip-side="left"
        ref={hoverCard(SubagentHoverCard, card)}
        {...trigger.handlers}
      >
        <LineageIcon
          fallback={Bot}
          driver={props.driver}
          instanceId={props.instanceId}
          status={props.member.status}
        />
        <span class={LABEL} dir="auto">
          {props.member.title}
        </span>
        <span class={STATUS_TEXT}>
          <MemberElapsed member={props.member} full />
        </span>
      </button>
      {trigger.menu()}
    </li>
  );
}

// Follows ThreadLineageWorkflowRow in apps/web/src/components/chat/ThreadLineageWorkflowRow.tsx.
function WorkflowSteps(props: {
  group: SubagentWorkflowGroup;
  instanceId: string;
  driver: string | undefined;
}) {
  const [toggled, setToggled] = createSignal<Readonly<Record<number, boolean>>>({});
  const phases = () => props.group.phases.filter((phase) => phase.members.length > 0);
  const open = (phase: IWorkflowPhase) => toggled()[phase.index] ?? phase.state === "running";
  const members = (list: readonly RuntimeSubagent[]) => (
    <For each={list} keyed={(member) => member.id}>
      {(member) => (
        <MemberRow member={member()} instanceId={props.instanceId} driver={props.driver} />
      )}
    </For>
  );
  return (
    <ul class="m-0 list-none p-0 ps-6.5">
      <For each={phases()} keyed={(phase) => phase.index}>
        {(phase) => (
          <li>
            <CollapsibleSectionHeader
              variant="panel"
              tone={phase().state === "running" ? "emphasized" : "muted"}
              expanded={open(phase())}
              aria-label={`${open(phase()) ? "Collapse" : "Expand"} ${phase().title} phase, ${phaseStatus(phase())}`}
              onClick={() => setToggled({ ...toggled(), [phase().index]: !open(phase()) })}
              accessory={
                <>
                  <Show when={phaseStatus(phase()) === "failed"}>
                    <SectionHeaderStatus>Failed</SectionHeaderStatus>
                  </Show>
                  <span class="shrink-0 text-2xs font-normal tabular-nums">
                    {`${phase().settledCount}/${phase().members.length} ${phase().members.length === 1 ? "agent" : "agents"}`}
                  </span>
                  <span class="shrink-0 text-2xs font-normal tabular-nums empty:hidden">
                    <AgentElapsed agent={phaseTiming(phase())} full />
                  </span>
                </>
              }
            >
              {phase().title}
            </CollapsibleSectionHeader>
            <Show when={open(phase())}>
              <ul class="m-0 list-none p-0">{members(phase().members)}</ul>
            </Show>
          </li>
        )}
      </For>
      {members(props.group.unphasedMembers)}
      <Show when={phases().length === 0 && props.group.unphasedMembers.length === 0}>
        <li class="px-2.5 py-1.5 text-2xs text-muted-foreground/70">No agents yet</li>
      </Show>
    </ul>
  );
}

function LineageRow(props: {
  row: ILineageRow;
  parent: IParent;
  stops: IStops;
  onMerge?: (() => void) | undefined;
  merging?: boolean;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const session = useProvider(ThreadSession);
  const sessionMergeBackRunId = useSelect(mergeBackRunId, session);
  const [expanded, setExpanded] = createSignal(false);
  const relation = () => RELATIONS[props.row.Relation];
  const title = () => props.row.Title ?? relation().Untitled;
  const remote = () => props.row.Remote;
  const timed = () => {
    const held = props.row.Agent;
    return held !== null && !isFailed(props.row.Status) && held.StartedAt !== null ? held : null;
  };
  const canMerge = () => sessionMergeBackRunId() !== null;
  const stop = () =>
    props.row.Stop === "workflow" && !props.stops.workflows() ? null : props.row.Stop;
  const child = () => environmentState().Replica.Shell.Threads[props.row.ThreadId];
  // An app-owned subagent is a thread of its own, whose model the user can change.
  const selection = () =>
    (props.row.Task?.origin === "app_owned" ? child()?.modelSelection : undefined) ??
    props.row.Task?.modelSelection;
  const instanceId = () =>
    (props.row.Task?.origin === "app_owned" ? child()?.modelSelection.instanceId : undefined) ??
    props.row.Task?.providerInstanceId ??
    "";
  const driver = () =>
    props.row.Task === null
      ? undefined
      : (environmentState().Replica.Providers.find((held) => held.InstanceId === instanceId())
          ?.Driver ?? props.row.Task.driver);
  const side = untrack(
    () => props.row.Relation === "subagent" || props.row.Relation === "sideChat",
  );
  const trigger = createSideThreadTrigger(
    (intent) => void dispatch(openSideThread, environment, props.row.ThreadId, intent),
  );
  const open = () => {
    if (remote() === null) void dispatch(selectThread, environment, props.row.ThreadId);
  };
  const card: ISubagentHoverCard = {
    get title() {
      return title();
    },
    remote: false,
    get driver() {
      return driver();
    },
    get instanceId() {
      return instanceId();
    },
    get model() {
      return props.row.Task?.origin === "app_owned"
        ? (child()?.modelSelection.model ?? props.row.Task.model)
        : (props.row.Task?.model ?? null);
    },
    get selection() {
      return selection();
    },
    get status() {
      return props.row.Agent?.Status ?? props.row.Status ?? "idle";
    },
    elapsed: () => (
      <Show when={props.row.Agent}>{(agent) => <AgentElapsed agent={agent()} full />}</Show>
    ),
    get result() {
      return props.row.Task?.result;
    },
    get progress() {
      return props.row.Task?.progress;
    },
    get parent() {
      return props.parent;
    },
    get child() {
      return child();
    },
  };
  // The list's key holds whether the row has a task, so this can't change under the button.
  const cardRef = untrack(() => props.row.Task !== null)
    ? hoverCard(SubagentHoverCard, card)
    : undefined;
  const tip = () => {
    if (cardRef !== undefined) return "";
    return remote() !== null
      ? `${title()}: runs on ${remote()}`
      : `Open ${relation().Name}: ${title()}`;
  };
  const button = (className: string) => (
    <button
      type="button"
      class={className}
      aria-disabled={remote() !== null ? "true" : undefined}
      data-tip={tip()}
      data-tip-side={cardRef === undefined ? undefined : "left"}
      ref={cardRef}
      {...(side ? trigger.handlers : { onClick: open })}
    >
      <LineageIcon
        fallback={relation().Icon}
        driver={driver()}
        instanceId={instanceId()}
        status={props.row.Status}
      />
      <span class={LABEL}>{title()}</span>
      <Show when={remote() === null && props.row.Task === null}>
        <ArrowRight class="size-3! flex-none opacity-0 group-hover/lineage:opacity-100" />
      </Show>
      <Show when={remote()}>
        {(label) => (
          <span class="max-w-1/2 flex-none truncate text-[11px] font-normal text-muted-foreground">
            on {label()}
          </span>
        )}
      </Show>
      <Show when={!props.onMerge}>
        <span class={`${STATUS_TEXT} ${stop() === null ? "" : GIVES_WAY}`}>
          <Show
            when={timed()}
            fallback={
              <span class={props.row.Workflow === null ? undefined : "sr-only"}>
                {lineageStatusLabel(props.row.Status)}
              </span>
            }
          >
            {(held) => <AgentElapsed agent={held()} />}
          </Show>
        </span>
      </Show>
    </button>
  );
  const stopButton = () => (
    <Show when={stop()}>
      {(kind) => (
        <StopButton
          kind={kind()}
          subagentId={props.row.Task!.id}
          title={title()}
          stops={props.stops}
        />
      )}
    </Show>
  );
  const failed = () => (isFailed(props.row.Status) ? "" : undefined);
  return (
    <Show
      when={props.row.Workflow}
      fallback={
        <li class="group/lineage relative flex items-center" data-failed={failed()}>
          {button(ROW)}
          {stopButton()}
          <Show when={props.onMerge}>
            {(onMerge) => (
              <>
                <button
                  class={ICON_ACTION}
                  aria-label={`Merge back to ${title()}`}
                  aria-disabled={!canMerge() || props.merging ? "true" : undefined}
                  data-tip={
                    canMerge()
                      ? `Merge this conversation back into ${title()}`
                      : "Complete a run in this fork before merging it back"
                  }
                  onClick={() => {
                    if (canMerge() && !props.merging) onMerge()();
                  }}
                >
                  <Show when={props.merging} fallback={<GitMerge />}>
                    <Spinner size="xs" />
                  </Show>
                </button>
                <span class={`${STATUS_TEXT} pr-2.5 pl-2`}>
                  {lineageStatusLabel(props.row.Status)}
                </span>
              </>
            )}
          </Show>
          {side ? trigger.menu() : null}
        </li>
      }
    >
      {(group) => (
        <li data-workflow-expanded={expanded() ? "" : undefined}>
          <div
            class="group/lineage relative flex w-full items-center rounded-[8px] hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)]"
            data-failed={failed()}
          >
            {button(WORKFLOW_PRIMARY)}
            {stopButton()}
            <span
              aria-hidden="true"
              class="h-4 w-px flex-none bg-transparent group-hover/lineage:bg-[color-mix(in_srgb,var(--border)_65%,transparent)]"
            />
            <button
              type="button"
              class={`${ROW_BASE} ${ACTION} w-8 flex-none justify-center rounded-[0_8px_8px_0] p-0`}
              aria-expanded={expanded() ? "true" : "false"}
              aria-label={`${expanded() ? "Collapse" : "Expand"} ${title()}`}
              onClick={() => setExpanded(!expanded())}
            >
              <ChevronDown
                class={`size-3.5! transition-transform ${expanded() ? "rotate-180" : ""}`}
              />
            </button>
          </div>
          <Show when={expanded()}>
            <WorkflowSteps group={group()} instanceId={instanceId()} driver={driver()} />
          </Show>
          {trigger.menu()}
        </li>
      )}
    </Show>
  );
}

const rowKey = (row: ILineageRow) =>
  `${row.Relation}:${row.Remote ?? ""}:${row.ThreadId}:${row.Task === null ? "" : "task"}`;

function LineageList(props: {
  rows: ILineageRow[];
  label: string;
  parent: IParent;
  stops: IStops;
}) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const merging = useInFlight(mergeBack, () => sessionState());
  const [shown, setShown] = createSignal(INITIAL_COUNT);
  const hidden = () => props.rows.length - Math.min(shown(), props.rows.length);
  return (
    <Show when={props.rows.length > 0}>
      <ul
        class="m-0 max-h-[13.5rem] list-none overflow-y-auto p-0 has-data-workflow-expanded:max-h-[min(28rem,55dvh)]"
        aria-label={props.label}
      >
        <For each={props.rows.slice(0, shown())} keyed={rowKey}>
          {(row) => (
            <LineageRow
              row={row()}
              parent={props.parent}
              stops={props.stops}
              merging={merging()}
              onMerge={
                row().MergeTarget
                  ? () => void dispatch(mergeBack, session, row().ThreadId)
                  : undefined
              }
            />
          )}
        </For>
      </ul>
      <Show when={hidden() > 0}>
        <button class={ROW} onClick={() => setShown((count) => count + PAGE_COUNT)}>
          <Plus />
          <span class="text-muted-foreground">Show {Math.min(hidden(), PAGE_COUNT)} more</span>
        </button>
      </Show>
    </Show>
  );
}

// Follows DelegatedFromRow in ThreadRelationshipsControl.tsx, whose thread this client can't open.
function DelegatedFromRow(props: { from: NonNullable<ILineage["DelegatedFrom"]> }) {
  return (
    <ul class="m-0 list-none p-0" aria-label="Delegated from">
      <li class="flex items-center">
        <button
          type="button"
          class={ROW}
          aria-disabled="true"
          data-tip={`${props.from.Title}: the parent agent runs on ${props.from.Label ?? "a linked environment"}`}
        >
          <LineageIcon fallback={CornerLeftUp} status={null} />
          <span class={LABEL}>{props.from.Title}</span>
          <Show when={props.from.Label}>
            {(label) => (
              <span class="max-w-1/2 flex-none truncate text-[11px] font-normal text-muted-foreground">
                on {label()}
              </span>
            )}
          </Show>
        </button>
      </li>
    </ul>
  );
}

function LineageGroups(props: { lineage: ILineage; parent: IParent; stops: IStops }) {
  const [previousOpen, setPreviousOpen] = createSignal(false);
  const previousFailed = () => props.lineage.Previous.filter((row) => isFailed(row.Status)).length;
  return (
    <>
      <Show when={props.lineage.DelegatedFrom}>{(from) => <DelegatedFromRow from={from()} />}</Show>
      <LineageList
        rows={[...props.lineage.Related, ...props.lineage.Active]}
        label="Related threads"
        parent={props.parent}
        stops={props.stops}
      />
      <Show when={props.lineage.Previous.length > 0}>
        <button
          class={ROW}
          aria-expanded={previousOpen() ? "true" : "false"}
          onClick={() => setPreviousOpen(!previousOpen())}
        >
          <Bot />
          <span class={LABEL}>Previous agents</span>
          <Show when={previousFailed() > 0}>
            <SectionHeaderStatus>{previousFailed()} failed</SectionHeaderStatus>
          </Show>
          <Show when={!previousOpen()}>
            <span class="flex-none text-[11px] font-normal text-muted-foreground tabular-nums">
              {props.lineage.Previous.length}
            </span>
          </Show>
          <ChevronDown
            class={`size-3.5! transition-transform ${previousOpen() ? "" : "-rotate-90"}`}
          />
        </button>
        <Show when={previousOpen()}>
          <LineageList
            rows={props.lineage.Previous}
            label="Previous agents"
            parent={props.parent}
            stops={props.stops}
          />
        </Show>
      </Show>
    </>
  );
}

function SessionMenu() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const disconnecting = useInFlight(disconnectSession, () => sessionState());
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        class={`${ICON_ACTION} disabled:cursor-default disabled:opacity-64 [&_svg]:size-3.5!`}
        aria-label="More thread actions"
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        disabled={disconnecting()}
        onClick={(event) => setAnchor(event.currentTarget)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <Ellipsis />
      </button>
      <Presence when={anchor()} keyed>
        {(held) => (
          <MenuPopup anchor={held()} align="end" class="min-w-60!" onClose={() => setAnchor(null)}>
            <MenuItem onClick={() => void dispatch(disconnectSession, session)}>
              <Unplug />
              <MenuItemLabel>Disconnect agent session</MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

const sideChatsRunning = (lineage: ILineage) =>
  lineage.SideChats.filter((row) => row.Status === "running").length;

// Follows ThreadRelationshipsPanel in apps/web/src/components/chat/ThreadRelationshipsControl.tsx.
export function LineageSection(props: { threadId: string; lineage: boolean; sideChats: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const disconnectable = useSelect(canDisconnect, session);
  const stopRunning = useInFlight(stopAgent, () => sessionState());
  const [stopped, setStopped] = createSignal<string | null>(null);
  const stops: IStops = {
    workflows: () => sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope),
    busy: stopRunning,
    stopping: (subagentId) => stopRunning() && stopped() === subagentId,
    stop: (kind, subagentId) => {
      setStopped(subagentId);
      void dispatch(stopAgent, session, kind, subagentId);
    },
  };
  const input = createMemo(() => {
    const open = environmentState().Replica.OpenThreads[props.threadId];
    if (open?.Thread == null) return null;
    return {
      thread: open.Thread,
      subagents: Object.values(open.Subagents),
      contextTransfers: Object.values(open.ContextTransfers),
      shells: Object.values(environmentState().Replica.Shell.Threads),
    };
  });
  const untitled = createMemo(
    () => {
      const held = input();
      return held === null ? [] : threadLineage({ ...held, titles: null }).Lookup;
    },
    { equals: (left, right) => left.join(",") === right.join(",") },
  );
  const lineage = createMemo(() => {
    const held = input();
    const open = environmentState().Replica.OpenThreads[props.threadId];
    if (held === null || open === undefined) return null;
    return threadLineage({ ...held, titles: lineageTitles(open, untitled()) });
  });
  const hasLineage = (held: ILineage) =>
    props.lineage &&
    (held.DelegatedFrom !== null ||
      held.Related.length > 0 ||
      held.Active.length > 0 ||
      held.Previous.length > 0 ||
      held.Running > 0 ||
      (disconnectable() && held.SideChats.length > 0));
  const hasHeading = (held: ILineage) =>
    disconnectable() ||
    held.DelegatedFrom !== null ||
    held.Running > 0 ||
    held.Related.length > 0 ||
    held.Active.length > 0;
  const hasSideChats = (held: ILineage) => props.sideChats && held.SideChats.length > 0;
  const visible = () => {
    const held = lineage();
    return held !== null && (hasLineage(held) || hasSideChats(held));
  };
  const parent = () => input()?.thread;
  return (
    <Show when={visible() && lineage()}>
      {(held) => (
        <section class={SECTION} aria-label="Lineage" data-details-grows>
          <Show when={hasLineage(held())}>
            {/* A lone "Previous agents" row names itself, as stock's does. */}
            <Show when={hasHeading(held())}>
              <h3 class={`${SUB_HEADING} justify-between gap-2`}>
                {held().Running > 0 ? `Lineage · ${held().Running} running` : "Lineage"}
                <Show when={disconnectable()}>
                  <SessionMenu />
                </Show>
              </h3>
            </Show>
            <Show when={props.threadId} keyed>
              {(_threadId: string) => (
                <LineageGroups lineage={held()} parent={parent()} stops={stops} />
              )}
            </Show>
          </Show>
          <Show when={hasSideChats(held())}>
            <h3 class={SUB_HEADING}>
              {sideChatsRunning(held()) > 0
                ? `Side chats · ${sideChatsRunning(held())} running`
                : "Side chats"}
            </h3>
            <LineageList
              rows={held().SideChats}
              label="Side chats"
              parent={parent()}
              stops={stops}
            />
          </Show>
        </section>
      )}
    </Show>
  );
}
