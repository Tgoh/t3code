// oxlint-disable effecttsgo/node-builtin-import -- A Node script, outside any Effect runtime.
import * as NodeFS from "node:fs";

import type { RunResult } from "./run.ts";

const METRICS: ReadonlyArray<[keyof RunResult, string, number]> = [
  ["scriptMs", "Scripting (ms)", 0],
  ["layoutMs", "Layout (ms)", 0],
  ["styleMs", "Style recalc (ms)", 0],
  ["taskMs", "All main-thread tasks (ms)", 0],
  ["longTaskCount", "Long tasks (count)", 0],
  ["longTaskMs", "Long tasks (total ms)", 0],
  ["loafBlockingMs", "Long-frame blocking (ms)", 0],
  ["droppedFrames", "Dropped frames", 0],
  ["frameP95Ms", "Frame interval p95 (ms)", 1],
  ["keyP50Ms", "Key to frame p50 (ms)", 1],
  ["keyP95Ms", "Key to frame p95 (ms)", 1],
  ["keyMaxMs", "Key to frame max (ms)", 1],
  ["heapBeforeMb", "JS heap before (MB)", 1],
  ["heapAfterMb", "JS heap after (MB)", 1],
  ["domNodes", "DOM nodes after", 0],
  ["rowsBefore", "Timeline rows drawn before the turn", 0],
  ["nodesBefore", "DOM nodes before the turn", 0],
  ["walkDistance", "Scrolling: furthest from the end (px)", 0],
  ["walkMs", "Scrolling: time taken (ms)", 0],
  ["walkDropped", "Scrolling: dropped frames", 0],
  ["walkDroppedPercent", "Scrolling: dropped frames (%)", 0],
  ["walkWorstFrameMs", "Scrolling: longest frame (ms)", 1],
  ["walkLongTaskMs", "Scrolling: long tasks (total ms)", 0],
  ["walkTaskMs", "Scrolling: main-thread tasks (ms)", 0],
  ["loadMs", "Load to quiet (ms)", 0],
  ["historyPages", "History pages loaded", 0],
  ["historyMs", "Paging in all history (ms)", 0],
  ["windowMs", "Measured window (ms)", 0],
];

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const cell = (values: ReadonlyArray<number>, digits: number) =>
  values.length === 0
    ? "-"
    : `${median(values).toFixed(digits)} (${Math.min(...values).toFixed(digits)}–${Math.max(...values).toFixed(digits)})`;

export function summarize(results: ReadonlyArray<RunResult>): string {
  const groups = new Map<string, Array<RunResult>>();
  for (const result of results) {
    const key = `${result.scenario} thread, ${result.throttle === 1 ? "no throttling" : `${result.throttle}× CPU throttle`}`;
    groups.set(key, [...(groups.get(key) ?? []), result]);
  }
  const sections: Array<string> = [];
  for (const [title, group] of groups) {
    const of = (client: string, metric: keyof RunResult) =>
      group.filter((result) => result.client === client).map((result) => Number(result[metric]));
    const clients = [...new Set(group.map((result) => result.client))].toSorted();
    const runs = of(clients[0]!, "run").length;
    const lines = [
      `### ${title} (${runs} runs each; median, min–max)`,
      "",
      `| Metric | ${clients.join(" | ")} |`,
      `| --- |${clients.map(() => " --- |").join("")}`,
      ...METRICS.map(
        ([metric, label, digits]) =>
          `| ${label} | ${clients.map((client) => cell(of(client, metric), digits)).join(" | ")} |`,
      ),
    ];
    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n");
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  const results = files.flatMap(
    (file) => JSON.parse(NodeFS.readFileSync(file, "utf8")) as Array<RunResult>,
  );
  console.log(summarize(results));
}
