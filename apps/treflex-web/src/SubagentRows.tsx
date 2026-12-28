import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

import { ProviderIcon, hasProviderIcon } from "./brand";
import Environment from "./Environment";
import { Bot, ChevronDown, ChevronRight, ChevronUp } from "./icons";
import type { IWireTurnItem } from "./Infrastructure/wire";
import type { ILineageAgent } from "./lineage";
import OpenThread, { timelineItem } from "./OpenThread";
import type { ISubagentRequest } from "./Shell";
import { createSideThreadTrigger } from "./sideThreadTrigger";
import { type ISubagentHoverCard, SubagentHoverCard } from "./SubagentHoverCard";
import {
  type INotificationItem,
  type IStatus,
  type ISubagent,
  type ISubagentEvent,
  type ISubagentItem,
  notificationEvent,
  notifiedChildThreadId,
  SETTLED,
} from "./subagents";
import ThreadSession from "./ThreadSession";
import type { IAgentMore } from "./timelineLayout";
import { fullTimestamp, shortTimestamp } from "./timestamps";
import { AgentElapsed } from "./AgentElapsed";
import { openSideThread, selectThread } from "./Environment";
import { timestampFormat } from "./Settings";
import { toggleRowExpanded } from "./ThreadSession";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { hoverCard } from "./ui/Tooltip";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

// Follows STATUS_VISUALS in apps/web/src/components/chat/V2LifecycleRow.tsx.
const STATUS_VISUALS: Record<IStatus, { Dot: string; Label: string }> = {
  pending: { Dot: "bg-info", Label: "Queued" },
  running: { Dot: "bg-info", Label: "Running" },
  waiting: { Dot: "bg-info", Label: "Waiting" },
  idle: { Dot: "bg-muted-foreground/50", Label: "Idle · resumable" },
  completed: { Dot: "bg-success", Label: "Completed" },
  failed: { Dot: "bg-destructive", Label: "Failed" },
  cancelled: { Dot: "bg-muted-foreground/60", Label: "Stopped" },
  interrupted: { Dot: "bg-muted-foreground/60", Label: "Stopped" },
};

