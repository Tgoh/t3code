import type { ResourceTelemetryProcess, ServerProcessDiagnosticsEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  formatCpuPercent,
  formatCpuTime,
  formatDuration,
  formatDurationMicros,
  processName,
  samplingStatus,
  shortTraceId,
  visibleMonitored,
  visibleProcesses,
} from "./diagnosticsFormat";

describe("diagnostics figures", () => {
  it("pick their unit after rounding", () => {
    expect([999.6, 1_500, 12_345].map(formatDuration)).toEqual(["1 s", "1.50 s", "12.3 s"]);
    expect([999, 999_995, 1_500].map(formatDurationMicros)).toEqual(["999 µs", "1 s", "1.50 ms"]);
    expect([59.97, 0.5, 3_599, 7_200].map(formatCpuTime)).toEqual(["1m", "0.50s", "1h", "2h"]);
    expect(formatCpuPercent(0.15)).toBe("0.1%");
    expect([0, 500, 1_000].map(samplingStatus)).toEqual([
      "Sampling on demand",
      "Sampling every 500 ms",
      "Sampling every 1 second",
    ]);
  });

  it("name a process by its own name, or its command's file", () => {
    expect(processName({ command: "x", name: "node.exe" })).toBe("node.exe");
    expect(processName({ command: '"C:\\tools\\codex.exe" app-server' })).toBe("codex.exe");
    expect(shortTraceId("a".repeat(40))).toBe(`${"a".repeat(18)}...${"a".repeat(10)}`);
  });
});

describe("a folded process", () => {
  it("hides its descendants in a depth-first list", () => {
    const row = (pid: number, depth: number) =>
      ({ pid, depth }) as unknown as ServerProcessDiagnosticsEntry;
    const rows = [row(1, 0), row(2, 1), row(3, 2), row(4, 1), row(5, 0)];
    const left = (collapsed: number[]) => visibleProcesses(rows, collapsed).map(({ pid }) => pid);
    expect(left([2])).toEqual([1, 2, 4, 5]);
    expect(left([1])).toEqual([1, 5]);
  });

  it("hides its descendants by parent, but not one that is a root of its own", () => {
    const row = (pid: number, ppid: number, depth: number) =>
      ({ identity: { pid, startTimeMs: 1 }, ppid, depth }) as unknown as ResourceTelemetryProcess;
    const rows = [row(1, 0, 0), row(2, 1, 1), row(3, 2, 2), row(4, 1, 0), row(5, 4, 1)];
    expect(visibleMonitored(rows, ["1:1"]).map(({ identity }) => identity.pid)).toEqual([1, 4, 5]);
  });
});
