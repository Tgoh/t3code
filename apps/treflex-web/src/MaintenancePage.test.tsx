import { render } from "@solidjs/web";
import type { DatabaseStorageStatus, StorageCleanupReport } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { ILastCleanup } from "./Infrastructure/maintenance";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { MaintenanceSettings } from "./MaintenanceSettings";
import { openView } from "./Settings";
import { configSnapshot, connect, type IEffectStubs, WIRE_SETTINGS } from "./testing/server";

const PAGE = { Kind: "settings", Page: "maintenance" } as const;
const GIB = 1024 ** 3;

const report = (more: Partial<StorageCleanupReport> = {}): StorageCleanupReport => ({
  trigger: "manual",
  startedAt: "1970-01-01T00:00:00.000Z",
  finishedAt: "1970-01-01T00:00:00.000Z",
  entries: [],
  counts: { removed: 0, kept: 0, failed: 0 },
  omittedCount: 0,
  bytesFreed: 0,
  ...more,
});

const entry = (
  more: Partial<StorageCleanupReport["entries"][number]>,
): StorageCleanupReport["entries"][number] => ({
  kind: "logs",
  outcome: "removed",
  reason: "Older than 1 day.",
  path: null,
  projectPath: null,
  threadId: null,
  threadTitle: null,
  bytes: null,
  files: null,
  ...more,
});

const freed = (more: Partial<DatabaseStorageStatus> = {}): DatabaseStorageStatus => ({
  databaseBytes: 7 * GIB,
  reclaimableBytes: 2 * GIB,
  incrementalVacuumEnabled: false,
  compactCommand: "t3 doctor --compact",
  canReclaim: true,
  ...more,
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

interface IOpenedWith {
  commands?: IEffectStubs;
  capabilities?: Record<string, boolean>;
  settings?: Record<string, unknown>;
  cleanup?: ILastCleanup;
  database?: DatabaseStorageStatus;
}

const config = ({ capabilities, settings }: IOpenedWith) => {
  const snapshot = configSnapshot([], { ...WIRE_SETTINGS, ...settings });
  return {
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: {
        capabilities: capabilities ?? {
          storageCleanup: true,
          storageCleanupRun: true,
          databaseStorage: true,
        },
      },
    },
  };
};

async function opened(given: IOpenedWith = {}) {
  const server = await connect({
    commands: { storedClientSettings: () => ({}), ...given.commands },
    resources: {
      exposes: {
        ...(given.cleanup === undefined ? {} : { "Maintenance/Cleanup": given.cleanup }),
        ...(given.database === undefined ? {} : { "Maintenance/Database": given.database }),
      },
    },
  });
  await server.sendConfig(config(given));
  await server.runtime.dispatch(openView, server.envId(), PAGE);
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <MaintenanceSettings state={server.environment().Local.MaintenancePage!} />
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
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((found) => found.textContent.trim() === text);
  const labelled = <T extends HTMLElement = HTMLElement>(label: string) =>
    document.querySelector<T>(`[aria-label="${label}"]`)!;
  const press = async (element: HTMLElement | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const row = (id: string) => document.querySelector(`[data-setting-id="${id}"]`)?.textContent;
  const open = () =>
    server.runtime
      .resources()
      .map((held) => held.key)
      .filter((key) => key.startsWith("Maintenance/"));
  return { server, host, button, labelled, press, row, open, unmount: dispose };
}

const LOGS = { storageCleanup: { ...WIRE_SETTINGS.storageCleanup, logsAfterDays: 1 } };

describe("the Maintenance page's live reads", () => {
  it("open only where the server has them, once its config says so, and close with the page", async () => {
    const app = await opened({ capabilities: {} });
    expect(app.open()).toEqual([]);
    expect(app.row("storageDeleteNow")).toBeUndefined();
    expect(app.host.textContent).toContain("Update the selected environments");
    await app.server.sendConfig(config({}));
    await settled();
    expect(app.open().toSorted()).toEqual(["Maintenance/Cleanup", "Maintenance/Database"]);
    app.unmount();
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(app.open()).toEqual([]);
  });
});

describe("Delete now", () => {
  it("needs a cleanup rule, and a project's own rule counts", async () => {
    const none = await opened();
    expect(none.button("Delete now")?.disabled).toBe(true);
    expect(none.row("storageDeleteNow")).toContain("Turn on a cleanup rule to use this.");
    const rules = {
      worktreeKeepWhen: "uncommitted-changes",
      worktreeAfterDays: null,
      worktreeSettledAfterDays: null,
      worktreeOnMerge: true,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
    };
    await none.server.sendConfig(
      config({
        settings: {
          projectSettingsOverrides: { "project-1": { worktreeCleanup: { mode: "custom", rules } } },
        },
      }),
    );
    flush();
    expect(none.button("Delete now")?.disabled).toBe(false);
  });

  it("runs once however often it's pressed, and toasts a refusal or the first failed item", async () => {
    let runs = 0;
    let answer = () => report();
    const app = await opened({
      settings: LOGS,
      commands: {
        runCleanup: () => {
          runs += 1;
          return answer();
        },
      },
    });
    app.button("Delete now")!.click();
    await app.press(app.button("Delete now"));
    expect(runs).toBe(1);
    expect(app.server.takeToasts()).toEqual([]);
    answer = () =>
      report({
        entries: [entry({}), entry({ outcome: "failed", reason: "The file is in use." })],
        counts: { removed: 1, kept: 0, failed: 1 },
      });
    await app.press(app.button("Delete now"));
    answer = () => {
      throw serverFailure("No permission.");
    };
    await app.press(app.button("Delete now"));
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Cleanup failed on Test", Description: "The file is in use." },
      { Title: "Could not run cleanup on Test", Description: "No permission." },
    ]);
  });

  it("lists what the last run did", async () => {
    const app = await opened({
      settings: LOGS,
      cleanup: {
        Failed: false,
        Report: report({
          bytesFreed: 2048,
          counts: { removed: 1, kept: 1, failed: 1 },
          omittedCount: 3,
          entries: [
            entry({ files: 2, bytes: 2048 }),
            entry({
              kind: "worktree",
              outcome: "failed",
              reason: "The folder is in use.",
              path: "C:\\trees\\one",
              threadId: "thread-1" as never,
              threadTitle: "A thread",
              bytes: 10,
            }),
          ],
        }),
      },
    });
    expect(app.row("storageDeleteNow")).toContain(
      "Last run just now. 2.00 KB recovered. 1 item couldn't be removed.",
    );
    const fold = [...document.querySelectorAll("button")].find((found) =>
      found.textContent.startsWith("Last run"),
    );
    expect(fold?.textContent).toBe("Last run1 removed, 1 kept, 1 failed");
    await app.press(fold);
    const text = app.host.textContent;
    expect(text).toContain("2 files · 2.00 KB");
    expect(text).toContain("oneThe folder is in use.MachineTestFolderC:\\trees\\oneThreadA thread");
    expect(text).not.toContain("10 B");
    expect(text).toContain("Test: 3 more results.");
  });
});

