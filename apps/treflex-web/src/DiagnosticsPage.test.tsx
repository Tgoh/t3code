import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthDiagnosticsReadScope,
  type ServerProcessDiagnosticsEntry,
  type ServerProcessDiagnosticsResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { chooseHistoryWindow } from "./DiagnosticsPage";
import { DiagnosticsSettings } from "./DiagnosticsSettings";
import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { openView } from "./Settings";
import { configSnapshot, connect, type IEffectStubs, WIRE_SETTINGS } from "./testing/server";

const PAGE = { Kind: "settings", Page: "diagnostics" } as const;
const NOW = DateTime.makeUnsafe(0);
const READS = [
  "Diagnostics/History",
  "Diagnostics/Monitor",
  "Diagnostics/Processes",
  "Diagnostics/Timeline",
  "Diagnostics/Traces",
];

const child = (pid: number): ServerProcessDiagnosticsEntry => ({
  pid,
  startTimeMs: 7,
  ppid: 1,
  pgid: Option.none(),
  status: "running",
  cpuPercent: 1,
  rssBytes: 1024,
  elapsed: "1s",
  command: "node worker.js",
  name: "node.exe",
  depth: 0,
  childPids: [],
});

const processes = (...entries: ServerProcessDiagnosticsEntry[]) => ({
  Data: {
    serverPid: 1,
    readAt: NOW,
    processCount: entries.length,
    totalRssBytes: 0,
    totalCpuPercent: 0,
    processes: entries,
    error: Option.none(),
  } satisfies ServerProcessDiagnosticsResult,
  Error: null,
  Pending: false,
});

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.show = function show() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  const observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal("ResizeObserver", observer);
  vi.stubGlobal("IntersectionObserver", observer);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const config = (observability: Record<string, string> = {}, running?: Record<string, unknown>) => {
  const snapshot = configSnapshot([], {
    ...WIRE_SETTINGS,
    observability: { ...WIRE_SETTINGS.observability, ...observability },
  });
  return {
    ...snapshot,
    config: {
      ...snapshot.config,
      observability: { logsDirectoryPath: "/home/logs", ...running },
      environment: { capabilities: { otlpEndpointCheck: true } },
    },
  };
};

async function opened(
  given: {
    commands?: IEffectStubs;
    permissions?: readonly string[];
    config?: ReturnType<typeof config>;
    processes?: ReturnType<typeof processes>;
  } = {},
) {
  const refreshes: string[] = [];
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: "env",
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: {
          authenticated: true,
          permissions: [...(given.permissions ?? AuthAdministrativeClientScopes)],
        },
      }),
      ...given.commands,
    },
    resources: {
      exposes: { "Diagnostics/Processes": given.processes ?? processes(child(41)) },
      methods: Object.fromEntries(
        READS.map((key) => [key, { refresh: () => void refreshes.push(key) }]),
      ),
    },
  });
  await server.sendConfig(given.config ?? config());
  await server.runtime.dispatch(openView, server.envId(), PAGE);
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <DiagnosticsSettings state={server.environment().Local.DiagnosticsPage!} />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const page = () => server.environment().Local.DiagnosticsPage!;
  const buttons = (text: string) =>
    [...document.querySelectorAll("button")].filter((found) => found.textContent.trim() === text);
  const labelled = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  const press = async (element: HTMLElement | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const fields = () => [...document.querySelectorAll<HTMLInputElement>('input[type="url"]')];
  const type = (field: HTMLInputElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
  };
  const open = () =>
    server.runtime
      .resources()
      .filter((held) => held.key.startsWith("Diagnostics/"))
      .map((held) => held.key)
      .toSorted();
  return {
    server,
    host,
    page,
    refreshes,
    buttons,
    labelled,
    press,
    fields,
    type,
    open,
    unmount: dispose,
  };
}

describe("the Diagnostics page's reads", () => {
  it("open and close with the page", async () => {
    const app = await opened();
    expect(app.open()).toEqual(READS);
    app.unmount();
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(app.open()).toEqual([]);
  });

  it("stay closed for a connection that may not read diagnostics", async () => {
    const app = await opened({
      permissions: AuthAdministrativeClientScopes.filter(
        (scope) => scope !== AuthDiagnosticsReadScope,
      ),
    });
    expect(app.open()).toEqual([]);
    expect(app.host.textContent).toBe(
      "This connection does not have access to diagnostics and usage.",
    );
  });

  it("follow the window picked, each chart on its own", async () => {
    const app = await opened();
    const params = (key: string) =>
      app.server.runtime.resources().find((held) => held.key === key)?.params;
    await app.server.runtime.dispatch(chooseHistoryWindow, app.page().$Id, 3_600_000);
    expect(params("Diagnostics/History")).toMatchObject({
      WindowMs: 3_600_000,
      BucketMs: 300_000,
    });
    expect(params("Diagnostics/Timeline")).toMatchObject({ WindowMs: 900_000, BucketMs: 30_000 });
  });
});

