import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "@t3tools/client-runtime/host-storage";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  AuthProvidersManageScope,
  type HostPressureLevel,
  type HostResourcesSnapshot,
  type ServerProvider,
  sessionGrantsScope,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource, useSelect } from "treflex-solid";

import { ProviderIcon } from "./brand";
import type { IChecklistStep } from "./checklist";
import { formatContextTokens } from "./compaction";
import type { IDetailsDensity } from "./detailsItems";
import Environment from "./Environment";
import { Check, ChevronDown, Circle, CircleDot, TrendingUp } from "./icons";
import { minute } from "./Infrastructure/clock";
import MachineLoad, { followMachine, formatBytes } from "./MachineLoad";
import { setPreferences } from "./Preferences";
import { openView, timestampFormat } from "./Settings";
import { rowConnection } from "./Shell";
import { ROW, SECTION, SUB_HEADING } from "./threadDetailsStyles";
import {
  accountInitials,
  type ILimitGroup,
  type ILimitRow,
  type IUsageTone,
  limitCopy,
  limitGroups,
} from "./threadLimits";
import ThreadSession, { effectiveModel } from "./ThreadSession";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Dialog, DialogPanel, DialogPopup } from "./ui/Dialog";
import { Presence } from "./ui/Presence";
import { hoverCard } from "./ui/Tooltip";
import { type IUsageAccessAgent, UsageAccessQuestion } from "./UsageAccess";
import { LIMIT_DRIVER_LABELS } from "./usageProviders";

// Rows sit 8px inside the card, so their tips clear its edge rather than overlap it.
const TIP_OFFSET = "16";
const TIP = "flex flex-col gap-0.5";

const GRID = "grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs";
const USAGE_ROW =
  "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg border-0 bg-transparent px-2.5 text-left outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-white/[0.08]";

const FILL: Record<NonNullable<IUsageTone>, string> = { error: "bg-error", warning: "bg-warning" };
const VALUE: Record<NonNullable<IUsageTone>, string> = {
  error: "text-error-foreground",
  warning: "text-warning-foreground",
};

/** Opens the Usage page on its limits. */
function useOpenLimits(): () => void {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  return () => {
    const held = environmentState().Local.Preferences.Usage;
    void dispatch(setPreferences, environment, { Usage: { Metric: "limits", Days: held.Days } });
    void dispatch(openView, environment, { Kind: "usage" });
  };
}

interface IUsageRowProps {
  label: string;
  /** Bar fill from 0 to 100, or null for no bar. */
  fill: number | null;
  tone: IUsageTone;
  /** A marker on the bar, from 0 to 100. */
  tick?: number | null;
  value: string;
  ariaValue?: string;
  /** Tip details a screen reader reads after the value. */
  description?: string;
  tip: JSX.Element;
  onClick?: () => void;
}

// Follows UsageRow in apps/web/src/components/chat/ThreadDetailsUsage.tsx.
function UsageRow(props: IUsageRowProps) {
  const opensUsage = untrack(() => props.onClick !== undefined);
  const Tip = () => (
    <div class={TIP}>
      {props.tip}
      <Show when={opensUsage}>
        <span class="text-muted-foreground">Open usage</span>
      </Show>
    </div>
  );
  const name = () =>
    [`${props.label}: ${props.ariaValue ?? props.value}`, props.description]
      .filter(Boolean)
      .join(". ");
  const cells = () => (
    <>
      <span class="max-w-28 truncate text-muted-foreground group-hover/usage:text-foreground">
        {props.label}
      </span>
      <Show when={props.fill !== null}>
        <span class="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
          <Show when={(props.fill ?? 0) > 0}>
            <span
              class={`absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight] ${props.tone === null ? "bg-muted-foreground" : FILL[props.tone]}`}
              style={{ width: `max(${props.fill}%, 6px)` }}
            />
          </Show>
          <Show when={props.tick != null}>
            <span
              aria-hidden="true"
              class="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
              style={{ left: `clamp(0.5px, ${props.tick}%, calc(100% - 0.5px))` }}
            />
          </Show>
        </span>
      </Show>
      {/* Text-only rows span the bar column so they never widen the shared value column. */}
      <span
        class={`text-end font-medium whitespace-nowrap tabular-nums ${props.fill === null ? "col-span-2" : ""} ${props.tone !== null ? VALUE[props.tone] : props.fill === null ? "text-muted-foreground" : "text-foreground/80"}`}
      >
        {props.value}
      </span>
    </>
  );
  if (opensUsage) {
    return (
      <button
        type="button"
        ref={hoverCard(Tip, {})}
        class={`${USAGE_ROW} group/usage cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]`}
        aria-label={name()}
        data-tip=""
        data-tip-variant="default"
        data-tip-side="left"
        data-tip-offset={TIP_OFFSET}
        onClick={() => props.onClick?.()}
      >
        {cells()}
      </button>
    );
  }
  return (
    <div
      ref={hoverCard(Tip, {})}
      class={`${USAGE_ROW} cursor-default`}
      role="group"
      tabindex="0"
      aria-label={name()}
      data-tip=""
      data-tip-variant="default"
      data-tip-side="left"
      data-tip-offset={TIP_OFFSET}
    >
      {cells()}
    </div>
  );
}