describe("Reclaim freed database space", () => {
  it("shows only from 1 GiB, and stays dismissed", async () => {
    const small = await opened({ database: freed({ reclaimableBytes: GIB - 1 }) });
    expect(small.host.textContent).not.toContain("Reclaim freed database space");
    const dismissed: string[] = [];
    const app = await opened({
      database: freed(),
      commands: {
        dismissDatabaseNotice: (effect) => void dismissed.push(effect.EnvironmentId),
      },
    });
    expect(app.host.textContent).toContain("2.0 GiB on Test");
    await app.press(app.button("Dismiss"));
    expect(app.host.textContent).not.toContain("Reclaim freed database space");
    expect(dismissed).toEqual([app.server.environment().EnvironmentId]);
  });

  it("asks before the server restarts, then waits for it unless it refuses", async () => {
    let asked = 0;
    let refuses = true;
    const app = await opened({
      database: freed(),
      commands: {
        reclaimDatabase: () => {
          asked += 1;
          if (refuses) throw serverFailure("Agents are running.");
        },
      },
    });
    await app.press(app.button("Reclaim"));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "It will be offline for about 3 min. Running agents stop when it restarts.",
    );
    expect(asked).toBe(0);
    await app.press(app.button("Restart and reclaim"));
    expect(app.server.takeToasts().at(-1)).toMatchObject({
      Title: "Could not reclaim space on Test",
      Description: "Agents are running.",
    });
    refuses = false;
    await app.press(app.button("Reclaim"));
    await app.press(app.button("Restart and reclaim"));
    expect(asked).toBe(2);
    expect(app.button("Restarting…")?.disabled).toBe(true);
  });

  it("gives the command where the server can't restart itself", async () => {
    const app = await opened({ database: freed({ canReclaim: false }) });
    expect(app.button("Reclaim")).toBeUndefined();
    expect(app.host.textContent).toContain("t3 doctor --compact");
  });
});

describe("the advanced background activity dialog", () => {
  const type = (field: HTMLInputElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    flush();
  };

  it("saves an interval, clamps it, and goes back to the saved one when refused", async () => {
    const sent: IWireSettingsPatch[] = [];
    let refuses = false;
    const app = await opened({
      settings: {
        backgroundActivity: {
          schemaVersion: 1,
          profile: "custom",
          baseProfile: "performance",
          overrides: {},
        },
        backgroundActivityProfile: "performance",
      },
      commands: {
        updateServerSettings: (effect) => {
          if (refuses) throw serverFailure("No permission.");
          sent.push(effect.Patch);
        },
      },
    });
    await app.press(app.labelled("Background activity profile"));
    const option = (text: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (found) => found.textContent === text,
      );
    await app.press(option("Advanced"));
    await app.press(app.labelled("Shared background policy"));
    const saver = option("Battery saver");
    expect(saver?.closest("dialog")).not.toBeNull();
    for (const type of ["pointerdown", "pointerup"]) {
      saver?.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0 }));
      flush();
    }
    await app.press(saver);
    expect(document.querySelector("dialog[open]")).not.toBeNull();
    expect(sent.splice(0)).toMatchObject([
      { backgroundActivity: { profile: "custom", baseProfile: "battery-saver" } },
    ]);
    const field = app.labelled<HTMLInputElement>("Active host power interval in seconds");
    expect(field.value).toBe("30");
    type(field, "2");
    await settled();
    expect(field.value).toBe("5");
    expect(sent).toMatchObject([
      {
        backgroundActivity: {
          profile: "custom",
          baseProfile: "performance",
          overrides: { hostPowerMonitorActiveInterval: { value: 5_000 } },
        },
      },
    ]);
    refuses = true;
    type(field, "60");
    await settled();
    flush();
    expect(field.value).toBe("30");
    type(field, "soon");
    expect(field.value).toBe("30");
  });
});
