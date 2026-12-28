import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { DETAILS_ITEMS } from "./detailsItems";
import { selectThread } from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import {
  autoRefreshLimits,
  openView,
  saveServerSettings,
  showDetailsItem,
  toggleModelFavorite,
  updateAllProviders,
  updateProvider,
  updateServerSettings,
  writeSetting,
} from "./Settings";
import {
  configSnapshot,
  connect,
  type ITestServer,
  replayProvider,
  wireProvider,
} from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";

function settingsServer() {
  const calls: Array<{ Type: string; [key: string]: unknown }> = [];
  let settings = { favorites: [], sidebarAutoSettleAfterDays: 7 } as Record<string, unknown>;
  let client = { toolCallVisibility: "showAll" } as Record<string, unknown>;
  let stream: ((item: Record<string, unknown>) => Promise<unknown>) | null = null;
  const commands = {
    refreshProviders: (effect: { Automatic: boolean }) => {
      calls.push({ Type: "refreshProviders", Automatic: effect.Automatic });
    },
    updateServerSettings: async (effect: { Patch: object; InstanceMutation: unknown }) => {
      calls.push({
        Type: "updateServerSettings",
        Patch: effect.Patch,
        Mutation: effect.InstanceMutation,
      });
      settings = { ...settings, ...effect.Patch };
      await stream?.({ version: 1, type: "settingsUpdated", payload: { settings } });
      return settings;
    },
    storedClientSettings: () => client,
    storeClientSettings: (effect: { Settings: Record<string, unknown> }) => {
      calls.push({ Type: "storeClientSettings", Settings: effect.Settings });
      client = effect.Settings;
    },
    threadCommand: (effect: { Command: IThreadCommand }) => {
      calls.push({ Type: "threadCommand", Command: effect.Command });
    },
  };
  return {
    calls,
    commands,
    streamTo: (send: (item: Record<string, unknown>) => Promise<unknown>) => {
      stream = send;
    },
    snapshot: () => ({
      version: 1,
      type: "snapshot",
      config: {
        settings: { ...settings },
        providers: [],
        keybindings: [],
        issues: [],
        keybindingsConfigPath: "/home/keybindings.json",
        availableEditors: [],
      },
    }),
  };
}

const claude = (left: number) => ({
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  usageLimits: { checkedAt: "2026-11-17T00:00:00.000Z", windows: [{ usedPercent: 100 - left }] },
});

describe("writing to the server", () => {
  it("a favorite toggle saves the opposite of the server's list and holds the settings the stream returns", async () => {
    const saved: Array<{ Model: string; Favorite: boolean }> = [];
    const server: ITestServer = await connect({
      commands: {
        updateServerSettings: async (effect) => {
          const [change] = effect.Patch.setModelFavorites!;
          saved.push({ Model: change!.model, Favorite: change!.favorite });
          const settings = {
            favorites: change!.favorite
              ? [{ provider: change!.provider, model: change!.model }]
              : [],
          };
          await server.sendConfig({ version: 1, type: "settingsUpdated", payload: { settings } });
          return settings;
        },
      },
    });
    await server.runtime.dispatch(toggleModelFavorite, server.envId(), "devReplay", "showcase");
    expect(server.environment().Replica.ModelFavorites).toEqual([
      { Provider: "devReplay", Model: "showcase" },
    ]);
    await server.runtime.dispatch(toggleModelFavorite, server.envId(), "devReplay", "showcase");
    expect(saved).toEqual([
      { Model: "showcase", Favorite: true },
      { Model: "showcase", Favorite: false },
    ]);
    expect(server.environment().Replica.ModelFavorites).toEqual([]);
  });
});

