import type {
  OtlpEndpointCheckResult,
  OtlpSignal,
  ServerObservability,
  ServerProcessSignal,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  open,
  openResource,
  type OpenGenerator,
  resource,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  checkEndpointEffect,
  retryMonitorEffect,
  signalProcessEffect,
} from "./Infrastructure/diagnostics";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "Diagnostics/Monitor": { type: "resourceTelemetry" };
    "Diagnostics/Timeline": { type: "resourceTelemetryHistory" };
    "Diagnostics/Processes": { type: "processDiagnostics" };
    "Diagnostics/History": { type: "processResourceHistory" };
    "Diagnostics/Traces": { type: "traceDiagnostics" };
  }
}

const MINUTE = 60_000;

// Follows HISTORY_WINDOWS in ResourceTelemetryDiagnostics.tsx.
export const TIMELINE_WINDOWS = [
  { WindowMs: 5 * MINUTE, BucketMs: 15_000 },
  { WindowMs: 15 * MINUTE, BucketMs: 30_000 },
  { WindowMs: 30 * MINUTE, BucketMs: MINUTE },
  { WindowMs: 60 * MINUTE, BucketMs: 2 * MINUTE },
] as const;

// Follows RESOURCE_HISTORY_WINDOWS in DiagnosticsSettings.tsx.
export const HISTORY_WINDOWS = [
  { WindowMs: 5 * MINUTE, BucketMs: 30_000 },
  { WindowMs: 15 * MINUTE, BucketMs: MINUTE },
  { WindowMs: 30 * MINUTE, BucketMs: 2 * MINUTE },
  { WindowMs: 60 * MINUTE, BucketMs: 5 * MINUTE },
] as const;

export interface IEndpointCheck {
  Url: string;
  /** Null while the server is checking. */
  Result: OtlpEndpointCheckResult | null;
}

/** The Diagnostics page's live reads, which close with it. */
export interface IDiagnosticsPage extends Entity<IDiagnosticsPage> {
  EnvironmentId: string;
  TimelineWindowMs: number;
  HistoryWindowMs: number;
  /** The processes a signal is on its way to, by `processKey`. */
  Signaling: string[];
  /** The last check of each export endpoint. */
  Checks: Partial<Record<OtlpSignal, IEndpointCheck>>;
  /** The endpoints in use were checked as the page opened. */
  Checked: boolean;
}

export function getDefaultDiagnosticsPage(environmentId: string): Omit<IDiagnosticsPage, "$Id"> {
  return {
    EnvironmentId: environmentId,
    TimelineWindowMs: 15 * MINUTE,
    HistoryWindowMs: 15 * MINUTE,
    Signaling: [],
    Checks: {},
    Checked: false,
  };
}

const windowOf = (
  windows: readonly { WindowMs: number; BucketMs: number }[],
  windowMs: number,
): { WindowMs: number; BucketMs: number } => ({
  ...(windows.find((option) => option.WindowMs === windowMs) ?? windows[1]!),
});

export const openDiagnostics = action(function* openDiagnostics(
  draft: IDiagnosticsPage,
): ActionGenerator {
  const params = { EnvironmentId: draft.EnvironmentId };
  yield* openResource(draft, "Diagnostics/Monitor", { type: "resourceTelemetry", params });
  yield* openResource(draft, "Diagnostics/Processes", { type: "processDiagnostics", params });
  yield* openResource(draft, "Diagnostics/Traces", { type: "traceDiagnostics", params });
  yield* openTimeline(draft);
  yield* openHistory(draft);
});

function* openTimeline(draft: IDiagnosticsPage): ActionGenerator {
  yield* openResource(draft, "Diagnostics/Timeline", {
    type: "resourceTelemetryHistory",
    params: {
      EnvironmentId: draft.EnvironmentId,
      ...windowOf(TIMELINE_WINDOWS, draft.TimelineWindowMs),
    },
  });
}

function* openHistory(draft: IDiagnosticsPage): ActionGenerator {
  yield* openResource(draft, "Diagnostics/History", {
    type: "processResourceHistory",
    params: {
      EnvironmentId: draft.EnvironmentId,
      ...windowOf(HISTORY_WINDOWS, draft.HistoryWindowMs),
    },
  });
}

export const chooseTimelineWindow = action(function* chooseTimelineWindow(
  draft: IDiagnosticsPage,
  windowMs: number,
): ActionGenerator {
  draft.TimelineWindowMs = windowMs;
  yield* openTimeline(draft);
});

export const chooseHistoryWindow = action(function* chooseHistoryWindow(
  draft: IDiagnosticsPage,
  windowMs: number,
): ActionGenerator {
  draft.HistoryWindowMs = windowMs;
  yield* openHistory(draft);
});

export type IDiagnosticsKey =
  | "Diagnostics/Monitor"
  | "Diagnostics/Timeline"
  | "Diagnostics/Processes"
  | "Diagnostics/History"
  | "Diagnostics/Traces";

export const refreshDiagnostics = action(function* refreshDiagnostics(
  draft: IDiagnosticsPage,
  key: IDiagnosticsKey,
): ActionGenerator {
  yield* resource(draft, key).refresh();
});