// Follows ThreadDetailsContext in ThreadDetailsUsage.tsx.
/** How full the thread's context window is. The tick marks where it compacts by itself. */
export function ContextSection(props: { usage: ContextWindowSnapshot }) {
  const max = () => {
    const held = props.usage.maxTokens;
    return held != null && held > 0 ? held : null;
  };
  const used = () => {
    const held = props.usage.usedPercentage;
    return max() === null || held === null ? null : Math.round(Math.max(0, Math.min(100, held)));
  };
  const threshold = () => {
    const held = props.usage.autoCompactThreshold;
    return held != null && held > 0 ? held : null;
  };
  const tick = () => {
    const at = threshold();
    const limit = max();
    return at === null || limit === null || at >= limit ? null : (at / limit) * 100;
  };
  const tone = (): IUsageTone => {
    const held = used() ?? 0;
    return held >= 90 ? "error" : held >= 80 ? "warning" : null;
  };
  const usedTokens = () => formatContextTokens(props.usage.usedTokens);
  const lines = () => {
    const { inputTokens: input, cachedInputTokens: cached, outputTokens: output } = props.usage;
    const limit = max();
    const at = threshold();
    return [
      limit === null
        ? null
        : `${props.usage.usedTokens.toLocaleString()} of ${limit.toLocaleString()} tokens`,
      input == null
        ? null
        : cached != null && cached > 0
          ? `Input: ${input.toLocaleString()}, ${cached.toLocaleString()} cached`
          : `Input: ${input.toLocaleString()}`,
      output == null ? null : `Output: ${output.toLocaleString()}`,
      at === null ? null : `Compacts automatically at about ${at.toLocaleString()} tokens.`,
    ].filter((line) => line !== null);
  };
  return (
    <section class={SECTION} aria-label="Context window">
      <div class={GRID}>
        <UsageRow
          label="Context"
          fill={used()}
          tone={tone()}
          tick={tick()}
          value={max() === null ? usedTokens() : `${usedTokens()} / ${formatContextTokens(max()!)}`}
          ariaValue={used() === null ? `${usedTokens()} tokens used` : `${used()}% used`}
          tip={
            <>
              <span class="text-foreground">
                {used() === null
                  ? `Context: ${usedTokens()} tokens used`
                  : `Context: ${used()}% used`}
              </span>
              <For each={lines()}>
                {(line) => <span class="text-muted-foreground">{line}</span>}
              </For>
            </>
          }
        />
      </div>
    </section>
  );
}

const toneOf = (level: HostPressureLevel | undefined): IUsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