describe("settings and usage", () => {
  it("open over the thread, keep the address, load both stores, and close on a thread pick", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    await server.sendConfig(fake.snapshot());
    await server.runtime.dispatch(openView, server.envId(), {
      Kind: "settings",
      Page: "snap-shot",
    });
    await settled();
    expect(server.environment().Local.View).toEqual({ Kind: "settings", Page: "general" });
    expect(server.address.view).toEqual({ Kind: "settings", Page: "general" });
    expect(server.environment().Replica.Config?.settings.sidebarAutoSettleAfterDays).toBe(7);
    expect(server.environment().Local.ClientSettings?.toolCallVisibility).toBe("showAll");
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(server.environment().Local.View).toBeNull();
    expect(server.address.view).toBeNull();
    expect(server.address.thread).toBe(THREAD_ID);
  });

  it("reopen the page in the address on load", async () => {
    const fake = settingsServer();
    const server = await connect({
      commands: {
        ...fake.commands,
        address: () => ({
          Thread: null,
          NewThreadIn: null,
          View: { Kind: "settings", Page: "providers" },
        }),
      },
    });
    await settled();
    expect(server.environment().Local.View).toEqual({ Kind: "settings", Page: "providers" });
    expect(server.environment().Local.ClientSettings?.toolCallVisibility).toBe("showAll");
  });

  it("send a server row's patch and hold what the stream returns, and merge a client row into the whole stored object", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    fake.streamTo(server.sendConfig);
    await server.sendConfig(fake.snapshot());
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "threads" });
    await settled();
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "server",
      Patch: { sidebarAutoSettleAfterDays: null },
    });
    expect(fake.calls.filter((call) => call.Type === "updateServerSettings")).toEqual([
      { Type: "updateServerSettings", Patch: { sidebarAutoSettleAfterDays: null }, Mutation: null },
    ]);
    expect(server.environment().Replica.Config?.settings.sidebarAutoSettleAfterDays).toBeNull();
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { timestampFormat: "24-hour" },
    });
    expect(fake.calls.at(-1)).toEqual({
      Type: "storeClientSettings",
      Settings: { toolCallVisibility: "showAll", timestampFormat: "24-hour" },
    });
    expect(server.environment().Local.ClientSettings?.timestampFormat).toBe("24-hour");
    const sent = fake.calls.length;
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "device",
      Patch: { PanelAnimation: 0 },
    });
    expect(server.device.Preferences.PanelAnimation).toBe(0);
    expect(fake.calls).toHaveLength(sent);
  });

  it("follow the config stream in the composer's provider list and favorites", async () => {
    const server = await connect();
    const offered = () =>
      server.environment().Replica.Providers.map((provider) => ({
        Id: provider.InstanceId,
        Models: provider.Models.map((model) => model.Slug),
      }));
    const codex = (extra: Record<string, unknown> = {}) =>
      wireProvider(
        "codex",
        [
          { slug: "gpt-5.4", name: "GPT-5.4", isDefault: true },
          { slug: "gpt-5.5", name: "GPT-5.5" },
        ],
        extra,
      );
    await server.sendConfig({
      version: 1,
      type: "providerStatuses",
      payload: { providers: [replayProvider(), codex()] },
    });
    expect(offered()).toEqual([
      { Id: "devReplay", Models: ["showcase"] },
      { Id: "codex", Models: ["gpt-5.4", "gpt-5.5"] },
    ]);
    const held = server.environment().Replica.Providers;
    await server.sendConfig({
      version: 1,
      type: "providerStatuses",
      payload: { providers: [replayProvider({ checkedAt: "2026-11-18T00:00:00.000Z" }), codex()] },
    });
    expect(server.environment().Replica.Providers).toBe(held);
    await server.sendConfig({
      version: 1,
      type: "providerStatuses",
      payload: {
        providers: [replayProvider({ availability: "unavailable" }), codex({ enabled: true })],
      },
    });
    expect(offered()).toEqual([{ Id: "codex", Models: ["gpt-5.4", "gpt-5.5"] }]);
    await server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: {
        settings: {
          favorites: [{ provider: "codex", model: "gpt-5.5" }],
          providerModelPreferences: { codex: { hiddenModels: ["gpt-5.4"], modelOrder: [] } },
        },
      },
    });
    expect(offered()).toEqual([{ Id: "codex", Models: ["gpt-5.5"] }]);
    expect(server.environment().Replica.ModelFavorites).toEqual([
      { Provider: "codex", Model: "gpt-5.5" },
    ]);
  });

  it("leave a settings write's reply to the stream, which may already hold a later change", async () => {
    let reply!: () => void;
    const server = await connect({
      commands: {
        updateServerSettings: () =>
          new Promise((resolve) => {
            reply = () => resolve({ favorites: [], sidebarAutoSettleAfterDays: 5 });
          }),
      },
    });
    const writing = server.runtime.dispatch(updateServerSettings, server.envId(), {
      sidebarAutoSettleAfterDays: 5,
    } as never);
    await settled();
    for (const days of [5, 3]) {
      await server.sendConfig({
        version: 1,
        type: "settingsUpdated",
        payload: { settings: { favorites: [], sidebarAutoSettleAfterDays: days } },
      });
    }
    reply();
    await writing;
    expect(server.environment().Replica.Config?.settings.sidebarAutoSettleAfterDays).toBe(3);
  });

  it("say so when the server refuses new snooze options, which the row then takes back", async () => {
    let refusal: string | null = "settings.json is read-only";
    const server = await connect({
      commands: {
        updateServerSettings: () => {
          if (refusal !== null) throw serverFailure(refusal);
        },
      },
    });
    const save = () =>
      server.runtime.dispatch(saveServerSettings, server.envId(), {
        snoozePresets: [{ kind: "after", minutes: 45 }],
      });
    expect(await save()).toBe(false);
    expect(server.takeToasts().map((toast) => [toast.Title, toast.Description])).toEqual([
      ["Setting not saved", "settings.json is read-only"],
    ]);
    refusal = null;
    expect(await save()).toBe(true);
    expect(server.takeToasts()).toEqual([]);
  });

  it("follow the config stream, so a provider push replaces the limits held since the snapshot", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    const usedPercent = () =>
      (server.environment().Replica.Config?.providers[0] as ReturnType<typeof claude> | undefined)
        ?.usageLimits.windows[0]?.usedPercent;
    const snapshot = fake.snapshot();
    await server.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, providers: [claude(82)] },
    });
    expect(usedPercent()).toBe(18);
    await server.sendConfig({
      version: 1,
      type: "providerStatuses",
      payload: { providers: [claude(61)] },
    });
    expect(usedPercent()).toBe(39);
    await server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: { settings: { favorites: [], sidebarAutoSettleAfterDays: 3 } },
    });
    expect(server.environment().Replica.Config?.settings.sidebarAutoSettleAfterDays).toBe(3);
    expect(usedPercent()).toBe(39);
  });

  it("holds the usage-limit hubs the stream reports, through a reconnect's snapshot, until it reports none", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    const hub = {
      id: "hub-1",
      kind: "cliproxy",
      label: "Hub",
      checkedAt: "2026-11-17T00:00:00.000Z",
      accounts: [],
    };
    const held = () => server.environment().Replica.Config?.usageLimitSources;
    await server.sendConfig({
      version: 1,
      type: "usageLimitSourcesUpdated",
      payload: { sources: [hub] },
    });
    expect(held()).toEqual([hub]);
    const first = held();
    await server.sendConfig({
      version: 1,
      type: "usageLimitSourcesUpdated",
      payload: { sources: [{ ...hub }] },
    });
    expect(held()).toBe(first);
    await server.sendConfig(fake.snapshot());
    expect(held()).toEqual([hub]);
    await server.sendConfig({
      version: 1,
      type: "usageLimitSourcesUpdated",
      payload: { sources: [] },
    });
    expect(held()).toBeUndefined();
  });

  it("holds the machine's pressure through a reconnect only from a server that reports when it ends", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    const held = () => server.environment().Replica.Config?.hostPressure;
    const calm = { memory: "none", cpu: "none", io: "none", disk: "none" };
    const pressure = { ...calm, memory: "severe" };
    const push = (payload: object) =>
      server.sendConfig({ version: 1, type: "hostPressureUpdated", payload });
    const snapshot = (reports: boolean) => {
      const next = fake.snapshot();
      const environment = { capabilities: { hostPressure: reports } };
      return { ...next, config: { ...next.config, environment } };
    };
    await server.sendConfig(snapshot(true));
    await push(pressure);
    await push(calm);
    expect(held()).toBeUndefined();
    await push(pressure);
    await server.sendConfig(snapshot(true));
    expect(held()).toEqual(pressure);
    await server.sendConfig(snapshot(false));
    expect(held()).toBeUndefined();
  });

  it("details items chosen together are all kept", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { threadDetailsItems: {}, threadDetailsUsageEnabled: false },
    });
    const items = DETAILS_ITEMS.filter((item) => !item.Default);
    await Promise.all(
      items.map((item) => server.runtime.dispatch(showDetailsItem, server.envId(), item, true)),
    );
    expect(server.environment().Local.ClientSettings?.threadDetailsItems).toEqual({
      tasks: true,
      usage: true,
      context: true,
      machineLoad: true,
    });
  });

  it("Update all updates each one-click provider together, toasts the outcome, and leaves the rest to the stream", async () => {
    const behind = (driver: string, command: string) =>
      wireProvider(driver, [], {
        versionAdvisory: {
          status: "behind_latest",
          currentVersion: "1.0.0",
          latestVersion: "1.1.0",
          updateCommand: command,
          canUpdate: true,
          checkedAt: null,
          message: null,
        },
      });
    const finished = (driver: string, status: string) =>
      wireProvider(driver, [], {
        updateState: { status, startedAt: null, finishedAt: null, message: null, output: null },
      });
    const sent: unknown[] = [];
    const server = await connect({
      commands: {
        updateProvider: (effect: {
          Driver: string;
          InstanceId: string;
          TargetVersion: unknown;
        }) => {
          sent.push({ ...effect });
          if (effect.Driver === "claudeAgent") throw serverFailure("npm exited 1");
          return [finished("codex", "succeeded")];
        },
      },
    });
    await server.sendConfig(
      configSnapshot([behind("codex", "npm i codex"), behind("claudeAgent", "npm i claude")]),
    );
    const held = server.environment().Replica.Config?.providers;
    await server.runtime.dispatch(updateAllProviders, server.envId());
    expect(sent).toEqual([
      expect.objectContaining({ Driver: "codex", InstanceId: "codex", TargetVersion: null }),
      expect.objectContaining({ Driver: "claudeAgent", InstanceId: "claudeAgent" }),
    ]);
    expect(server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "1 of 2 provider updates failed",
        Description: "Test · Claude: npm exited 1",
      },
    ]);
    expect(server.environment().Replica.Config?.providers).toBe(held);
  });

  it("a provider's own update sends its target version, toasts a refusal, and skips one already running", async () => {
    const sent: unknown[] = [];
    const server = await connect({
      commands: {
        updateProvider: (effect: { InstanceId: string; TargetVersion: unknown }) => {
          sent.push({ InstanceId: effect.InstanceId, TargetVersion: effect.TargetVersion });
          throw serverFailure("Updates are managed by your organization.");
        },
      },
    });
    await server.sendConfig(
      configSnapshot([
        wireProvider("codex", []),
        wireProvider("claudeAgent", [], {
          updateState: {
            status: "running",
            startedAt: null,
            finishedAt: null,
            message: null,
            output: null,
          },
        }),
      ]),
    );
    await server.runtime.dispatch(updateProvider, server.envId(), "codex", "1.0.5");
    await server.runtime.dispatch(updateProvider, server.envId(), "claudeAgent", null);
    expect(sent).toEqual([{ InstanceId: "codex", TargetVersion: "1.0.5" }]);
    expect(server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Could not update Codex",
        Description: "Updates are managed by your organization.",
      },
    ]);
  });

  it("the header's limits refresh asks the server to re-probe, and leaves the result to the stream", async () => {
    const fake = settingsServer();
    const server = await connect({ commands: fake.commands });
    await server.runtime.dispatch(autoRefreshLimits, server.envId());
    expect(fake.calls.filter((call) => call.Type === "refreshProviders")).toEqual([
      { Type: "refreshProviders", Automatic: true },
    ]);
    expect(fake.calls.some((call) => call.Type === "serverConfig")).toBe(false);
  });
});
