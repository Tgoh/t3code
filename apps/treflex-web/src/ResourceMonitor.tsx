// Follows apps/web/src/components/settings/ResourceTelemetryDiagnostics.tsx.
import type { JSX } from "@solidjs/web";
import type {
  BackgroundBooleanState,
  ResourceAttributionEntry,
  ResourceTelemetryAggregate,
  ResourceTelemetryHistoryBucket,
  ResourceTelemetryProcess,
  ResourceTelemetryProcessCategory,
  ResourceTelemetryProcessSummary,
  ResourceTelemetrySnapshot,
  ResourceTelemetrySourceHealth,
  ResourceTelemetrySourceStatus,
  ServerProcessSignal,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useResource } from "treflex-solid";

import {
  Failure,
  type IColumn,
  type ITone,
  LastRead,
  NUMBER_CELL,
  ProcessName,
  ProcessTable,
  RefreshButton,
  SignalButtons,
  toggled,
  toneClass,
  WindowSelector,
} from "./DiagnosticsParts";
import DiagnosticsPage, {
  chooseTimelineWindow,
  type ISignaledProcess,
  retryMonitor,
  TIMELINE_WINDOWS,
} from "./DiagnosticsPage";
import {
  barHeight,
  canSignal,
  categoryLabel,
  formatCpuPercent,
  formatCpuTime,
  formatDurationMicros,
  formatDurationSeconds,
  identityKey,
  ioSemanticsLabel,
  monitorNeedsRetry,
  processName,
  samplingStatus,
  visibleMonitored,
} from "./diagnosticsFormat";
import { Activity, Battery, Cpu, Database, Gauge, HardDrive, MemoryStick } from "./icons";
import { formatBytes, formatFixed } from "./MachineLoad";
import { SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { RefreshIcon } from "./ui/RefreshIcon";

const formatRate = (value: number) => `${formatBytes(value)}/s`;
const counted = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

const CLIPPED = "overflow-hidden rounded-[inherit]";
const EYEBROW = "text-3xs font-semibold uppercase tracking-widest";
const SECTION_ICON = "size-4 text-muted-foreground";
const HEADER_NOTE = "text-3xs text-muted-foreground/55";
const MUTED_NUMBER = `${NUMBER_CELL} text-muted-foreground`;

export function ResourceMonitor(props: {
  allowed: boolean;
  onSignal: (process: ISignaledProcess, signal: ServerProcessSignal) => void;
}) {
  const pageState = useEntity(useProvider(DiagnosticsPage));
  const monitor = useResource(() => pageState(), "Diagnostics/Monitor");
  const snapshot = () => monitor.value()?.Data ?? null;
  const failure = () => monitor.value()?.Error ?? null;
  return (
    <>
      <FootprintSection
        snapshot={snapshot()}
        failure={failure()}
        pending={monitor.value()?.Pending ?? true}
      />
      <HostSection snapshot={snapshot()} failure={failure()} allowed={props.allowed} />
      <TimelineSection />
      <SettingsSection
        title="Live process tree"
        icon={<Cpu class={SECTION_ICON} />}
        action={
          <Show when={snapshot()}>
            <span class={HEADER_NOTE}>
              Identity: <span class="font-mono">PID + start time</span>
            </span>
          </Show>
        }
      >
        <div class={CLIPPED}>
          <ProcessTree
            processes={snapshot()?.processes ?? []}
            allowed={props.allowed}
            onSignal={props.onSignal}
          />
        </div>
      </SettingsSection>
      <SettingsSection
        title="Instrumented application I/O"
        icon={<Database class={SECTION_ICON} />}
        action={<span class={HEADER_NOTE}>Logical bytes by operation</span>}
      >
        <div class={CLIPPED}>
          <div class="bg-muted/15 px-4 py-3 text-2xs leading-relaxed text-muted-foreground sm:px-5">
            Native counters identify which process is reading or writing. These application-level
            counters identify known T3 operations so process spikes can be correlated with specific
            persistence and logging paths.
          </div>
          <AttributionTable entries={snapshot()?.attribution.entries ?? null} />
        </div>
      </SettingsSection>
    </>
  );
}

const statusTone = (status: ResourceTelemetrySourceStatus): ITone =>
  status === "healthy"
    ? "default"
    : status === "starting" || status === "degraded"
      ? "warning"
      : "danger";

const BADGES: Record<ITone | "neutral", { Badge: string; Dot: string }> = {
  neutral: {
    Badge: "border-border/70 bg-muted/45 text-muted-foreground",
    Dot: "bg-muted-foreground/55",
  },
  default: {
    Badge: "border-success/25 bg-success/10 text-success-foreground",
    Dot: "bg-success",
  },
  warning: {
    Badge: "border-warning/30 bg-warning/10 text-warning-foreground",
    Dot: "bg-warning",
  },
  danger: {
    Badge: "border-destructive/30 bg-destructive/10 text-destructive",
    Dot: "bg-destructive",
  },
};

function StatusBadge(props: { tone: ITone | "neutral"; label: string }) {
  return (
    <span
      class={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${EYEBROW} ${BADGES[props.tone].Badge}`}
    >
      <span class={`size-1.5 rounded-full ${BADGES[props.tone].Dot}`} />
      {props.label}
    </span>
  );
}

function FootprintSection(props: {
  snapshot: ResourceTelemetrySnapshot | null;
  failure: string | null;
  pending: boolean;
}) {
  const all = () => props.snapshot?.groups.allT3;
  const speedLimit = () =>
    props.snapshot === null ? null : Option.getOrNull(props.snapshot.speedLimitPercent);
  const writeTone = (): ITone => {
    const rate = all()?.ioWriteBytesPerSecond ?? 0;
    return rate >= 10 * 1_024 ** 2 ? "danger" : rate >= 1_024 ** 2 ? "warning" : "default";
  };
  return (
    <SettingsSection
      title="Resource monitor"
      icon={<Activity class={SECTION_ICON} />}
      action={
        <div class="flex items-center gap-2">
          <Show when={props.snapshot}>
            {(held) => (
              <StatusBadge
                tone={statusTone(held().health.native.status)}
                label={`Native ${held().health.native.status}`}
              />
            )}
          </Show>
          <LastRead at={props.snapshot?.readAt} verb="Updated" waiting="Waiting for sample" />
          <RefreshButton
            read="Diagnostics/Monitor"
            label="Refresh telemetry snapshot"
            pending={props.pending}
            micro
          />
        </div>
      }
    >
      <div class={CLIPPED}>
        <div class="flex flex-col gap-3 border-b border-border/60 bg-linear-to-r from-muted/45 via-muted/20 to-transparent px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <div class={`${EYEBROW} text-muted-foreground/70`}>T3 system footprint</div>
            <p class="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
              Live native counters for the server, providers, terminals, desktop processes, and the
              monitor itself.
            </p>
          </div>
          <div class="flex items-center gap-2 text-3xs text-muted-foreground/65">
            <span
              class={`size-1.5 rounded-full ${
                (props.snapshot?.sampleIntervalMs ?? 0) > 0
                  ? "bg-success"
                  : "bg-muted-foreground/55"
              }`}
            />
            {props.snapshot === null
              ? "Sampling every ..."
              : samplingStatus(props.snapshot.sampleIntervalMs)}
          </div>
        </div>
        <div class="grid grid-cols-1 *:border-border/55 *:not-first:border-t sm:grid-cols-2 sm:*:nth-[-n+2]:border-t-0 sm:*:even:border-s lg:grid-cols-3 lg:*:nth-[-n+3]:border-t-0 lg:*:border-s lg:*:nth-[3n+1]:border-s-0">
          <IconStat
            icon={<Cpu class="size-3.5" />}
            label="Current CPU"
            of={all()}
            value={(held) => formatCpuPercent(held.currentCpuPercent)}
            detail={(held) => `${formatCpuTime(held.cpuTimeMs / 1_000)} observed CPU time`}
          />
          <IconStat
            icon={<MemoryStick class="size-3.5" />}
            label="Resident memory"
            of={all()}
            value={(held) => formatBytes(held.currentRssBytes)}
            detail={(held) => `${formatBytes(held.peakRssBytes)} combined process peaks`}
          />
          <IconStat
            icon={<Activity class="size-3.5" />}
            label="Process count"
            of={all()}
            value={(held) => String(held.processCount)}
            detail={(held) =>
              `${counted(held.processStarts, "start", "starts")} · ${counted(held.processExits, "exit", "exits")}`
            }
          />
          <IconStat
            icon={<HardDrive class="size-3.5" />}
            label="Read throughput"
            of={all()}
            value={(held) => formatRate(held.ioReadBytesPerSecond)}
            detail={(held) => `${formatBytes(held.ioReadBytes)} observed`}
          />
          <IconStat
            icon={<Database class="size-3.5" />}
            label="Write throughput"
            of={all()}
            value={(held) => formatRate(held.ioWriteBytesPerSecond)}
            detail={(held) => `${formatBytes(held.ioWriteBytes)} observed`}
            tone={writeTone()}
          />
          <IconStat
            icon={<Gauge class="size-3.5" />}
            label="CPU speed limit"
            of={props.snapshot ?? undefined}
            value={() => (speedLimit() === null ? "Unknown" : `${formatFixed(speedLimit()!, 0)}%`)}
            detail={(held) => `${held.power.thermalState} thermal state`}
            tone={(speedLimit() ?? 100) < 80 ? "warning" : "default"}
          />
        </div>
        <Show when={props.failure}>
          <div class="border-t border-destructive/20 bg-destructive/5 px-4 py-3 text-xs sm:px-5">
            <Failure message={props.failure} />
          </div>
        </Show>
        <Show when={props.snapshot?.groups}>
          {(groups) => (
            <div class="grid border-t border-border/60 bg-muted/10 md:grid-cols-3">
              <AggregateCard
                label="Backend + agents"
                accent="bg-success/80"
                aggregate={groups().backend}
              />
              <AggregateCard label="Desktop" accent="bg-info/80" aggregate={groups().electron} />
              <AggregateCard
                label="Monitor overhead"
                accent="bg-warning/80"
                aggregate={groups().monitor}
              />
            </div>
          )}
        </Show>
      </div>
    </SettingsSection>
  );
}

function IconStat<T extends object>(props: {
  icon: JSX.Element;
  label: string;
  of: T | undefined;
  value: (held: T) => string;
  detail: (held: T) => string;
  tone?: ITone;
}) {
  return (
    <div class="group min-w-0 px-4 py-4 sm:px-5">
      <div class={`flex items-center gap-2 ${EYEBROW} text-muted-foreground/70`}>
        <span class="text-muted-foreground/55 transition-colors group-hover:text-foreground/65">
          {props.icon}
        </span>
        <span class="min-w-0 break-words">{props.label}</span>
      </div>
      <div
        class={`mt-2.5 truncate font-mono text-2xl font-semibold tracking-tighter tabular-nums ${toneClass(props.tone)}`}
      >
        {props.of === undefined ? "..." : props.value(props.of)}
      </div>
      <Show when={props.of}>
        {(held) => (
          <div class="mt-1.5 truncate text-3xs text-muted-foreground/60">
            {props.detail(held() as T)}
          </div>
        )}
      </Show>
    </div>
  );
}

function AggregateCard(props: {
  label: string;
  accent: string;
  aggregate: ResourceTelemetryAggregate;
}) {
  return (
    <div class="relative overflow-hidden border-t border-border/60 px-4 py-4 first:border-t-0 md:border-t-0 md:border-l md:first:border-l-0 sm:px-5">
      <span class={`absolute inset-x-5 top-0 h-0.5 rounded-full opacity-75 ${props.accent}`} />
      <div class="flex items-center justify-between gap-3">
        <div class={`${EYEBROW} text-muted-foreground/75`}>{props.label}</div>
        <div class="rounded-md bg-muted/55 px-1.5 py-0.5 font-mono text-3xs tabular-nums text-muted-foreground/70">
          {counted(props.aggregate.processCount, "process", "processes")}
        </div>
      </div>
      <div class="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2.5">
        <Metric label="CPU" value={formatCpuPercent(props.aggregate.currentCpuPercent)} />
        <Metric label="Memory" value={formatBytes(props.aggregate.currentRssBytes)} />
        <Metric label="Read" value={formatRate(props.aggregate.ioReadBytesPerSecond)} />
        <Metric label="Write" value={formatRate(props.aggregate.ioWriteBytesPerSecond)} />
      </div>
    </div>
  );
}

function Metric(props: { label: string; value: string }) {
  return (
    <div class="min-w-0">
      <div class={`${EYEBROW} text-muted-foreground/45`}>{props.label}</div>
      <div class="truncate font-mono text-xs font-medium tabular-nums text-foreground/90">
        {props.value}
      </div>
    </div>
  );
}

const PANEL_ICON = "flex size-6 items-center justify-center rounded-md bg-muted/60";
const PANEL_TITLE = `mb-3 flex items-center gap-2 ${EYEBROW} text-muted-foreground/70`;

function HostSection(props: {
  snapshot: ResourceTelemetrySnapshot | null;
  failure: string | null;
  allowed: boolean;
}) {
  const page = useProvider(DiagnosticsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const retrying = useInFlight(retryMonitor, () => pageState());
  const power = () => {
    const held = props.snapshot?.power;
    return held !== undefined &&
      (held.onBattery !== "unknown" ||
        held.lowPowerMode !== "unknown" ||
        held.idle !== "unknown" ||
        held.locked !== "unknown" ||
        held.thermalState !== "unknown")
      ? held
      : null;
  };
  return (
    <SettingsSection
      title="Host & collection"
      icon={<Gauge class={SECTION_ICON} />}
      action={
        <Show when={monitorNeedsRetry(props.snapshot?.health.native.status ?? null, props.failure)}>
          <Button
            size="xs"
            variant="outline"
            disabled={retrying() || !props.allowed}
            onClick={() => void dispatch(retryMonitor, page)}
          >
            <RefreshIcon size="xs" refreshing={retrying()} />
            Retry monitor
          </Button>
        </Show>
      }
    >
      <div class={`grid md:grid-cols-2 md:divide-x md:divide-border/60 ${CLIPPED}`}>
        <div class="px-4 py-4 sm:px-5">
          <div class={PANEL_TITLE}>
            <span class={PANEL_ICON}>
              <Battery class="size-3.5" />
            </span>
            Host state
          </div>
          <Show
            when={power()}
            fallback={
              <div class="rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-5">
                <div class="text-sm font-medium text-foreground">
                  Desktop host signals not connected
                </div>
                <p class="mt-1.5 max-w-sm text-2xs leading-relaxed text-muted-foreground/70">
                  Power, idle, lock, and thermal state are supplied by the desktop host. Process
                  telemetry remains fully active in this browser session.
                </p>
              </div>
            }
          >
            {(held) => (
              <>
                <Detail
                  label="Power source"
                  value={stateLabel(held().onBattery, "Battery", "External power")}
                />
                <Detail
                  label="Low power mode"
                  value={stateLabel(held().lowPowerMode, "Enabled", "Disabled")}
                />
                <Detail
                  label="Idle"
                  value={`${stateLabel(held().idle, "Idle", "Active")}${
                    held().idleSeconds === null ? "" : ` · ${Math.round(held().idleSeconds!)}s`
                  }`}
                />
                <Detail
                  label="Session"
                  value={
                    held().suspended ? "Suspended" : stateLabel(held().locked, "Locked", "Unlocked")
                  }
                />
                <Detail
                  label="Thermal"
                  value={held().thermalState}
                  tone={
                    held().thermalState === "serious" || held().thermalState === "critical"
                      ? "danger"
                      : undefined
                  }
                />
              </>
            )}
          </Show>
        </div>
        <div class="border-t border-border/60 px-4 py-4 md:border-t-0 sm:px-5">
          <div class={PANEL_TITLE}>
            <span class={PANEL_ICON}>
              <Gauge class="size-3.5" />
            </span>
            Collection health
          </div>
          <Show
            when={props.snapshot?.health}
            fallback={
              <div class="py-4 text-xs text-muted-foreground">Waiting for collector health.</div>
            }
          >
            {(health) => (
              <>
                <HealthSource label="Native process monitor" health={health().native} />
                <HealthSource label="Electron main process" health={health().desktop} />
                <Detail
                  label="Collection time"
                  value={formatDurationMicros(health().collectionDurationMicros)}
                />
                <Detail
                  label="Process scan"
                  value={`${health().retainedProcessCount}/${health().scannedProcessCount} retained`}
                />
                <Detail
                  label="Inaccessible"
                  value={String(health().inaccessibleProcessCount)}
                  tone={health().inaccessibleProcessCount > 0 ? "warning" : undefined}
                />
                <Detail
                  label="Sidecar"
                  value={
                    [
                      Option.getOrNull(health().sidecarVersion),
                      Option.getOrNull(Option.map(health().sidecarPid, (pid) => `PID ${pid}`)),
                    ]
                      .filter((part) => part !== null)
                      .join(" · ") || "Unavailable"
                  }
                />
                <Detail label="Restarts" value={String(health().restartCount)} />
              </>
            )}
          </Show>
        </div>
      </div>
    </SettingsSection>
  );
}

const stateLabel = (value: BackgroundBooleanState, yes: string, no: string) =>
  value === "true" ? yes : value === "false" ? no : "Unknown";

function Detail(props: { label: string; value: string; tone?: ITone | undefined }) {
  return (
    <div class="flex items-center justify-between gap-4 border-t border-border/50 py-2.5 first:border-t-0">
      <span class="text-2xs text-muted-foreground/75">{props.label}</span>
      <span
        class={`min-w-0 truncate text-right font-mono text-2xs tabular-nums ${
          props.tone === undefined ? "text-foreground/85" : toneClass(props.tone)
        }`}
      >
        {props.value}
      </span>
    </div>
  );
}

function HealthSource(props: { label: string; health: ResourceTelemetrySourceHealth }) {
  const error = () => Option.getOrNull(props.health.lastError);
  const desktopOnly = () =>
    props.health.status === "unavailable" && error()?.includes("'web' mode") === true;
  return (
    <div class="flex items-start justify-between gap-4 border-t border-border/50 py-3 first:border-t-0">
      <div class="min-w-0">
        <div class="text-sm font-medium text-foreground">{props.label}</div>
        <div class="mt-1 text-2xs leading-relaxed text-muted-foreground/65">
          {desktopOnly()
            ? "Available when this page runs inside the desktop app."
            : (error() ?? "No reported errors")}
        </div>
      </div>
      <StatusBadge
        tone={desktopOnly() ? "neutral" : statusTone(props.health.status)}
        label={desktopOnly() ? "Desktop only" : props.health.status}
      />
    </div>
  );
}

function TimelineSection() {
  const page = useProvider(DiagnosticsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const timeline = useResource(() => pageState(), "Diagnostics/Timeline");
  const history = () => timeline.value()?.Data ?? null;
  return (
    <SettingsSection
      title="Resource timeline"
      icon={<HardDrive class={SECTION_ICON} />}
      action={
        <div class="flex items-center gap-2">
          <WindowSelector
            label="Resource history period"
            windows={TIMELINE_WINDOWS}
            value={pageState().TimelineWindowMs}
            onSelect={(windowMs) => void dispatch(chooseTimelineWindow, page, windowMs)}
          />
          <RefreshButton
            read="Diagnostics/Timeline"
            label="Refresh resource history"
            pending={timeline.value()?.Pending ?? true}
            micro
          />
        </div>
      }
    >
      <div class={CLIPPED}>
        <Show when={timeline.value()?.Error}>
          {(message) => (
            <div class="border-b border-destructive/20 bg-destructive/5 px-4 py-3 text-xs sm:px-5">
              <Failure message={message()} />
            </div>
          )}
        </Show>
        <TimelineChart buckets={history()?.buckets ?? []} />
        <HistoryTable processes={history()?.topProcesses ?? null} />
      </div>
    </SettingsSection>
  );
}

function TimelineChart(props: { buckets: readonly ResourceTelemetryHistoryBucket[] }) {
  const maxCpu = () => Math.max(1, ...props.buckets.map((bucket) => bucket.avgCpuPercent));
  const maxIo = () =>
    Math.max(1, ...props.buckets.map((bucket) => bucket.ioReadBytes + bucket.ioWriteBytes));
  return (
    <div class="border-t border-border/60 px-4 py-4 sm:px-5">
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-3xs text-muted-foreground/65">
        <span class="inline-flex items-center gap-1.5">
          <span class="h-1.5 w-3 rounded-full bg-foreground/70" /> CPU average
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-1.5 w-3 rounded-full bg-info/70" /> I/O reads
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-1.5 w-3 rounded-full bg-warning/80" /> I/O writes
        </span>
      </div>
      <div class="flex h-32 items-end gap-1 overflow-hidden rounded-lg border border-border/40 bg-muted/8 px-2 pt-3 pb-2">
        <For each={props.buckets} keyed={(bucket) => DateTime.toEpochMillis(bucket.startedAt)}>
          {(bucket) => (
            <div
              class="grid h-full min-w-1 flex-1 grid-cols-3 items-end gap-px"
              data-tip={[
                `CPU avg ${formatCpuPercent(bucket().avgCpuPercent)}`,
                `CPU peak ${formatCpuPercent(bucket().maxCpuPercent)}`,
                `Read ${formatBytes(bucket().ioReadBytes)}`,
                `Write ${formatBytes(bucket().ioWriteBytes)}`,
              ].join(" · ")}
            >
              <span
                class="block rounded-t-sm bg-foreground/65"
                style={{ height: `${barHeight(bucket().avgCpuPercent, maxCpu(), 2)}%` }}
              />
              <span
                class="block rounded-t-sm bg-info/70"
                style={{ height: `${barHeight(bucket().ioReadBytes, maxIo(), 1)}%` }}
              />
              <span
                class="block rounded-t-sm bg-warning/80"
                style={{ height: `${barHeight(bucket().ioWriteBytes, maxIo(), 1)}%` }}
              />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

const HISTORY_COLUMNS: readonly IColumn[] = [
  { Title: "Process", Width: "w-[24%]" },
  { Title: "Category", Width: "w-[11%]" },
  { Title: "CPU Time", Width: "w-[10%]", Right: true },
  { Title: "Peak CPU", Width: "w-[10%]", Right: true },
  { Title: "Peak Mem", Width: "w-[11%]", Right: true },
  { Title: "Read", Width: "w-[11%]", Right: true },
  { Title: "Write", Width: "w-[11%]", Right: true },
  { Title: "Samples", Width: "w-[7%]", Right: true },
  { Title: "PID", Width: "w-[5%]", Right: true },
];

function HistoryTable(props: { processes: readonly ResourceTelemetryProcessSummary[] | null }) {
  return (
    <ProcessTable
      columns={HISTORY_COLUMNS}
      maxHeight="max-h-[28rem]"
      minWidth="min-w-[1020px]"
      small
      empty={props.processes?.length === 0 ? "No retained process samples in this window." : null}
    >
      <For each={props.processes ?? []} keyed={identityKey}>
        {(process) => (
          <tr class="hover:bg-muted/20">
            <td class="px-4 py-2 sm:pl-5">
              <span
                dir="ltr"
                class="block truncate font-medium text-foreground"
                data-tip={process().command || process().name}
                data-tip-variant="code"
              >
                {process().name || process().command}
              </span>
            </td>
            <td class="truncate px-3 py-2 text-2xs text-muted-foreground">
              {categoryLabel(process().category)}
            </td>
            <td class={NUMBER_CELL}>{formatCpuTime(process().cpuTimeMs / 1_000)}</td>
            <td class={NUMBER_CELL}>{formatCpuPercent(process().maxCpuPercent)}</td>
            <td class={NUMBER_CELL}>{formatBytes(process().peakRssBytes)}</td>
            <td class={`${NUMBER_CELL} text-info-foreground`}>
              {formatBytes(process().ioReadBytes)}
            </td>
            <td class={`${NUMBER_CELL} text-warning-foreground`}>
              {formatBytes(process().ioWriteBytes)}
            </td>
            <td class={MUTED_NUMBER}>{process().sampleCount}</td>
            <td class={`${MUTED_NUMBER} sm:pr-5`}>{process().identity.pid}</td>
          </tr>
        )}
      </For>
    </ProcessTable>
  );
}

const TREE_COLUMNS: readonly IColumn[] = [
  { Title: "Process", Width: "w-[20%]" },
  { Title: "Category", Width: "w-[10%]" },
  { Title: "CPU", Width: "w-[7%]", Right: true },
  { Title: "CPU Time", Width: "w-[8%]", Right: true },
  { Title: "Memory", Width: "w-[9%]", Right: true },
  { Title: "Read/s", Width: "w-[9%]", Right: true },
  { Title: "Write/s", Width: "w-[9%]", Right: true },
  { Title: "Read Total", Width: "w-[10%]", Right: true },
  { Title: "Write Total", Width: "w-[8%]", Right: true },
  { Title: "PID", Width: "w-[6%]", Right: true },
  { Title: "Kill", Width: "w-[4%]", Right: true },
];

function categoryDot(category: ResourceTelemetryProcessCategory): string {
  if (category === "resource-monitor") return "bg-warning";
  if (category.startsWith("electron-")) return "bg-info";
  return category === "server" ? "bg-violet-500" : "bg-success";
}

function ProcessTree(props: {
  processes: readonly ResourceTelemetryProcess[];
  allowed: boolean;
  onSignal: (process: ISignaledProcess, signal: ServerProcessSignal) => void;
}) {
  const [collapsed, setCollapsed] = createSignal<string[]>([]);
  return (
    <ProcessTable
      columns={TREE_COLUMNS}
      maxHeight="max-h-[min(68vh,48rem)]"
      minWidth="min-w-[1320px]"
      small
      empty={props.processes.length === 0 ? "Waiting for the native process monitor." : null}
    >
      <For each={visibleMonitored(props.processes, collapsed())} keyed={identityKey}>
        {(process) => (
          <tr class="hover:bg-muted/20">
            <td class="px-4 py-2 sm:pl-5">
              <ProcessName
                name={processName(process())}
                command={process().command || process().name}
                depth={Math.min(process().depth, 7)}
                dot={categoryDot(process().category)}
                fold={
                  process().childPids.length === 0
                    ? null
                    : {
                        Open: !collapsed().includes(identityKey(process())),
                        onToggle: () =>
                          setCollapsed((held) => toggled(held, identityKey(process()))),
                      }
                }
              />
            </td>
            <td class="truncate px-3 py-2 text-2xs text-muted-foreground">
              {categoryLabel(process().category)}
            </td>
            <td class={NUMBER_CELL}>{formatCpuPercent(process().cpuPercent)}</td>
            <td class={NUMBER_CELL}>{formatCpuTime(process().cpuTimeMs / 1_000)}</td>
            <td class={NUMBER_CELL}>{formatBytes(process().residentBytes)}</td>
            <td class={`${NUMBER_CELL} text-info-foreground`}>
              {formatRate(process().ioReadBytesPerSecond)}
            </td>
            <td class={`${NUMBER_CELL} text-warning-foreground`}>
              {formatRate(process().ioWriteBytesPerSecond)}
            </td>
            <td class={MUTED_NUMBER}>{formatBytes(process().ioReadBytes)}</td>
            <td class={MUTED_NUMBER}>
              <span data-tip={ioSemanticsLabel(process().ioSemantics)}>
                {formatBytes(process().ioWriteBytes)}
              </span>
            </td>
            <td class={MUTED_NUMBER}>{process().identity.pid}</td>
            <td class="px-2 py-2 text-right sm:pr-4">
              <Show
                when={canSignal(process().category)}
                fallback={<span class="text-3xs text-muted-foreground/35">-</span>}
              >
                <SignalButtons
                  process={{
                    Pid: process().identity.pid,
                    StartTimeMs: process().identity.startTimeMs,
                  }}
                  allowed={props.allowed}
                  onSignal={props.onSignal}
                />
              </Show>
            </td>
          </tr>
        )}
      </For>
    </ProcessTable>
  );
}

const IO_COLUMNS: readonly IColumn[] = [
  { Title: "Component", Width: "w-[22%]" },
  { Title: "Operation", Width: "w-[28%]" },
  { Title: "Logical Read", Width: "w-[14%]", Right: true },
  { Title: "Logical Write", Width: "w-[14%]", Right: true },
  { Title: "Count", Width: "w-[10%]", Right: true },
  { Title: "Time", Width: "w-[12%]", Right: true },
];

function AttributionTable(props: { entries: readonly ResourceAttributionEntry[] | null }) {
  return (
    <ProcessTable
      columns={IO_COLUMNS}
      maxHeight=""
      minWidth="min-w-[720px]"
      small
      empty={
        props.entries?.length === 0
          ? "No instrumented application I/O has been recorded yet."
          : null
      }
    >
      <For each={props.entries ?? []} keyed={(entry) => `${entry.component}:${entry.operation}`}>
        {(entry) => (
          <tr class="hover:bg-muted/20">
            <td class="truncate px-4 py-2 font-medium text-foreground sm:pl-5">
              {entry().component}
            </td>
            <td class="truncate px-3 py-2 text-muted-foreground">{entry().operation}</td>
            <td class={`${NUMBER_CELL} text-info-foreground`}>
              {formatBytes(entry().logicalReadBytes)}
            </td>
            <td class={`${NUMBER_CELL} text-warning-foreground`}>
              {formatBytes(entry().logicalWriteBytes)}
            </td>
            <td class={NUMBER_CELL}>{entry().count}</td>
            <td class={`${MUTED_NUMBER} sm:pr-5`}>
              {formatDurationSeconds(entry().durationMs / 1_000)}s
            </td>
          </tr>
        )}
      </For>
    </ProcessTable>
  );
}