// Follows DiskTooltip in apps/web/src/components/chat/ThreadDetailsMachineLoad.tsx.
function DiskTip(props: {
  storage: HostStorageSummary;
  pressure: HostPressureLevel | undefined;
  pressureFreeBytes: number | null | undefined;
}) {
  const disks = () => props.storage.disks;
  const primary = () => props.storage.primary;
  const tone = () => toneOf(props.pressure);
  const warningFree = () => {
    const pressured = props.pressureFreeBytes ?? null;
    if (props.storage.primarySource !== "t3") return pressured;
    return pressured === null ? primary().freeBytes : Math.min(primary().freeBytes, pressured);
  };
  const warning = () => {
    const free = warningFree();
    const text = tone() === "error" ? "Almost out of disk space" : "Running low on disk space";
    return free === null ? text : `${text} · ${formatBytes(free)} free`;
  };
  const gaugeIsOnlyDisk = () => {
    const [only, ...others] = disks();
    if (only === undefined || others.length > 0) return false;
    return (
      props.storage.primarySource === "disks" ||
      (only.totalBytes === primary().totalBytes && only.freeBytes === primary().freeBytes)
    );
  };
  const summary = () => {
    const { combined } = props.storage;
    if (disks().length > 1 && combined !== null)
      return [
        `${formatBytes(combined.freeBytes)} free across ${disks().length} disks`,
        `${formatBytes(combined.usedBytes)} / ${formatBytes(combined.totalBytes)} used (${combined.usedPercent}%)`,
      ];
    return [
      `${formatBytes(primary().freeBytes)} free of ${formatBytes(primary().totalBytes)}`,
      gaugeIsOnlyDisk()
        ? `${primary().usedPercent}% used · 1 disk · ${disks()[0]!.displayName}`
        : `${primary().usedPercent}% used`,
    ];
  };
  return (
    <>
      <Show when={tone()}>{(held) => <span class={VALUE[held()]}>{warning()}</span>}</Show>
      <Show when={tone() === "error"}>
        <span class="text-muted-foreground">
          Agents fail once the disk is full. Free space or remove unused worktrees.
        </span>
      </Show>
      <div class={`${TIP} ${tone() === null ? "" : "mt-1.5 border-t border-border/60 pt-1.5"}`}>
        <span class="text-foreground">{summary()[0]}</span>
        <span class="text-muted-foreground">{summary()[1]}</span>
      </div>
      <Show when={disks().length > 0 && !gaugeIsOnlyDisk()}>
        <div class="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          <For each={disks()}>
            {(disk) => (
              <div class="col-span-3 grid grid-cols-subgrid items-baseline">
                <span class="flex min-w-0 items-baseline gap-1.5">
                  <span class="truncate text-foreground">{disk.displayName}</span>
                  <Show when={disk.isT3Storage}>
                    <span class="shrink-0 text-3xs text-muted-foreground">T3</span>
                  </Show>
                </span>
                <span class="text-end whitespace-nowrap text-foreground/80">
                  {formatBytes(disk.usedBytes)} / {formatBytes(disk.totalBytes)}
                </span>
                <span class="text-end whitespace-nowrap text-muted-foreground">
                  {disk.usedPercent}%
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </>
  );
}

function MachineLoadRows(props: { sample: HostResourcesSnapshot }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const pressure = () => environmentState().Replica.Config?.hostPressure;
  const cpu = () =>
    props.sample.cpuUtilization === null ? null : percentOf(props.sample.cpuUtilization);
  const total = () => props.sample.totalMemoryBytes;
  const usedMemory = () => total() - props.sample.availableMemoryBytes;
  const storage = createMemo(() => summarizeHostStorage(props.sample));
  const ioTone = () => toneOf(pressure()?.io);
  const ioDetail = "Some tasks are waiting for disk reads or writes.";
  const line = (text: string) => <span class="text-foreground">{text}</span>;
  return (
    <section class={SECTION} aria-label="Machine load">
      <div class="grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label="CPU"
          fill={cpu()}
          tone={toneOf(pressure()?.cpu)}
          value={cpu() === null ? "Unavailable" : `${cpu()}%`}
          tip={line(
            toneOf(pressure()?.cpu) !== null
              ? "Some tasks are waiting for a free CPU."
              : `${props.sample.cpuCount} ${props.sample.cpuCount === 1 ? "CPU" : "CPUs"}`,
          )}
        />
        <UsageRow
          label="Memory"
          fill={total() > 0 ? percentOf(usedMemory() / total()) : null}
          tone={toneOf(pressure()?.memory)}
          value={`${formatBytes(usedMemory())} / ${formatBytes(total())}`}
          tip={line(
            toneOf(pressure()?.memory) !== null
              ? "Agents keep waiting while the system frees up memory."
              : `${formatBytes(props.sample.availableMemoryBytes)} available`,
          )}
        />
        <Show when={storage()}>
          {(held) => (
            <UsageRow
              label="Disk"
              fill={held().primary.usedPercent}
              tone={toneOf(pressure()?.disk)}
              value={`${formatBytes(held().primary.usedBytes)} / ${formatBytes(held().primary.totalBytes)}`}
              ariaValue={`${formatBytes(held().primary.usedBytes)} of ${formatBytes(held().primary.totalBytes)} used, ${formatBytes(held().primary.freeBytes)} free`}
              tip={
                <DiskTip
                  storage={held()}
                  pressure={pressure()?.disk}
                  pressureFreeBytes={pressure()?.diskFreeBytes}
                />
              }
            />
          )}
        </Show>
        <Show when={ioTone()}>
          {(tone) => (
            <UsageRow
              label="Disk I/O"
              fill={null}
              tone={tone()}
              value={tone() === "error" ? "High wait time" : "Elevated wait time"}
              description={ioDetail}
              tip={ioDetail}
            />
          )}
        </Show>
      </div>
    </section>
  );
}

/** CPU, memory and disk on the server's machine, coloured by whether work there stalls. */
export function MachineLoadSection() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const load = useProvider(MachineLoad, () => ({
    EnvironmentId: environmentState().EnvironmentId,
  }));
  const loadState = useEntity(load);
  const dispatch = useDispatch();
  onSettled(() => void dispatch(followMachine, load));
  const samples = useResource(() => loadState(), "Details/MachineLoad");
  const sample = () =>
    rowConnection(samples.status()) === "connected" ? (samples.value() ?? null) : null;
  return <Show when={sample()}>{(held) => <MachineLoadRows sample={held()} />}</Show>;
}

const STEP_STATUS: Record<IChecklistStep["status"], string> = {
  pending: "Pending",
  running: "Running",
  completed: "Completed",
};
const STEP_ICON: Record<IChecklistStep["status"], string> = {
  pending: "text-muted-foreground/40",
  running: "text-primary",
  completed: "text-success",
};
const STEP_TEXT: Record<IChecklistStep["status"], string> = {
  pending: "text-muted-foreground",
  running: "text-foreground/90",
  completed: "text-muted-foreground/60",
};

// Follows ThreadDetailsTasks in apps/web/src/components/chat/ThreadDetailsTasks.tsx.
/** The agent's latest to-do list. Folded, or in a short card, it keeps only the current step. */
export function TasksSection(props: {
  steps: readonly IChecklistStep[];
  density: IDetailsDensity;
}) {
  const [expanded, setExpanded] = createSignal(false);
  const done = () => props.steps.filter((step) => step.status === "completed").length;
  const current = () =>
    props.steps.find((step) => step.status === "running") ??
    props.steps.find((step) => step.status === "pending");
  const shown = () => {
    if (expanded()) return props.steps;
    const step = current();
    return step === undefined ? [] : [step];
  };
  const count = () => (
    <span
      class={`text-2xs font-medium tabular-nums ${done() === props.steps.length ? "text-success-foreground" : "text-muted-foreground"}`}
    >
      {done()}/{props.steps.length}
    </span>
  );
  return (
    <section class={SECTION} aria-label="Tasks">
      <Show
        when={props.density === "full"}
        fallback={
          <div class="flex h-6 min-w-0 items-center gap-2 px-2.5 text-xs">
            <span class="shrink-0 text-muted-foreground">Tasks</span>
            <span class="min-w-0 flex-1 truncate text-left text-foreground/80" dir="auto">
              {current()?.text ?? "All done"}
            </span>
            {count()}
          </div>
        }
      >
        <h3 class={`${SUB_HEADING} justify-between gap-2`}>
          Tasks
          <Button
            variant="ghost-muted"
            size="micro"
            aria-expanded={expanded() ? "true" : "false"}
            aria-label={`${expanded() ? "Collapse" : "Expand"} tasks, ${done()} of ${props.steps.length} completed`}
            onClick={() => setExpanded(!expanded())}
          >
            {count()}
            <ChevronDown
              class={`size-3 shrink-0 transition-transform ${expanded() ? "" : "-rotate-90"}`}
            />
          </Button>
        </h3>
        <ul
          class="relative m-0 flex max-h-48 list-none flex-col overflow-y-auto p-0 text-xs"
          data-details-grows
        >
          <Show when={shown().length === 0}>
            <li class="px-2.5 py-1 text-muted-foreground/60">All done</li>
          </Show>
          <For each={shown()} keyed={(step) => step.id}>
            {(step) => (
              <li class="flex min-w-0 items-start gap-2 px-2.5 py-1">
                <span
                  aria-hidden="true"
                  class={`flex h-4 shrink-0 items-center [&>svg]:size-3.5 ${STEP_ICON[step().status]}`}
                >
                  <Show
                    when={step().status === "completed"}
                    fallback={
                      <Show when={step().status === "running"} fallback={<Circle />}>
                        <CircleDot />
                      </Show>
                    }
                  >
                    <Check />
                  </Show>
                </span>
                <span class={`min-w-0 flex-1 wrap-anywhere ${STEP_TEXT[step().status]}`}>
                  <span class="sr-only">{STEP_STATUS[step().status]}: </span>
                  {step().text}
                </span>
                <Show when={step().durationMs !== undefined}>
                  <span class="shrink-0 text-3xs/4 text-muted-foreground/50 tabular-nums">
                    {formatDuration(step().durationMs ?? 0)}
                  </span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

// Follows AccountChip in apps/web/src/components/usage/UsageLimitsPooled.tsx.
function AccountChip(props: { email: string }) {
  const hue = () => {
    let hash = 0;
    for (let index = 0; index < props.email.length; index += 1)
      hash = (hash * 31 + props.email.charCodeAt(index)) | 0;
    return Math.abs(hash) % 360;
  };
  return (
    <span
      class="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{
        "background-color": `oklch(0.85 0.08 ${hue()})`,
        color: `oklch(0.35 0.1 ${hue()})`,
      }}
    >
      {accountInitials(props.email)}
    </span>
  );
}

const LIMIT_FILL: Record<NonNullable<IUsageTone>, string> = {
  error: "bg-error/15",
  warning: "bg-warning/15",
};
const limitValue = (tone: IUsageTone) => (tone === null ? "text-foreground" : VALUE[tone]);

// Follows LimitRow in ThreadDetailsUsage.tsx.
function LimitRow(props: {
  row: ILimitRow;
  accountLabel: string | undefined;
  now: number;
  showUsed: boolean;
}) {
  const environment = useProvider(Environment);
  const format = useSelect(timestampFormat, environment);
  const openLimits = useOpenLimits();
  const reading = () => props.row.Reading;
  const copy = createMemo(() =>
    limitCopy(props.row, props.accountLabel, props.now, props.showUsed, format()),
  );
  const tick = () => {
    const left = reading().TimeLeft;
    return left === null ? null : usageLimitDisplayPercent(left, props.showUsed);
  };
  const label = () => reading().Window.label;
  const wide = () => props.row.Member !== null || label().length > 9 || label().includes("·");
  const Tip = () => (
    <div class={`${TIP} text-muted-foreground`}>
      <span class="text-foreground">{copy().Title}</span>
      <For each={copy().Details}>{(detail) => <span>{detail}</span>}</For>
      <span>Open usage</span>
    </div>
  );
  return (
    <button
      type="button"
      ref={hoverCard(Tip, {})}
      class={`relative isolate flex min-h-8 min-w-[min(7rem,100%)] grow cursor-pointer items-center justify-between gap-1 rounded-md border-0 bg-transparent px-2 py-1 text-left text-foreground/80 outline-none hover:bg-black/[0.035] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-black/[0.06] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] ${wide() ? "basis-full" : "basis-[45%]"}`}
      aria-label={copy().Label}
      data-tip=""
      data-tip-variant="default"
      data-tip-side="left"
      data-tip-offset={TIP_OFFSET}
      onClick={openLimits}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit] bg-foreground/[0.035] dark:bg-foreground/[0.055]"
      >
        <span
          class={`absolute inset-y-0 start-0 ${reading().Tone === null ? "bg-foreground/10" : LIMIT_FILL[reading().Tone!]}`}
          style={{ width: `${reading().Displayed}%` }}
        />
        <Show when={tick() !== null}>
          <span
            class="absolute inset-y-0 w-px border-y-5 border-foreground/50"
            style={{ "inset-inline-start": `clamp(3px, ${tick()}%, calc(100% - 4px))` }}
          />
        </Show>
      </span>
      <span class="flex min-w-0 items-center gap-1.5 wrap-anywhere">
        {label()}
        <Show
          when={copy().Email}
          fallback={
            <Show when={copy().Name}>
              {(name) => <span class="truncate text-muted-foreground">{name()}</span>}
            </Show>
          }
        >
          {(email) => <AccountChip email={email()} />}
        </Show>
      </span>
      <span
        class={`inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums ${limitValue(reading().Tone)} ${reading().Tone === null ? "" : "light:brightness-85"}`}
      >
        <Show when={reading().Ahead}>
          <TrendingUp class="size-3" />
        </Show>
        {reading().Displayed}%
      </span>
    </button>
  );
}

function LimitGroup(props: {
  group: ILimitGroup;
  label: string;
  folded: boolean;
  onFold: (folded: boolean) => void;
  now: number;
  showUsed: boolean;
}) {
  const weekly = () => props.group.Weekly;
  return (
    <Collapsible
      open={!props.folded}
      onOpenChange={(open) => props.onFold(!open)}
      class="col-span-3 min-w-0"
    >
      <CollapsibleTrigger class={ROW}>
        <ProviderIcon driver={props.group.Driver} />
        <span class="flex min-w-0 items-baseline gap-1.5">
          <span class="truncate">{props.label}</span>
          <Show when={props.folded && weekly()}>
            {(held) => (
              <span class="truncate text-xs font-normal text-muted-foreground">
                {held().Window.label}
              </span>
            )}
          </Show>
          <Show
            when={props.group.AccountLabel}
            fallback={
              <Show when={!props.folded && props.group.Accounts > 1}>
                <span class="truncate text-xs font-normal text-muted-foreground">
                  {props.group.Accounts} accounts
                </span>
              </Show>
            }
          >
            {(account) => (
              <span class="truncate text-xs font-normal text-muted-foreground">{account()}</span>
            )}
          </Show>
        </span>
        <span class="ms-auto flex shrink-0 items-center gap-2">
          <Show when={props.folded}>
            <span
              class={`flex items-center text-xs tabular-nums ${weekly() === null ? "gap-3" : "gap-1.5"}`}
            >
              <For each={props.group.Summary}>
                {(limit) => (
                  <span class={limitValue(limit.Reading.Tone)}>
                    <Show when={weekly() === null}>
                      <span class="sr-only">{limit.Reading.Window.label} </span>
                    </Show>
                    {limit.Reading.Displayed}%
                  </span>
                )}
              </For>
              <Show when={props.group.Overflow > 0}>
                <span class="text-muted-foreground">+{props.group.Overflow}</span>
              </Show>
            </span>
            <span class="sr-only">{props.showUsed ? "Used" : "Left"}</span>
          </Show>
          <ChevronDown
            class={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${props.folded ? "-rotate-90" : ""}`}
          />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div class="mx-px flex flex-wrap gap-x-3 gap-y-1 px-2.5 pt-0.5">
          <For each={props.group.Rows} keyed={(row) => row.Key}>
            {(row) => (
              <LimitRow
                row={row()}
                accountLabel={props.group.AccountLabel}
                now={props.now}
                showUsed={props.showUsed}
              />
            )}
          </For>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Limits that need T3 to read the agent's sign-in, which hasn't been allowed yet. */
function UsageAccessRow(props: { request: IUsageAccessAgent }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const [asking, setAsking] = createSignal(false);
  return (
    <>
      <div class="col-span-3 grid h-6 grid-cols-subgrid items-center px-2.5">
        <span class="text-muted-foreground">Limits</span>
        <span class="col-span-2 text-end">
          <Show
            when={sessionGrantsScope(environmentState().Session, AuthProvidersManageScope)}
            fallback={<span class="text-muted-foreground">Unavailable</span>}
          >
            <Button size="micro" variant="outline" onClick={() => setAsking(true)}>
              Set up
            </Button>
          </Show>
        </span>
      </div>
      <Presence when={asking()}>
        {() => (
          <Dialog onClose={() => setAsking(false)}>
            <DialogPopup size="md">
              <DialogPanel>
                <UsageAccessQuestion
                  requests={[props.request]}
                  onAnswered={() => setAsking(false)}
                />
              </DialogPanel>
            </DialogPopup>
          </Dialog>
        )}
      </Presence>
    </>
  );
}

// Follows ThreadDetailsUsage in ThreadDetailsUsage.tsx.
/** What the thread's provider has left of its limits. */
export function LimitsSection() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const selection = useSelect(effectiveModel, session);
  const now = useSelect(minute, environment);
  const dispatch = useDispatch();
  const openLimits = useOpenLimits();
  const config = () => environmentState().Replica.Config;
  const providers = () => (config()?.providers ?? []) as readonly ServerProvider[];
  const instanceId = () => selection()?.instanceId ?? null;
  const provider = () => providers().find((entry) => entry.instanceId === instanceId());
  const showUsed = () => environmentState().Local.ClientSettings?.usageLimitsShowUsed ?? false;
  const limits = createMemo(() =>
    limitGroups(
      {
        InstanceId: instanceId(),
        Model: selection()?.model ?? null,
        Providers: providers(),
        Sources: (config()?.usageLimitSources ?? []) as UsageLimitSourceSnapshots,
        Now: now(),
      },
      showUsed(),
    ),
  );
  const label = (group: ILimitGroup) => {
    const own = provider();
    const named = group.Driver === own?.driver && !group.Pooled ? own?.displayName?.trim() : "";
    if (named) return named;
    return group.Driver === undefined
      ? "Usage limits"
      : (LIMIT_DRIVER_LABELS[group.Driver] ?? group.Driver);
  };
  const foldKey = (group: ILimitGroup) => JSON.stringify([instanceId(), group.Key]);
  const held = () => environmentState().Local.Preferences.FoldedLimits;
  const fold = (group: ILimitGroup, folded: boolean) =>
    void dispatch(setPreferences, environment, {
      FoldedLimits: { ...held(), [foldKey(group)]: folded },
    });
  return (
    <Show when={limits()}>
      {(shown) => (
        <section class={SECTION} aria-label="Usage limits">
          <div class={`${GRID} gap-y-1`} data-tip-anchor>
            <Show
              when={shown().NeedsAccess && provider()}
              fallback={
                <Show when={shown().Notice}>
                  {(notice) => (
                    <UsageRow
                      label="Limits"
                      fill={null}
                      tone={null}
                      value="Unavailable"
                      description={notice()}
                      tip={<span class="text-foreground">{notice()}</span>}
                      onClick={openLimits}
                    />
                  )}
                </Show>
              }
            >
              {(asked) => (
                <UsageAccessRow
                  request={{ instanceId: asked().instanceId, driver: asked().driver }}
                />
              )}
            </Show>
            <For each={shown().Groups} keyed={(group) => group.Key}>
              {(group) => (
                <LimitGroup
                  group={group()}
                  label={label(group())}
                  folded={held()[foldKey(group())] ?? group().Weekly !== null}
                  onFold={(folded) => fold(group(), folded)}
                  now={now()}
                  showUsed={showUsed()}
                />
              )}
            </For>
          </div>
        </section>
      )}
    </Show>
  );
}