export function SubagentAvatar(props: {
  driver: string | undefined;
  instanceId: string | undefined;
  status?: IStatus | undefined;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const badges = () => environmentState().Replica.InstanceBadges;
  const badge = () => (props.instanceId === undefined ? undefined : badges()[props.instanceId]);
  return (
    <span
      aria-hidden="true"
      class="relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted ring-2 ring-background data-badged:mr-5"
      data-badged={hasProviderIcon(props.driver) && badge() !== undefined ? "" : undefined}
    >
      <Show
        when={hasProviderIcon(props.driver)}
        fallback={<Bot class="size-3.5 text-muted-foreground" />}
      >
        <ProviderIcon driver={props.driver} size={14} badge={badge()} placement="corner" />
      </Show>
      <Show when={props.status}>
        {(status) => (
          <span
            class={`absolute -right-px size-2 rounded-full ring-2 ring-background data-badged:-top-px not-data-badged:-bottom-px ${STATUS_VISUALS[status()].Dot}`}
            data-badged={Object.keys(badges()).length > 0 ? "" : undefined}
          />
        )}
      </Show>
    </span>
  );
}

interface ICardProps {
  item: ISubagentItem | ISubagent;
  childThreadId: string | null;
  /** A notification's outcome, which the card shows in place of the task's live status. */
  event?: ISubagentEvent | undefined;
  /** One short line, for a list of what runs in the background. */
  compact?: { Title: string; Request: ISubagentRequest | null } | undefined;
}

const CARD_BASE =
  "group/subagent flex w-full min-w-0 items-center rounded-md border-0 bg-transparent text-left";
const CARD = `${CARD_BASE} gap-2.5 px-2 py-1.5`;
export const COMPACT_CARD = `${CARD_BASE} h-5.5 gap-1.5 px-1.5 text-xs text-muted-foreground pointer-coarse:h-8`;
export const COMPACT_TITLE =
  "min-w-0 flex-1 truncate transition-colors group-hover/subagent:text-foreground";

export function OpenRequest(props: { request: ISubagentRequest }) {
  return (
    <span class="shrink-0 text-info-foreground underline-offset-2 group-hover/subagent:underline">
      {props.request === "approval" ? "Open approval" : "Open question"}
    </span>
  );
}

// Follows SubagentTimelineLink in apps/web/src/components/chat/V2LifecycleRow.tsx.
export function SubagentCard(props: ICardProps) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const environmentTimestampFormat = useSelect(timestampFormat, environment);
  const subagentId = () => ("subagentId" in props.item ? props.item.subagentId : props.item.id);
  const live = () => threadState().Subagents[subagentId()];
  const agent = () => live() ?? props.item;
  const remote = () => props.item.remoteChild ?? live()?.remoteChild;
  const title = () =>
    formatSubagentDisplayTitle(props.item.title || props.compact?.Title || "Subagent");
  const frame = () => (props.compact === undefined ? CARD : COMPACT_CARD);
  const liveStatus = () => agent().status;
  const status = () => (props.event === undefined ? liveStatus() : props.event.Status);
  const statusLabel = () => props.event?.Label ?? STATUS_VISUALS[liveStatus()].Label;
  const detail = createMemo(() => {
    const result = agent().result?.trim();
    const progress = agent().progress?.trim();
    return subagentCardDetail(
      SETTLED.has(status() ?? liveStatus()) ? result || progress : progress || result,
    );
  });
  const failed = () => status() === "failed";
  const timing = (): ILineageAgent => ({
    Status: liveStatus(),
    StartedAt: agent().startedAt,
    CompletedAt: agent().completedAt,
  });
  const child = () => {
    const threadId = props.childThreadId ?? live()?.childThreadId;
    return threadId == null ? undefined : environmentState().Replica.Shell.Threads[threadId];
  };
  const selection = () =>
    live()?.modelSelection ??
    (props.item.origin === "app_owned" ? child()?.modelSelection : undefined);
  const card: ISubagentHoverCard = {
    get title() {
      const held = child()?.title;
      return held === undefined ? title() : formatSubagentDisplayTitle(held);
    },
    get remote() {
      return remote() !== undefined;
    },
    get driver() {
      return remote() === undefined ? props.item.driver : undefined;
    },
    get instanceId() {
      return selection()?.instanceId ?? props.item.providerInstanceId;
    },
    get model() {
      return live()?.executedModel ?? live()?.model ?? null;
    },
    get selection() {
      return selection();
    },
    get status() {
      return liveStatus();
    },
    elapsed: () => (
      <Show when={live()}>
        <AgentElapsed agent={timing()} full />
      </Show>
    ),
    get result() {
      return agent().result;
    },
    get progress() {
      return agent().progress;
    },
    get parent() {
      return threadState().Thread ?? undefined;
    },
    get child() {
      return child();
    },
  };
  const isPath = (text: string) => text.includes("/") && !text.includes(" ");
  const compactDetail = () => {
    const prompt = "prompt" in props.item ? props.item.prompt?.slice(0, 500) : undefined;
    const held = detail() ?? subagentCardDetail(prompt);
    return held === title() ? null : held;
  };
  const compactContent = (): JSX.Element => (
    <>
      <span class="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span
          class="truncate transition-colors group-hover/subagent:text-foreground data-detailed:sm:max-w-3/5 data-detailed:sm:shrink-0"
          data-detailed={compactDetail() ? "" : undefined}
        >
          {title()}
        </span>
        <Show when={compactDetail()}>
          {(held) => <span class="truncate text-muted-foreground/60 max-sm:hidden">{held()}</span>}
        </Show>
      </span>
      <Show
        when={props.compact?.Request}
        fallback={<span class="shrink-0 text-muted-foreground/70">{statusLabel()}</span>}
      >
        {(held) => <OpenRequest request={held()} />}
      </Show>
      <Show when={timing().StartedAt}>
        <span class="min-w-8 shrink-0 text-end text-muted-foreground/70 tabular-nums">
          <AgentElapsed agent={timing()} />
        </span>
      </Show>
    </>
  );
  const content = (): JSX.Element => (
    <Show when={props.compact !== undefined} fallback={fullContent()}>
      {compactContent()}
    </Show>
  );
  const fullContent = (): JSX.Element => (
    <>
      <SubagentAvatar
        driver={remote() === undefined ? props.item.driver : undefined}
        instanceId={remote() === undefined ? props.item.providerInstanceId : undefined}
        status={status() ?? undefined}
      />
      <span class="min-w-0 flex-1">
        <span class="flex items-baseline gap-2">
          <span class="min-w-0 truncate text-xs font-medium text-foreground">{title()}</span>
          <Show when={remote()}>
            {(held) => (
              <span class="shrink-0 text-xs text-muted-foreground">on {held().label}</span>
            )}
          </Show>
        </span>
        <span
          class="block truncate text-2xs leading-relaxed text-muted-foreground data-failed:text-destructive"
          data-failed={failed() ? "" : undefined}
        >
          <Show when={isPath(detail() ?? "")} fallback={detail() ?? statusLabel()}>
            <MiddleTruncate value={detail() ?? ""} showTitle={false} />
          </Show>
        </span>
      </span>
      <Show when={detail() !== null && (props.event !== undefined || status() !== "completed")}>
        <span
          class="shrink-0 text-xs text-muted-foreground data-failed:text-destructive"
          data-failed={failed() ? "" : undefined}
        >
          {statusLabel()}
        </span>
      </Show>
      <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
        <Show when={props.event} fallback={<AgentElapsed agent={timing()} full />}>
          {(event) => (
            <span data-tip={fullTimestamp(event().At, environmentTimestampFormat())}>
              {shortTimestamp(event().At, environmentTimestampFormat())}
            </span>
          )}
        </Show>
      </span>
      <Show when={props.childThreadId !== null}>
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover/subagent:text-foreground" />
      </Show>
    </>
  );
  return (
    <Show
      when={props.childThreadId}
      fallback={
        <div
          class={`${frame()} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset`}
          data-subagent
          tabindex="0"
          aria-description={statusLabel()}
          data-tip=""
          ref={hoverCard(SubagentHoverCard, card)}
        >
          {content()}
        </div>
      }
    >
      {(childThreadId) => {
        const trigger = createSideThreadTrigger((intent) =>
          remote() === undefined
            ? void dispatch(openSideThread, environment, childThreadId(), intent)
            : void dispatch(selectThread, environment, childThreadId()),
        );
        return (
          <>
            <button
              type="button"
              class={`${frame()} cursor-pointer transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset`}
              data-subagent
              aria-label={`Open ${title()}`}
              aria-description={statusLabel()}
              data-tip=""
              ref={hoverCard(SubagentHoverCard, card)}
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

function asSubagent(item: IWireTurnItem | undefined): ISubagentItem | null {
  return item?.type === "subagent" ? item : null;
}

export function SubagentRow(props: { id: string }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  return (
    <Show when={asSubagent(timelineItem(threadState(), props.id))}>
      {(item) => (
        <div class="pb-2">
          <SubagentCard item={item()} childThreadId={item().childThreadId} />
        </div>
      )}
    </Show>
  );
}

// Follows SimpleWorkEntryRow and SubagentNotificationLink in apps/web/src/components/chat.
export function SubagentNotification(props: { item: INotificationItem; agent: ISubagent }) {
  return (
    <div class="pb-2">
      <SubagentCard
        item={props.agent}
        childThreadId={notifiedChildThreadId(props.item)}
        event={notificationEvent(props.item, props.agent)}
      />
    </div>
  );
}

// Follows the subagent rows of V2EventTimelineRow in apps/web/src/components/chat/TimelineV2EventRow.tsx.
export function SubagentList(props: { ids: string[]; more: IAgentMore | null }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const members = createMemo(() =>
    props.ids.flatMap((id) => asSubagent(timelineItem(threadState(), id)) ?? []),
  );
  return (
    <div class="pb-2">
      <For each={members()}>
        {(item) => <SubagentCard item={item} childThreadId={item.childThreadId} />}
      </For>
      <Show when={props.more}>
        {(more) => (
          <button
            type="button"
            aria-expanded={more().Expanded ? "true" : "false"}
            class="ms-7 flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors select-none hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            onClick={() => dispatch(toggleRowExpanded, session, more().Key)}
          >
            {more().Expanded ? "Show less" : `Show ${more().Count} more`}
            <Show when={more().Expanded} fallback={<ChevronDown class="size-3.5 shrink-0" />}>
              <ChevronUp class="size-3.5 shrink-0" />
            </Show>
          </button>
        )}
      </Show>
    </div>
  );
}
