// Follows apps/web/src/components/settings/DiagnosticsSettings.tsx.
import {
  AuthDiagnosticsReadScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  type ServerProcessDiagnosticsEntry,
  type ServerProcessResourceHistoryBucket,
  type ServerProcessResourceHistorySummary,
  type ServerProcessSignal,
  type ServerTraceDiagnosticsResult,
  sessionGrantsScope,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useResource } from "treflex-solid";

import { copyText } from "./clipboard";
import {
  formatCpuPercent,
  formatCpuTime,
  formatDuration,
  processName,
  processType,
  shortProcessName,
  shortTraceId,
  visibleProcesses,
} from "./diagnosticsFormat";
import DiagnosticsPage, {
  chooseHistoryWindow,
  HISTORY_WINDOWS,
  type IDiagnosticsPage,
  type ISignaledProcess,
} from "./DiagnosticsPage";
import {
  Ago,
  createSignalling,
  ExpandableText,
  Failure,
  type IColumn,
  LastRead,
  NUMBER_CELL,
  ProcessName,
  ProcessTable,
  RefreshButton,
  SignalButtons,
  StatBlock,
  StatsGrid,
  toggled,
  TraceTable,
  WindowSelector,
} from "./DiagnosticsParts";
import Environment, { openInEditor } from "./Environment";
import { Copy, FolderOpen } from "./icons";
import { formatBytes } from "./MachineLoad";
import { ResourceMonitor } from "./ResourceMonitor";
import { SettingsSection } from "./SettingsView";
import { TelemetryExport } from "./TelemetryExport";
import { Button } from "./ui/Button";
import { toastManager } from "./ui/toastStore";

const count = (value: number | undefined) => (value === undefined ? "..." : value.toLocaleString());
const FAILURES = "space-y-2 border-t border-border/60 px-4 py-3 text-xs sm:px-5";
const HEADER = "flex items-center gap-1.5";

export function DiagnosticsSettings(props: { state: IDiagnosticsPage }) {
  const environmentState = useEntity(useProvider(Environment));
  return (
    <DiagnosticsPage value={props.state}>
      <Show
        when={sessionGrantsScope(environmentState().Session, AuthDiagnosticsReadScope)}
        fallback={
          <p class="text-sm text-muted-foreground">
            This connection does not have access to diagnostics and usage.
          </p>
        }
      >
        <Reads />
      </Show>
    </DiagnosticsPage>
  );
}

function Reads() {
  const environmentState = useEntity(useProvider(Environment));
  const allowed = () =>
    sessionGrantsScope(environmentState().Session, AuthEnvironmentMaintainScope);
  const { onSignal, Dialog } = createSignalling();
  return (
    <>
      <ResourceMonitor allowed={allowed()} onSignal={onSignal} />
      <LiveProcesses allowed={allowed()} onSignal={onSignal} />
      <ResourceHistory />
      <Traces />
      <TelemetryExport />
      <Dialog />
    </>
  );
}

const PROCESS_COLUMNS: readonly IColumn[] = [
  { Title: "Name", Width: "w-[24%]" },
  { Title: "CPU", Width: "w-[8%]", Right: true },
  { Title: "Memory", Width: "w-[10%]", Right: true },
  { Title: "Command", Width: "w-[33%]" },
  { Title: "PID", Width: "w-[8%]", Right: true },
  { Title: "Type", Width: "w-[11%]" },
  { Title: "Kill", Width: "w-[6%]", Right: true },
];