describe("signalling a process", () => {
  const sending = () => {
    const sent: Record<string, unknown>[] = [];
    const state = {
      answer: (): { Signaled: boolean; Message: string | null } => ({
        Signaled: true,
        Message: null,
      }),
    };
    const commands: IEffectStubs = {
      signalProcess: (effect) => {
        sent.push({ Pid: effect.Pid, StartTimeMs: effect.StartTimeMs, Signal: effect.Signal });
        return state.answer();
      },
    };
    return { sent, state, commands };
  };

  it("sends SIGINT at once, and SIGKILL only once confirmed", async () => {
    const { sent, commands } = sending();
    const app = await opened({ commands });
    await app.press(app.labelled("Send SIGINT"));
    expect(sent.splice(0)).toEqual([{ Pid: 41, StartTimeMs: 7, Signal: "SIGINT" }]);
    expect(app.refreshes).toEqual(["Diagnostics/Processes"]);
    await app.press(app.labelled("Send SIGKILL"));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Send SIGKILL to process 41?",
    );
    await app.press(app.buttons("Cancel")[0]);
    expect(sent).toEqual([]);
    await app.press(app.labelled("Send SIGKILL"));
    await app.press(app.buttons("Confirm").at(-1));
    expect(sent).toEqual([{ Pid: 41, StartTimeMs: 7, Signal: "SIGKILL" }]);
    expect(app.server.takeToasts()).toEqual([]);
  });

  it("says when the process had exited, was refused or couldn't be reached", async () => {
    const { state, commands } = sending();
    const app = await opened({ commands });
    state.answer = () => ({ Signaled: false, Message: "41 is not a live descendant." });
    await app.press(app.labelled("Send SIGINT"));
    state.answer = () => ({ Signaled: false, Message: "Access denied." });
    await app.press(app.labelled("Send SIGINT"));
    state.answer = () => {
      throw serverFailure("No permission.");
    };
    await app.press(app.labelled("Send SIGINT"));
    expect(app.server.takeToasts()).toMatchObject([
      { Kind: "info", Title: "Process already exited" },
      { Kind: "error", Title: "Could not send SIGINT", Description: "Access denied." },
      { Kind: "error", Title: "Could not send SIGINT", Description: "No permission." },
    ]);
    expect(app.labelled("Send SIGINT").disabled).toBe(false);
  });

  it("is off for a connection that may only read", async () => {
    const app = await opened({ permissions: [AuthDiagnosticsReadScope] });
    expect(app.labelled("Send SIGINT").disabled).toBe(true);
    expect(app.labelled("Send SIGKILL").disabled).toBe(true);
  });
});

describe("OpenTelemetry export", () => {
  const TRACES = "http://localhost:4318/v1/traces";
  const checking = () => {
    const checked: string[] = [];
    const saved: IWireSettingsPatch[] = [];
    const state = { refuses: false };
    const commands: IEffectStubs = {
      checkEndpoint: (effect) => {
        checked.push(`${effect.Signal} ${effect.Url}`);
        return { _tag: "Accepted", latencyMs: 12 };
      },
      updateServerSettings: (effect) => {
        if (state.refuses) throw serverFailure("No permission.");
        saved.push(effect.Patch);
      },
    };
    return { checked, saved, state, commands };
  };

  it("checks the endpoints in use once, an override before the saved one", async () => {
    const { checked, commands } = checking();
    const app = await opened({
      commands,
      config: config(
        { otlpTracesUrl: TRACES, otlpLogsUrl: "http://saved/logs" },
        {
          otlpLogsUrl: "http://env/logs",
          otlpLogsSource: "environment",
          otlpLogsVariable: "T3CODE_OTLP_LOGS_URL",
        },
      ),
    });
    expect(checked).toEqual([`traces ${TRACES}`, "logs http://env/logs"]);
    await app.server.sendConfig(config({ otlpTracesUrl: "http://other" }));
    await settled();
    expect(checked).toHaveLength(2);
  });

  it("shows each endpoint's state, and Test checks what's typed", async () => {
    const { checked, commands } = checking();
    const app = await opened({ commands, config: config({ otlpTracesUrl: TRACES }) });
    expect(app.host.textContent).toContain("Traces endpointConnected · 12 ms");
    expect(app.host.textContent).toContain("Metrics endpointOff");
    checked.splice(0);
    const metrics = app.fields()[1]!;
    app.type(metrics, "ftp://no");
    expect(app.buttons("Test")[1]!.disabled).toBe(true);
    app.type(metrics, "http://metrics");
    expect(app.host.textContent).toContain("Metrics endpointNot checked");
    await app.press(app.buttons("Test")[1]);
    expect(checked).toEqual(["metrics http://metrics"]);
  });

  it("saves only what changed, and keeps the draft when refused", async () => {
    const { saved, state, commands } = checking();
    const app = await opened({ commands, config: config({ otlpTracesUrl: TRACES }) });
    expect(app.buttons("Save")[0]!.disabled).toBe(true);
    const metrics = app.fields()[1]!;
    app.type(metrics, "http://metrics");
    const submit = async () => {
      app.host
        .querySelector("form")!
        .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
      flush();
      await settled();
      flush();
    };
    state.refuses = true;
    await submit();
    expect(metrics.value).toBe("http://metrics");
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Setting not saved" }]);
    state.refuses = false;
    await submit();
    expect(saved).toEqual([{ observability: { otlpMetricsUrl: "http://metrics" } }]);
    expect(app.host.querySelector('[role="status"]')?.textContent).toBe(
      "Saved. Restart the server to apply.",
    );
  });

  it("puts the saved endpoints back on Discard", async () => {
    const { saved, commands } = checking();
    const app = await opened({ commands, config: config({ otlpTracesUrl: TRACES }) });
    app.type(app.fields()[0]!, "http://other");
    await app.press(app.buttons("Discard")[0]);
    expect(app.fields()[0]!.value).toBe(TRACES);
    expect(saved).toEqual([]);
  });
});