export interface ISignaledProcess {
  Pid: number;
  StartTimeMs: number;
}

export const processKey = (process: ISignaledProcess) => `${process.Pid}:${process.StartTimeMs}`;

// Follows signalProcess in DiagnosticsSettings.tsx, which this uses for both process tables.
export const signalProcess = action(function* signalProcess(
  draft: IDiagnosticsPage,
  process: ISignaledProcess,
  signal: ServerProcessSignal,
): OpenGenerator {
  const key = processKey(process);
  if (draft.Signaling.includes(key)) return;
  draft.Signaling.push(key);
  const [failure, result] = yield* attempt(
    open(
      signalProcessEffect({
        EnvironmentId: draft.EnvironmentId,
        Pid: process.Pid,
        StartTimeMs: process.StartTimeMs,
        Signal: signal,
      }),
    ),
    ServerError,
  );
  draft.Signaling = draft.Signaling.filter((held) => held !== key);
  if (failure) {
    yield* toastFailure(`Could not send ${signal}`, failure);
    return;
  }
  yield* handOff(refreshDiagnostics(draft, "Diagnostics/Processes"));
  if (result.Signaled) return;
  if (result.Message?.includes("not a live descendant") === true)
    yield* toast({
      Kind: "info",
      Title: "Process already exited",
      Description: "The process is not a child of the T3 Server. It might already have exited.",
    });
  else
    yield* toast({
      Kind: "error",
      Title: `Could not send ${signal}`,
      Description: result.Message ?? `Failed to send ${signal}.`,
    });
});

// Follows retryCollector in ResourceTelemetryDiagnostics.tsx.
export const retryMonitor = action(
  function* retryMonitor(draft: IDiagnosticsPage): OpenGenerator {
    const [failure] = yield* attempt(
      open(retryMonitorEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not restart resource monitor", failure);
      return;
    }
    yield* handOff(refreshDiagnostics(draft, "Diagnostics/Monitor"));
    yield* handOff(refreshDiagnostics(draft, "Diagnostics/Timeline"));
  },
  { whileRunning: "ignore" },
);

export const isHttpUrl = (url: string) => /^https?:\/\/./i.test(url);

/** An endpoint whose check fails to run goes back to "Not checked", as stock's does. */
export const checkEndpoint = action(function* checkEndpoint(
  draft: IDiagnosticsPage,
  signal: OtlpSignal,
  url: string,
): OpenGenerator {
  if (!isHttpUrl(url)) return;
  const held = draft.Checks[signal];
  if (held?.Url === url && held.Result === null) return;
  draft.Checks[signal] = { Url: url, Result: null };
  const [failure, result] = yield* attempt(
    open(checkEndpointEffect({ EnvironmentId: draft.EnvironmentId, Signal: signal, Url: url })),
    ServerError,
  );
  if (draft.Checks[signal]?.Url !== url) return;
  if (failure) delete draft.Checks[signal];
  else draft.Checks[signal] = { Url: url, Result: result };
});

export const SIGNALS = [
  { Signal: "traces", Label: "Traces endpoint", Key: "otlpTracesUrl" },
  { Signal: "metrics", Label: "Metrics endpoint", Key: "otlpMetricsUrl" },
  { Signal: "logs", Label: "Logs endpoint", Key: "otlpLogsUrl" },
] as const;

export type IEndpointKey = (typeof SIGNALS)[number]["Key"];
export type IEndpoints = Record<IEndpointKey, string>;

const RUNNING = {
  otlpTracesUrl: ["otlpTracesSource", "otlpTracesVariable"],
  otlpMetricsUrl: ["otlpMetricsSource", "otlpMetricsVariable"],
  otlpLogsUrl: ["otlpLogsSource", "otlpLogsVariable"],
} as const;

export type IRunningExport = Pick<
  ServerObservability,
  IEndpointKey | (typeof RUNNING)[IEndpointKey][number]
>;

// Follows runningOverride in TelemetryExportSettings.tsx.
/** The endpoint an environment variable or the desktop app sets in place of the saved one. */
export function runningOverride(
  running: IRunningExport | undefined,
  key: IEndpointKey,
): { Url: string; Label: string; Variable: string | undefined } | null {
  const [sourceKey, variableKey] = RUNNING[key];
  const url = running?.[key];
  const source = running?.[sourceKey];
  if (url === undefined || (source !== "environment" && source !== "bootstrap")) return null;
  return {
    Url: url,
    Label: source === "environment" ? "Set by environment" : "Set by desktop",
    Variable: running?.[variableKey],
  };
}

/** Checks each endpoint in use, the first time only: later ones wait for Test. */
export const checkEndpointsInUse = action(function* checkEndpointsInUse(
  draft: IDiagnosticsPage,
  saved: IEndpoints,
  running: IRunningExport | undefined,
): ActionGenerator {
  if (draft.Checked) return;
  draft.Checked = true;
  for (const { Signal, Key } of SIGNALS)
    yield* handOff(checkEndpoint(draft, Signal, runningOverride(running, Key)?.Url ?? saved[Key]));
});

export default createProvider<IDiagnosticsPage>("DiagnosticsPage");