function LiveProcesses(props: {
  allowed: boolean;
  onSignal: (process: ISignaledProcess, signal: ServerProcessSignal) => void;
}) {
  const pageState = useEntity(useProvider(DiagnosticsPage));
  const read = useResource(() => pageState(), "Diagnostics/Processes");
  const data = () => read.value()?.Data ?? undefined;
  const pending = () => read.value()?.Pending ?? true;
  const [collapsed, setCollapsed] = createSignal<number[]>([]);
  const rows = (): readonly ServerProcessDiagnosticsEntry[] =>
    visibleProcesses(data()?.processes ?? [], collapsed());
  const problem = () => Option.getOrNull(data()?.error ?? Option.none())?.message;
  return (
    <SettingsSection
      title="Live Processes"
      action={
        <div class={HEADER}>
          <LastRead at={data()?.readAt} verb="Checked" waiting="Checking" />
          <RefreshButton
            read="Diagnostics/Processes"
            label="Refresh process diagnostics"
            pending={pending()}
          />
        </div>
      }
    >
      <StatsGrid>
        <StatBlock label="Child Processes" value={count(data()?.processCount)} />
        <StatBlock
          label="CPU"
          value={data() === undefined ? "..." : formatCpuPercent(data()!.totalCpuPercent)}
          tip="Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included."
        />
        <StatBlock
          label="Memory"
          value={data() === undefined ? "..." : formatBytes(data()!.totalRssBytes)}
          tip="Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included."
        />
        <StatBlock label="Server PID" value={String(data()?.serverPid ?? "...")} />
      </StatsGrid>
      <Show when={problem() ?? read.value()?.Error}>
        <div class={FAILURES}>
          <Failure message={problem()} />
          <Failure message={read.value()?.Error} />
        </div>
      </Show>
      <ProcessTable
        columns={PROCESS_COLUMNS}
        maxHeight="max-h-[min(64vh,44rem)]"
        minWidth="min-w-[1040px]"
        empty={
          rows().length > 0
            ? null
            : pending() && data() === undefined
              ? "Loading live processes..."
              : "No live descendant processes found."
        }
      >
        <For each={rows()} keyed={(process) => `${process.pid}:${process.startTimeMs}`}>
          {(process) => (
            <tr class="hover:bg-muted/20">
              <td class="px-4 py-2 sm:pl-5">
                <ProcessName
                  name={processName(process())}
                  command={process().command}
                  depth={Math.min(process().depth, 6)}
                  dot="bg-success/80"
                  fold={
                    process().childPids.length === 0
                      ? null
                      : {
                          Open: !collapsed().includes(process().pid),
                          onToggle: () => setCollapsed((held) => toggled(held, process().pid)),
                        }
                  }
                />
              </td>
              <td class={NUMBER_CELL}>{formatCpuPercent(process().cpuPercent)}</td>
              <td class={NUMBER_CELL}>{formatBytes(process().rssBytes)}</td>
              <CommandCell command={process().command} />
              <td class={`${NUMBER_CELL} text-muted-foreground`}>{process().pid}</td>
              <td class="truncate px-3 py-2 text-muted-foreground">{processType(process())}</td>
              <td class="p-2 sm:pr-4">
                <SignalButtons
                  process={{ Pid: process().pid, StartTimeMs: process().startTimeMs }}
                  allowed={props.allowed}
                  onSignal={props.onSignal}
                />
              </td>
            </tr>
          )}
        </For>
      </ProcessTable>
    </SettingsSection>
  );
}

function CommandCell(props: { command: string }) {
  return (
    <td class="px-3 py-2 text-muted-foreground">
      <span dir="ltr" class="block truncate" data-tip={props.command} data-tip-variant="code">
        {props.command}
      </span>
    </td>
  );
}

const HISTORY_COLUMNS: readonly IColumn[] = [
  { Title: "Process", Width: "w-[24%]" },
  { Title: "CPU Time", Width: "w-[10%]", Right: true },
  { Title: "Current", Width: "w-[10%]", Right: true },
  { Title: "Average", Width: "w-[10%]", Right: true },
  { Title: "Peak", Width: "w-[10%]", Right: true },
  { Title: "Max Mem", Width: "w-[10%]", Right: true },
  { Title: "Command", Width: "w-[16%]" },
  { Title: "PID", Width: "w-[10%]", Right: true },
];

