// Follows DiagnosticsSettings.logic.ts and ResourceTelemetryDiagnostics.logic.ts in
// apps/web/src/components/settings.
import type {
  ResourceTelemetryIoSemantics,
  ResourceTelemetryProcess,
  ResourceTelemetryProcessCategory,
  ResourceTelemetrySourceStatus,
  ServerProcessDiagnosticsEntry,
} from "@t3tools/contracts";
import { graphemePrefix } from "@t3tools/shared/graphemes";

import { formatFixed } from "./MachineLoad";

const trimmed = (value: number, digits: number) =>
  formatFixed(value, Number.isInteger(value) ? 0 : digits);

export function formatDuration(value: number): string {
  const milliseconds = Math.round(value);
  if (milliseconds < 1_000) return `${formatFixed(milliseconds, 0)} ms`;
  const digits = value >= 10_000 ? 1 : 2;
  return `${trimmed(Number((value / 1_000).toFixed(digits)), digits)} s`;
}

export const formatDurationSeconds = (value: number) => trimmed(Number(value.toFixed(2)), 2);

export function formatDurationMicros(value: number): string {
  // Pick the unit after rounding so 999,995 µs never renders as "1000 ms".
  if (Math.round(value) < 1_000) return `${formatFixed(Math.round(value), 0)} µs`;
  const milliseconds = value / 1_000;
  if (Number(milliseconds.toFixed(2)) < 1_000) return `${formatDurationSeconds(milliseconds)} ms`;
  return `${formatDurationSeconds(value / 1_000_000)} s`;
}

// Round like toFixed first: ICU rounds ties such as 0.15 up to 0.2.
export const formatCpuPercent = (value: number) => `${formatFixed(Number(value.toFixed(1)), 1)}%`;

export function formatCpuTime(seconds: number): string {
  // Pick the unit after rounding so 59.97 seconds never renders as "60s".
  const secondDigits = seconds >= 10 ? 1 : 2;
  const shortSeconds = Number(seconds.toFixed(secondDigits));
  if (shortSeconds < 60) return `${trimmed(shortSeconds, secondDigits)}s`;
  const minutes = seconds / 60;
  const minuteDigits = minutes >= 10 ? 1 : 2;
  const shortMinutes = Number(minutes.toFixed(minuteDigits));
  if (shortMinutes < 60) return `${trimmed(shortMinutes, minuteDigits)}m`;
  return `${trimmed(Number((seconds / 3_600).toFixed(2)), 2)}h`;
}

export function formatWindow(windowMs: number): string {
  const minutes = Math.round(windowMs / 60_000);
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
}

export function samplingStatus(intervalMs: number): string {
  // The server reports 0 while the native monitor is idle and samples only on request.
  if (intervalMs <= 0) return "Sampling on demand";
  if (intervalMs < 1_000) return `Sampling every ${Math.round(intervalMs)} ms`;
  const seconds = intervalMs / 1_000;
  const shown = seconds.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `Sampling every ${shown} ${seconds === 1 ? "second" : "seconds"}`;
}

export function processName(process: { readonly command: string; readonly name?: string }): string {
  if (process.name?.trim()) return process.name;
  const first = process.command.trim().split(/\s+/)[0];
  if (!first) return process.command;
  const path = first.replace(/^['"]|['"]$/g, "");
  return path.split(/[\\/]/).findLast(Boolean) ?? path;
}

export function shortProcessName(process: { readonly command: string; readonly name?: string }) {
  const name = processName(process);
  return name.length <= 42 ? name : `${graphemePrefix(name, 39)}...`;
}

export function processType(process: { readonly depth: number; readonly command: string }): string {
  if (process.depth > 0) return "Subprocess";
  return /\b(codex|claude|opencode|cursor)\b/i.test(process.command) ? "Agent" : "Process";
}

export const shortTraceId = (traceId: string) =>
  traceId.length <= 32 ? traceId : `${traceId.slice(0, 18)}...${traceId.slice(-10)}`;

const CATEGORIES: Record<ResourceTelemetryProcessCategory, string> = {
  server: "Server",
  "server-child": "Backend child",
  "provider-root": "Provider",
  "terminal-root": "Terminal",
  "electron-main": "Electron main",
  "electron-renderer": "Renderer",
  "electron-gpu": "GPU",
  "electron-utility": "Electron utility",
  "resource-monitor": "Monitor",
  "unknown-t3": "T3 process",
};

export const categoryLabel = (category: ResourceTelemetryProcessCategory) => CATEGORIES[category];

export const canSignal = (category: ResourceTelemetryProcessCategory) =>
  category === "server-child" || category === "provider-root" || category === "terminal-root";

const IO_SEMANTICS: Record<ResourceTelemetryIoSemantics, string> = {
  storage: "Storage bytes",
  logical: "Logical bytes",
  "all-io": "All I/O bytes",
  unavailable: "Unavailable",
};

export const ioSemanticsLabel = (semantics: ResourceTelemetryIoSemantics) =>
  IO_SEMANTICS[semantics];

export const identityKey = (process: Pick<ResourceTelemetryProcess, "identity">) =>
  `${process.identity.pid}:${process.identity.startTimeMs}`;

export function visibleMonitored(
  processes: readonly ResourceTelemetryProcess[],
  collapsed: readonly string[],
): readonly ResourceTelemetryProcess[] {
  const children = new Map<number, ResourceTelemetryProcess[]>();
  for (const process of processes) {
    const siblings = children.get(process.ppid);
    if (siblings === undefined) children.set(process.ppid, [process]);
    else siblings.push(process);
  }
  const hidden = new Set<string>();
  const hide = (pid: number): void => {
    for (const child of children.get(pid) ?? []) {
      // Depth 0 rows are their own roots, e.g. the server launched by Electron main.
      if (child.depth === 0 || hidden.has(identityKey(child))) continue;
      hidden.add(identityKey(child));
      hide(child.identity.pid);
    }
  };
  for (const process of processes)
    if (collapsed.includes(identityKey(process))) hide(process.identity.pid);
  return processes.filter((process) => !hidden.has(identityKey(process)));
}

/** The rows of a depth-first list left once each collapsed process's descendants are dropped. */
export function visibleProcesses(
  processes: readonly ServerProcessDiagnosticsEntry[],
  collapsed: readonly number[],
): readonly ServerProcessDiagnosticsEntry[] {
  let below: number | null = null;
  return processes.filter((process) => {
    if (below !== null && process.depth > below) return false;
    below = collapsed.includes(process.pid) ? process.depth : null;
    return true;
  });
}

export const monitorNeedsRetry = (
  status: ResourceTelemetrySourceStatus | null,
  error: string | null,
) =>
  status === null
    ? error !== null
    : status === "degraded" || status === "unavailable" || status === "stopped";

/** A bar's height in percent, kept visible for any value above zero. */
export const barHeight = (value: number, max: number, least: number) =>
  value <= 0 ? 0 : Math.max(least, (value / Math.max(1, max)) * 100);
