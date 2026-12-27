import { render } from "@solidjs/web";
import type { ScheduledTask } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { IScheduledTaskList } from "./Infrastructure/scheduledTasks";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { ScheduledTasksSettings } from "./ScheduledTasksSettings";
import { openView } from "./Settings";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const PAGE = { Kind: "settings", Page: "scheduled-tasks" } as const;

const task = (more: Record<string, unknown> = {}) =>
  ({
    id: "task-1",
    title: "Nightly",
    prompt: "Check it",
    enabled: true,
    projectId: "project-1",
    threadId: null,
    threadMode: "new_thread",
    sendMode: "queue",
    schedule: { type: "interval", everyMs: 900_000 },
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "devReplay", model: "showcase" },
    runtimeMode: "full-access",
    interactionMode: "default",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    ...more,
  }) as unknown as ScheduledTask;

const webhookTask = task({
  schedule: { type: "webhook", signature: null },
  webhook: { path: "/hooks/fake-token", url: null, hasSecret: false },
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function opened(
  given: {
    list?: Partial<IScheduledTaskList>;
    tasks?: ScheduledTask[];
    connection?: string;
    commands?: IEffectStubs;
  } = {},
) {
  const list: IScheduledTaskList = {
    Data: { tasks: given.tasks ?? [task()] } as unknown as IScheduledTaskList["Data"],
    Error: null,
    ...given.list,
  };
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      ...given.commands,
    },
    resources: {
      exposes: { "ScheduledTasks/List": list },
      statuses: {
        "Shell/Stream": { state: "live", detail: given.connection ?? "connected" },
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()], WIRE_SETTINGS);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: { platform: { os: "windows" }, capabilities: {} },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
      threads: [],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.runtime.dispatch(openView, server.envId(), PAGE);
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ScheduledTasksSettings state={server.environment().Local.ScheduledTasksPage!} />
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
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const named = (text: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(
      (found) => found.textContent.trim() === text,
    );
  const labelled = (label: string) =>
    document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  const choose = async (item: string, title = "Nightly") => {
    await press(labelled(`Actions for ${title}`));
    await press(named(item));
  };
  return { server, host, press, named, labelled, choose, unmount: dispose };
}

describe("the Scheduled tasks list", () => {
  it("reads while the page is open and closes with it", async () => {
    const app = await opened();
    const reads = () => app.server.runtime.resources().map((held) => held.key);
    expect(app.host.textContent).toContain("Every 15 min");
    expect(reads()).toContain("ScheduledTasks/List");
    app.unmount();
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(reads()).not.toContain("ScheduledTasks/List");
  });

  it("shows a failed read in place of the tasks", async () => {
    const app = await opened({ list: { Data: null, Error: "The list is unavailable." } });
    expect(app.host.textContent).toContain("Could not load scheduled tasks");
    expect(app.host.textContent).toContain("The list is unavailable.");
  });

  it("hides the tasks while the server is away", async () => {
    const app = await opened({ connection: "backoff" });
    expect(app.host.textContent).toContain("Environment disconnected");
    expect(app.host.textContent).not.toContain("Nightly");
  });

  it("offers examples only when there are no tasks", async () => {
    expect((await opened()).host.textContent).not.toContain("Start from an example");
    const empty = await opened({ tasks: [] });
    expect(empty.host.textContent).toContain("Start from an example");
  });
});

describe("changing a task", () => {
  it("turns off, runs, and deletes only once confirmed", async () => {
    const sent: string[] = [];
    const app = await opened({
      commands: { changeScheduledTask: ({ Change }) => void sent.push(Change) },
    });
    await app.press(app.labelled("Enable Nightly"));
    await app.choose("Run now");
    await app.choose("Delete");
    expect(document.body.textContent).toContain('Delete "Nightly"?');
    expect(sent).toEqual(["disable", "run"]);
    await app.press(app.named("Confirm"));
    expect(sent).toEqual(["disable", "run", "delete"]);
  });

  it("toasts a refusal and frees the row", async () => {
    const app = await opened({
      commands: {
        changeScheduledTask: () => {
          throw serverFailure("The task is running.");
        },
      },
    });
    await app.press(app.labelled("Enable Nightly"));
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Could not update scheduled task" }]);
    expect(app.server.environment().Local.ScheduledTasksPage?.Changing).toEqual([]);
  });
});

describe("the task editor", () => {
  it("stays open with a refusal and closes once saved", async () => {
    let refusal: string | null = "That project is gone.";
    const app = await opened({
      commands: { saveScheduledTask: () => refusal },
    });
    await app.choose("Edit");
    await app.press(app.named("Save task"));
    expect(document.querySelector("[role=alert]")?.textContent).toContain("That project is gone.");
    expect(app.server.takeToasts()).toEqual([]);
    refusal = null;
    await app.press(app.named("Save task"));
    expect(app.named("Save task")).toBeUndefined();
  });
});

describe("a webhook task's address", () => {
  it("never reaches main state or the record stream", async () => {
    const records: string[] = [];
    const app = await opened({
      tasks: [webhookTask],
      commands: { changeScheduledTask: () => {} },
    });
    app.server.runtime.on("record", (record) => records.push(JSON.stringify(record)));
    await app.choose("Edit");
    const shown = document.querySelector<HTMLInputElement>('[aria-label="Webhook URL"]');
    expect(shown?.value).toContain("fake-token");
    await app.press(app.named("Rotate"));
    await app.press(app.named("Confirm"));
    expect(records.length).toBeGreaterThan(0);
    expect(records.join()).not.toContain("fake-token");
    expect(JSON.stringify(app.server.runtime.state)).not.toContain("fake-token");
  });
});
