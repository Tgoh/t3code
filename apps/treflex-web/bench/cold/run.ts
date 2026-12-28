// oxlint-disable effecttsgo/node-builtin-import -- A Node script that drives Chrome, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { chromium, type Page } from "playwright-core";

import { defaultBaseDir, pairingCredential, startReplayThread, t3 } from "../stream/t3.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    "base-dir": { type: "string", default: defaultBaseDir },
    project: { type: "string", default: "G:/Sorted/Test" },
    origin: {
      type: "string",
      multiple: true,
      default: ["stock=http://localhost:5795", "treflex=http://localhost:5796"],
    },
    runs: { type: "string", default: "5" },
    throttle: { type: "string", default: "1" },
    latency: { type: "string", default: "0" },
    mbps: { type: "string", default: "0" },
  },
});
const baseDir = values["base-dir"];
const clients = values.origin.map((entry) => {
  const at = entry.indexOf("=");
  return { name: entry.slice(0, at), origin: entry.slice(at + 1) };
});
const results = NodePath.join(import.meta.dirname, "../stream/results");
const environmentId = NodeFS.readFileSync(
  NodePath.join(baseDir, "userdata/environment-id"),
  "utf8",
).trim();
const longThread = (
  JSON.parse(NodeFS.readFileSync(NodePath.join(results, "long-thread.json"), "utf8")) as {
    threadId: string;
  }
).threadId;
const LONG_TITLE = "bench long thread";
const MARKER = "the last prompt of the long thread";

const threadUrl = (client: { name: string; origin: string }, threadId: string) =>
  client.name.startsWith("stock")
    ? `${client.origin}/${environmentId}/${encodeURIComponent(threadId)}`
    : `${client.origin}/?thread=${encodeURIComponent(threadId)}`;

/** Records when the marker is first drawn in the timeline, from the page's start or the last click. */
function watchTimeline(marker: string) {
  const state = { from: 0, shownAt: null as number | null };
  (window as unknown as { __cold: typeof state }).__cold = state;
  addEventListener(
    "click",
    (event) => {
      state.from = event.timeStamp;
      state.shownAt = null;
    },
    { capture: true },
  );
  const look = () => {
    if (state.shownAt === null) {
      const timelines = document.querySelectorAll("[data-timeline], [data-timeline-root]");
      for (const timeline of timelines) {
        if (!timeline.textContent.includes(marker)) continue;
        // The frame after this one is the first that can show it.
        state.shownAt = performance.now();
        break;
      }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

async function shownAfter(page: Page): Promise<number> {
  await page.waitForFunction(
    () => (window as unknown as { __cold?: { shownAt: number | null } }).__cold?.shownAt != null,
    undefined,
    { timeout: 30_000, polling: 50 },
  );
  return page.evaluate(() => {
    const { from, shownAt } = (
      window as unknown as { __cold: { from: number; shownAt: number | null } }
    ).__cold;
    return shownAt! - from;
  });
}

type ICase = "first click" | "reload" | "click after reload";
const rows: Array<{ client: string; case: ICase; ms: number; kb: number }> = [];

const shortThread = startReplayThread(baseDir, values.project, "bench short thread");
t3(baseDir, ["thread", "send"], ["--wait", "--json", longThread, MARKER]);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (let run = 0; run < Number(values.runs); run++) {
    for (const client of run % 2 === 0 ? clients : clients.toReversed()) {
      const context = await browser.newContext({
        viewport: { width: 1400, height: 900 },
        serviceWorkers: "block",
      });
      const paired = await context.request.post(`${client.origin}/api/auth/browser-session`, {
        data: { credential: pairingCredential(baseDir) },
      });
      if (!paired.ok()) throw new Error(`Pairing failed: HTTP ${paired.status()}`);
      await context.addInitScript(watchTimeline, MARKER);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      let bytes = 0;
      const api = new Set<string>();
      cdp.on("Network.webSocketFrameReceived", ({ response }) => {
        bytes += response.payloadData.length;
      });
      cdp.on("Network.responseReceived", ({ requestId, response }) => {
        if (new URL(response.url).pathname.startsWith("/api/")) api.add(requestId);
      });
      cdp.on("Network.dataReceived", ({ requestId, dataLength }) => {
        if (api.has(requestId)) bytes += dataLength;
      });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(values.throttle) });
      const bytesPerSecond = Number(values.mbps) > 0 ? (Number(values.mbps) * 1_000_000) / 8 : -1;
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: Number(values.latency),
        downloadThroughput: bytesPerSecond,
        uploadThroughput: bytesPerSecond,
      });
      const measure = async (name: ICase, open: () => Promise<unknown>) => {
        bytes = 0;
        await open();
        const ms = await shownAfter(page);
        // Long enough for the catch-up behind a cached copy, and for each client's first save.
        await page.waitForTimeout(3_000);
        rows.push({ client: client.name, case: name, ms, kb: bytes / 1024 });
        console.log(
          `run ${run + 1} ${client.name} ${name}: ${ms.toFixed(0)} ms, ${(bytes / 1024).toFixed(0)} KB`,
        );
      };
      const clickLong = () => page.getByText(LONG_TITLE, { exact: true }).first().click();
      await page.goto(threadUrl(client, shortThread));
      await page.getByText(LONG_TITLE, { exact: true }).first().waitFor();
      await page.waitForTimeout(1_500);
      await measure("first click", clickLong);
      await measure("reload", () => page.reload({ waitUntil: "commit" }));
      await page.goto(threadUrl(client, shortThread));
      await page.getByText(LONG_TITLE, { exact: true }).first().waitFor();
      await page.waitForTimeout(1_500);
      await measure("click after reload", clickLong);
      await context.close();
    }
  }
} finally {
  await browser.close();
}

const median = (list: number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!;
console.log("\n| Case | Client | Median | Range | Received |\n| --- | --- | --- | --- | --- |");
for (const name of ["first click", "reload", "click after reload"] satisfies ICase[]) {
  for (const client of clients) {
    const held = rows.filter((row) => row.client === client.name && row.case === name);
    const times = held.map((row) => row.ms);
    console.log(
      `| ${name} | ${client.name} | ${median(times).toFixed(0)} ms | ${Math.min(...times).toFixed(0)}–${Math.max(...times).toFixed(0)} ms | ${median(held.map((row) => row.kb)).toFixed(0)} KB |`,
    );
  }
}