function ResourceHistory() {
  const page = useProvider(DiagnosticsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const read = useResource(() => pageState(), "Diagnostics/History");
  const data = () => read.value()?.Data ?? undefined;
  const pending = () => read.value()?.Pending ?? true;
  const processes = (): readonly ServerProcessResourceHistorySummary[] =>
    data()?.topProcesses ?? [];
  const problem = () => Option.getOrNull(data()?.error ?? Option.none())?.message;
  const shallowest = () =>
    Math.min(
      ...processes()
        .filter((process) => !process.isServerRoot)
        .map((process) => process.depth),
    );
  const interval = () => {
    const held = data();
    if (held === undefined) return "...";
    return held.sampleIntervalMs === 0 ? "On demand" : formatDuration(held.sampleIntervalMs);
  };
  return (
    <SettingsSection
      title="Resource History"
      action={
        <div class={HEADER}>
          <WindowSelector
            label="Process history period"
            windows={HISTORY_WINDOWS}
            value={pageState().HistoryWindowMs}
            onSelect={(windowMs) => void dispatch(chooseHistoryWindow, page, windowMs)}
          />
          <LastRead at={data()?.readAt} verb="Checked" waiting="Checking" />
          <RefreshButton
            read="Diagnostics/History"
            label="Refresh resource history"
            pending={pending()}
          />
        </div>
      }
    >
      <StatsGrid>
        <StatBlock
          label="CPU Time"
          value={data() === undefined ? "..." : formatCpuTime(data()!.totalCpuSecondsApprox)}
          tip="Approximate active CPU time for the T3 server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves."
        />
        <StatBlock
          label="Samples"
          value={count(data()?.retainedSampleCount)}
          tip="In-memory process samples retained by the server. The server samples only while diagnostics is open, and this resets when the server restarts."
        />
        <StatBlock label="Interval" value={interval()} />
        <StatBlock label="Processes" value={count(data()?.topProcesses.length)} />
      </StatsGrid>
      <Show when={problem() ?? read.value()?.Error}>
        <div class={FAILURES}>
          <Failure message={problem()} />
          <Failure message={read.value()?.Error} />
        </div>
      </Show>
      <HistoryChart buckets={data()?.buckets ?? []} />
      <ProcessTable
        columns={HISTORY_COLUMNS}
        maxHeight="max-h-[min(64vh,44rem)]"
        minWidth="min-w-[980px]"
        empty={
          processes().length > 0
            ? null
            : pending() && data() === undefined
              ? "Collecting process resource samples..."
              : "No process resource samples found for this window."
        }
      >
        <For each={processes()} keyed={(process) => process.processKey}>
          {(process) => (
            <tr class="hover:bg-muted/20">
              <td class="px-4 py-2 sm:pl-5">
                <ProcessName
                  name={shortProcessName(process())}
                  command={process().command}
                  depth={
                    process().isServerRoot
                      ? 0
                      : Math.min(6, Math.max(1, process().depth - shallowest() + 1))
                  }
                  dot={process().isServerRoot ? "bg-warning/90" : "bg-success/80"}
                  label={`${process().isServerRoot ? "Root" : "Child"} process ${shortProcessName(process())}`}
                />
              </td>
              <td class={NUMBER_CELL}>{formatCpuTime(process().cpuSecondsApprox)}</td>
              <td class={NUMBER_CELL}>{formatCpuPercent(process().currentCpuPercent)}</td>
              <td class={NUMBER_CELL}>{formatCpuPercent(process().avgCpuPercent)}</td>
              <td class={NUMBER_CELL}>{formatCpuPercent(process().maxCpuPercent)}</td>
              <td class={NUMBER_CELL}>{formatBytes(process().maxRssBytes)}</td>
              <CommandCell command={process().command} />
              <td class={`${NUMBER_CELL} text-muted-foreground sm:pr-5`}>{process().pid}</td>
            </tr>
          )}
        </For>
      </ProcessTable>
    </SettingsSection>
  );
}

function HistoryChart(props: { buckets: readonly ServerProcessResourceHistoryBucket[] }) {
  const highest = () => Math.max(1, ...props.buckets.map((bucket) => bucket.maxCpuPercent));
  const height = (percent: number) => `${Math.max(2, (percent / highest()) * 100)}%`;
  return (
    <div class="border-t border-border/60 px-4 py-3 sm:px-5">
      <div class="flex h-28 items-end gap-1 overflow-hidden rounded-sm bg-muted/10 p-2">
        <For each={props.buckets} keyed={(bucket) => DateTime.toEpochMillis(bucket.startedAt)}>
          {(bucket) => (
            <div
              class="relative h-full min-w-1 flex-1"
              data-tip={`Avg ${formatCpuPercent(bucket().avgCpuPercent)}, peak ${formatCpuPercent(bucket().maxCpuPercent)}`}
            >
              <span class="sr-only">
                Average CPU {formatCpuPercent(bucket().avgCpuPercent)}, peak CPU{" "}
                {formatCpuPercent(bucket().maxCpuPercent)}
              </span>
              <div
                class="absolute inset-x-0 bottom-0 rounded-t-sm bg-foreground/15 transition-colors"
                style={{ height: height(bucket().maxCpuPercent) }}
              />
              <div
                class="absolute inset-x-0 bottom-0 rounded-t-sm bg-foreground/60 transition-colors"
                style={{ height: height(bucket().avgCpuPercent) }}
              />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

const SPAN_CELL = "px-4 py-3 align-top text-xs font-medium text-foreground first:sm:pl-5";
const TEXT_CELL = "max-w-[360px] px-4 py-3 align-top text-muted-foreground";
const FIGURE_CELL = "whitespace-nowrap px-4 py-3 align-top font-mono tabular-nums last:sm:pr-5";
const TIME_CELL = `${FIGURE_CELL} text-muted-foreground`;
const TRACE_CELL =
  "min-w-0 whitespace-nowrap px-4 py-3 align-top text-muted-foreground last:sm:pr-5";

const TITLES = (...titles: string[]): readonly IColumn[] => titles.map((Title) => ({ Title }));
const LATEST_COLUMNS = TITLES("Span", "Cause", "Duration", "Ended");
const COMMON_COLUMNS = TITLES("Span", "Count", "Cause", "Last Seen");
const SLOWEST_COLUMNS: readonly IColumn[] = [
  { Title: "Span", Width: "w-[44%]" },
  { Title: "Duration", Width: "w-[14%]" },
  { Title: "Ended", Width: "w-[12%]" },
  { Title: "Trace", Width: "w-[30%]" },
];
const LOG_COLUMNS: readonly IColumn[] = [
  { Title: "Time", Width: "w-[11%]" },
  { Title: "Level", Width: "w-[9%]" },
  { Title: "Span", Width: "w-[24%]" },
  { Title: "Message", Width: "w-[26%]" },
  { Title: "Trace", Width: "w-[30%]" },
];
const TOP_COLUMNS: readonly IColumn[] = [
  { Title: "Span", Width: "w-[48%]" },
  { Title: "Count", Width: "w-[13%]" },
  { Title: "Failures", Width: "w-[13%]" },
  { Title: "Average", Width: "w-[13%]" },
  { Title: "Max", Width: "w-[13%]" },
];

function Traces() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const pageState = useEntity(useProvider(DiagnosticsPage));
  const dispatch = useDispatch();
  const opening = useInFlight(openInEditor, () => environmentState());
  const read = useResource(() => pageState(), "Diagnostics/Traces");
  const data = (): ServerTraceDiagnosticsResult | undefined => read.value()?.Data ?? undefined;
  const pending = () => read.value()?.Pending ?? true;
  const empty = (rows: readonly unknown[] | undefined, loading: string, none: string) =>
    (rows?.length ?? 0) > 0 ? null : pending() && data() === undefined ? loading : none;
  const partial = () => Option.getOrElse(data()?.partialFailure ?? Option.none(), () => false);
  const problem = () => {
    const message = Option.getOrNull(data()?.error ?? Option.none())?.message;
    return message !== undefined && partial()
      ? `Some trace files could not be read, so diagnostics may be incomplete. ${message}`
      : message;
  };
  const folder = () => environmentState().Replica.Config?.observability.logsDirectoryPath;
  return (
    <>
      <SettingsSection
        title="Trace Diagnostics"
        action={
          <div class={HEADER}>
            <LastRead at={data()?.readAt} verb="Checked" waiting="Checking" />
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Open logs folder"
              data-tip="Open logs folder"
              disabled={
                folder() === undefined ||
                opening() ||
                !sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
              }
              onClick={() =>
                void dispatch(
                  openInEditor,
                  environment,
                  folder()!,
                  null,
                  "Unable to open logs folder.",
                )
              }
            >
              <FolderOpen />
            </Button>
            <RefreshButton
              read="Diagnostics/Traces"
              label="Refresh trace diagnostics"
              pending={pending()}
            />
          </div>
        }
      >
        <StatsGrid>
          <StatBlock label="Spans" value={count(data()?.recordCount)} />
          <StatBlock
            label="Failures"
            value={count(data()?.failureCount)}
            tone={(data()?.failureCount ?? 0) > 0 ? "danger" : "default"}
          />
          <StatBlock
            label="Slow Spans"
            value={count(data()?.slowSpanCount)}
            tip={
              data() === undefined
                ? "Spans at or above the configured slow-span threshold."
                : `Spans with a duration of ${formatDuration(data()!.slowSpanThresholdMs)} or longer.`
            }
            tone={(data()?.slowSpanCount ?? 0) > 0 ? "warning" : "default"}
          />
          <StatBlock
            label="Parse Errors"
            value={count(data()?.parseErrorCount)}
            tone={(data()?.parseErrorCount ?? 0) > 0 ? "warning" : "default"}
          />
        </StatsGrid>
        <Show when={problem() ?? read.value()?.Error}>
          <div class={FAILURES}>
            <Failure message={problem()} warning={partial()} />
            <Failure message={read.value()?.Error} />
          </div>
        </Show>
      </SettingsSection>

      <SettingsSection title="Latest Failures">
        <TraceTable
          columns={LATEST_COLUMNS}
          empty={empty(data()?.latestFailures, "Loading failures...", "No failed spans found.")}
        >
          <For each={data()?.latestFailures}>
            {(failure) => (
              <tr>
                <td class={SPAN_CELL}>{failure.name}</td>
                <td class={TEXT_CELL}>
                  <ExpandableText text={failure.cause} />
                </td>
                <td class={FIGURE_CELL}>{formatDuration(failure.durationMs)}</td>
                <td class={TIME_CELL}>
                  <Ago at={failure.endedAt} />
                </td>
              </tr>
            )}
          </For>
        </TraceTable>
      </SettingsSection>

      <SettingsSection title="Most Common Failures">
        <TraceTable
          columns={COMMON_COLUMNS}
          minWidth="min-w-[760px]"
          empty={empty(
            data()?.commonFailures,
            "Loading failure groups...",
            "No repeated failures found.",
          )}
        >
          <For each={data()?.commonFailures}>
            {(failure) => (
              <tr>
                <td class={SPAN_CELL}>{failure.name}</td>
                <td class={FIGURE_CELL}>{count(failure.count)}</td>
                <td class={TEXT_CELL}>
                  <ExpandableText text={failure.cause} />
                </td>
                <td class={TIME_CELL}>
                  <Ago at={failure.lastSeenAt} />
                </td>
              </tr>
            )}
          </For>
        </TraceTable>
      </SettingsSection>

      <SettingsSection title="Slowest Spans">
        <TraceTable
          columns={SLOWEST_COLUMNS}
          minWidth="min-w-[900px]"
          empty={empty(data()?.slowestSpans, "Loading slow spans...", "No spans found.")}
        >
          <For each={data()?.slowestSpans}>
            {(span) => (
              <tr>
                <td class={SPAN_CELL}>{span.name}</td>
                <td class={FIGURE_CELL}>{formatDuration(span.durationMs)}</td>
                <td class={TIME_CELL}>
                  <Ago at={span.endedAt} />
                </td>
                <td class={TRACE_CELL}>
                  <TraceId id={span.traceId} />
                </td>
              </tr>
            )}
          </For>
        </TraceTable>
      </SettingsSection>

      <SettingsSection title="Span Logs">
        <TraceTable
          columns={LOG_COLUMNS}
          minWidth="min-w-[920px]"
          empty={empty(
            data()?.latestWarningAndErrorLogs,
            "Loading recent logs...",
            "No warnings or errors found.",
          )}
        >
          <For each={data()?.latestWarningAndErrorLogs}>
            {(event) => (
              <tr class="hover:bg-muted/15">
                <td class={`${TIME_CELL} sm:pl-5`}>
                  <Ago at={event.seenAt} />
                </td>
                <td class="px-4 py-3 align-top">
                  <span class="inline-flex rounded bg-muted px-1.5 py-0.5 font-mono text-2xs font-medium uppercase text-foreground/80">
                    {event.level}
                  </span>
                </td>
                <td class="px-4 py-3 align-top">
                  <div class="truncate font-medium text-foreground">{event.spanName}</div>
                </td>
                <td class="px-4 py-3 align-top text-muted-foreground">
                  <ExpandableText
                    clamp="line-clamp-2"
                    label="Show full message"
                    text={event.message}
                  />
                </td>
                <td class={TRACE_CELL}>
                  <TraceId id={event.traceId} />
                </td>
              </tr>
            )}
          </For>
        </TraceTable>
      </SettingsSection>

      <SettingsSection title="Top Span Names">
        <TraceTable
          columns={TOP_COLUMNS}
          minWidth="min-w-[760px]"
          empty={empty(data()?.topSpansByCount, "Loading span names...", "No spans found.")}
        >
          <For each={data()?.topSpansByCount}>
            {(span) => (
              <tr>
                <td class={SPAN_CELL}>{span.name}</td>
                <td class={FIGURE_CELL}>{count(span.count)}</td>
                <td class={FIGURE_CELL}>{count(span.failureCount)}</td>
                <td class={FIGURE_CELL}>{formatDuration(span.averageDurationMs)}</td>
                <td class={FIGURE_CELL}>{formatDuration(span.maxDurationMs)}</td>
              </tr>
            )}
          </For>
        </TraceTable>
      </SettingsSection>
    </>
  );
}

const COPIED_MS = 1_200;

function TraceId(props: { id: string }) {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    if (!(await copyText(props.id))) {
      toastManager.add({
        type: "error",
        title: "Failed to copy trace ID",
        description: "Failed to copy trace ID to the clipboard.",
      });
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div class="flex w-full min-w-0 max-w-full items-center gap-2">
      <span
        class="min-w-0 flex-1 truncate font-mono text-2xs"
        data-tip={props.id}
        data-tip-variant="code"
      >
        {shortTraceId(props.id)}
      </span>
      <Button
        size="icon-micro"
        variant="ghost-muted"
        aria-label={copied() ? "Copied trace ID" : "Copy trace ID"}
        data-tip={copied() ? "Copied" : "Copy full trace ID"}
        onClick={() => void copy()}
      >
        <Copy class="size-3" />
      </Button>
    </div>
  );
}
