import {
  ClientServerSettingsPatch,
  ClientSettingsSchema,
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceMutation,
  ServerSettings,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import type {
  IWireClientSettings,
  IWireServerConfig,
  IWireServerSettings,
} from "./Infrastructure/settings";
import { keybindingGroups } from "./keybindingRows";
import {
  allBuiltInHidden,
  bulkHiddenPatch,
  filterModels,
  hasIdleCompactionOverride,
  INSTANCE_IDLE_COMPACTION_OPTIONS,
  instanceIdleCompaction,
  instanceIdleCompactionWrite,
  modelFavoritePatch,
  modelHiddenPatch,
  modelMovePatch,
  providerEnabledWrite,
  providerHeadline,
  providerRows,
  usageAccessDescription,
  usageAccessWrite,
} from "./providerSettings";
import {
  builtSettingsPage,
  descriptionParts,
  type IServerCapabilities,
  type ISettingRow,
  type ISettingsHeld,
  type ISettingsSection,
  RETENTION_OFF,
  rowDescription,
  rowReset,
  searchSettings,
  SETTINGS_SECTIONS,
  settingRows,
  settingsPageOf,
  settingsSearchItems,
  shownRows,
  unsupportedNote,
} from "./settingsPages";
import { niceScale, smoothPath } from "./usageChart";

const encodeServerSettings = Schema.encodeSync(Schema.toCodecJson(ServerSettings));
const encodeClientSettings = Schema.encodeSync(Schema.toCodecJson(ClientSettingsSchema));
const decodeClientDefaults = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeMutation = Schema.decodeUnknownSync(Schema.toCodecJson(ProviderInstanceMutation));

const serverSettings = (patch: Record<string, unknown> = {}): IWireServerSettings =>
  ({
    ...(encodeServerSettings(DEFAULT_SERVER_SETTINGS) as object),
    ...patch,
  }) as IWireServerSettings;
const clientSettings = (patch: Record<string, unknown> = {}): IWireClientSettings =>
  encodeClientSettings(decodeClientDefaults(patch)) as IWireClientSettings;
const held = (
  server = serverSettings(),
  client = clientSettings(),
  capabilities: Record<string, boolean> = {},
): ISettingsHeld => ({
  Server: server,
  Client: client,
  Capabilities: capabilities as unknown as IServerCapabilities,
});

const decodePatch = Schema.decodeUnknownSync(Schema.toCodecJson(ClientServerSettingsPatch));
const decodeClient = Schema.decodeUnknownSync(Schema.toCodecJson(ClientSettingsSchema));

const row = (id: string): ISettingRow => settingRows().find((entry) => entry.Id === id)!;
const cleanup = (): ISettingsSection =>
  SETTINGS_SECTIONS.worktrees.find((section) => section.Title === "Cleanup")!;

describe("settings rows", () => {
  it("read stock's defaults and write a patch its schema accepts, to the store stock writes", () => {
    const serverKeys = new Set(Object.keys(ServerSettings.fields));
    for (const entry of settingRows()) {
      const value = entry.Read(held());
      expect(value, entry.Id).not.toBeNull();
      const write = entry.Write(value!, held());
      if (write.Store === "server") {
        expect(() => decodePatch(write.Patch), entry.Id).not.toThrow();
        for (const key of Object.keys(write.Patch)) expect(serverKeys.has(key), key).toBe(true);
      } else {
        const next = { ...clientSettings(), ...write.Patch };
        expect(() => decodeClient(next), entry.Id).not.toThrow();
        for (const key of Object.keys(write.Patch)) expect(serverKeys.has(key), key).toBe(false);
      }
    }
  });

  it("offer only values the schema accepts in each select", () => {
    for (const entry of settingRows()) {
      if (entry.Control.Kind !== "select") continue;
      for (const option of entry.Control.Options) {
        const write = entry.Write(option.Value, held());
        if (write.Store === "server")
          expect(() => decodePatch(write.Patch), entry.Id).not.toThrow();
        else
          expect(
            () => decodeClient({ ...clientSettings(), ...write.Patch }),
            entry.Id,
          ).not.toThrow();
      }
    }
  });

  it("map the auto-settle switch to seven days or null, and clamp the day count", () => {
    expect(row("sidebarAutoSettleEnabled").Write(false, held())).toEqual({
      Store: "server",
      Patch: { sidebarAutoSettleAfterDays: null },
    });
    expect(row("sidebarAutoSettleEnabled").Write(true, held())).toEqual({
      Store: "server",
      Patch: { sidebarAutoSettleAfterDays: 7 },
    });
    expect(row("sidebarAutoSettleAfterDays").Write(400, held())).toEqual({
      Store: "server",
      Patch: { sidebarAutoSettleAfterDays: 90 },
    });
    const off = held(serverSettings({ sidebarAutoSettleAfterDays: null }));
    expect(row("sidebarAutoSettleEnabled").Read(off)).toBe(false);
    expect(row("sidebarAutoSettleAfterDays").Visible?.(off)).toBe(false);
  });

  it("read a null workspace mode as Default and write Default back as null", () => {
    const workspace = row("defaultThreadEnvMode");
    expect(workspace.Read(held(serverSettings({ defaultThreadEnvMode: null })))).toBe("");
    expect(workspace.Read(held(serverSettings({ defaultThreadEnvMode: "worktree" })))).toBe(
      "worktree",
    );
    expect(workspace.Write("", held())).toEqual({
      Store: "server",
      Patch: { defaultThreadEnvMode: null },
    });
  });

  it("read and write idle compaction in the form each server stores, offering Never only where it can be stored", () => {
    const idle = row("idleCompaction");
    const modern = held(serverSettings({ compactIdleThreads: false, idleCompaction: "off" }));
    const modeInLegacyField = held(serverSettings({ compactIdleThreads: "beforeCacheExpires" }));
    const booleanOnly = held(serverSettings({ compactIdleThreads: true }));
    expect([modern, modeInLegacyField, booleanOnly].map((entry) => idle.Read(entry))).toEqual([
      "off",
      "beforeCacheExpires",
      "beforeCacheExpires",
    ]);
    expect(idle.Write("beforeCacheExpires", modern).Patch).toEqual({
      idleCompaction: "beforeCacheExpires",
    });
    expect(idle.Write("off", modeInLegacyField).Patch).toEqual({ compactIdleThreads: "off" });
    expect(idle.Write("onReturn", booleanOnly).Patch).toEqual({ compactIdleThreads: false });
    const never =
      idle.Control.Kind === "select"
        ? idle.Control.Options.find((option) => option.Value === "off")
        : undefined;
    expect(
      [modern, modeInLegacyField, booleanOnly].map((entry) => never?.Disabled?.(entry)),
    ).toEqual([false, false, true]);
    expect(idle.Default).toBe("onReturn");
    expect(
      SETTINGS_SECTIONS.providers.flatMap((section) => section.Rows.map((entry) => entry.Id)),
    ).toContain("idleCompaction");
  });

  it("read and write the default diff file state as stock's collapsed flag", () => {
    const state = row("diffFilesCollapsed");
    expect(state.Read(held(undefined, clientSettings({ diffFilesCollapsed: false })))).toBe(
      "expanded",
    );
    expect(state.Write("collapsed", held())).toEqual({
      Store: "client",
      Patch: { diffFilesCollapsed: true },
    });
    for (const { Id } of SETTINGS_SECTIONS.diffs[0]!.Rows)
      expect(rowReset(row(Id), held()), Id).toBeNull();
  });

  it("map project grouping's switch to stock's modes", () => {
    const grouping = row("sidebarProjectGroupingMode");
    expect(
      grouping.Read(held(undefined, clientSettings({ sidebarProjectGroupingMode: "separate" }))),
    ).toBe(false);
    expect(grouping.Write(true, held())).toEqual({
      Store: "client",
      Patch: { sidebarProjectGroupingMode: "repository" },
    });
  });

  it("offer Only when needed under Thread notifications, disabled while they're off", () => {
    const ids = SETTINGS_SECTIONS.general.flatMap((section) =>
      section.Rows.map((entry) => entry.Id),
    );
    expect(ids.slice(ids.indexOf("notificationMode"), ids.indexOf("notificationMode") + 2)).toEqual(
      ["notificationMode", "notificationsOnlyWhenNeeded"],
    );
    const quiet = row("notificationsOnlyWhenNeeded");
    expect(quiet.Read(held())).toBe(false);
    expect(quiet.Disabled?.(held())).toBe(true);
    expect(quiet.Disabled?.(held(undefined, clientSettings({ notificationMode: "sound" })))).toBe(
      false,
    );
  });

  it("put tool-call visibility on the Chat page and time format on General, as client settings", () => {
    const ids = (page: keyof typeof SETTINGS_SECTIONS) =>
      SETTINGS_SECTIONS[page].flatMap((section) => section.Rows.map((entry) => entry.Id));
    expect(ids("chat")).toContain("toolCallVisibility");
    expect(ids("general")).toContain("timestampFormat");
    expect(row("toolCallVisibility").Write("zen", held())).toEqual({
      Store: "client",
      Patch: { toolCallVisibility: "zen" },
    });
  });

  it("show the server rows as unavailable before the config arrives", () => {
    const waiting = { Server: null, Client: clientSettings(), Capabilities: null };
    expect(row("ghqCloneLayout").Read(waiting)).toBeNull();
    expect(row("worktreeAfterDays").Read(waiting)).toBeNull();
    expect(unsupportedNote(cleanup(), waiting)).toBeNull();
  });

  it("show the custom writing instructions only for that style, and reset both together", () => {
    const style = row("sourceControlWritingStyle");
    expect(style.Below?.Read(held())).toBeNull();
    expect(style.Reset?.(held())).toBeNull();
    const custom = held(
      serverSettings({
        sourceControlWritingStyle: {
          ...(serverSettings().sourceControlWritingStyle as object),
          mode: "custom",
          customInstructions: "Keep it short.",
        },
      }),
    );
    expect(style.Below?.Read(custom)).toBe("Keep it short.");
    expect(style.Below?.Write(" Shorter. ").Patch).toEqual({
      sourceControlWritingStyle: { customInstructions: "Shorter." },
    });
    expect(style.Reset?.(custom)?.Patch).toEqual({
      sourceControlWritingStyle: { mode: "repo_conventions", customInstructions: "" },
    });
  });

  it("read a cleanup rule's age or off, and patch only that rule", () => {
    const inactive = row("worktreeAfterDays");
    expect(inactive.Read(held())).toBe(RETENTION_OFF);
    const aged = held(
      serverSettings({
        storageCleanup: {
          ...(serverSettings().storageCleanup as object),
          worktreeAfterDays: 14,
        },
      }),
    );
    expect(inactive.Read(aged)).toBe(14);
    expect(inactive.Write(3, aged).Patch).toEqual({ storageCleanup: { worktreeAfterDays: 3 } });
    expect(inactive.Write(RETENTION_OFF, aged).Patch).toEqual({
      storageCleanup: { worktreeAfterDays: null },
    });
  });

  it("warn above the cleanup rules of the files the keep choice deletes", () => {
    const notice = (worktreeKeepWhen: string) =>
      cleanup().Notice?.(
        held(
          serverSettings({
            storageCleanup: { ...(serverSettings().storageCleanup as object), worktreeKeepWhen },
          }),
        ),
      );
    expect(notice("any-local-files")).toBe("Changes here take effect at once.");
    expect(notice("uncommitted-changes")).toMatch(/at once\. Files git ignores, such as \.env,/);
    expect(notice("tracked-changes")).toMatch(/at once\. Untracked files, and files git ignores/);
  });

  it("show an unset submodules choice as Recursive, and reset only a stored one", () => {
    const submodules = row("worktreeSubmodules");
    const unset = held(serverSettings({ worktreeSubmodules: null }));
    const stored = held(serverSettings({ worktreeSubmodules: "recursive" }));
    expect([submodules.Read(unset), submodules.Read(stored)]).toEqual(["recursive", "recursive"]);
    expect(rowReset(submodules, unset)).toBeNull();
    expect(rowReset(submodules, stored)).toEqual({
      Store: "server",
      Patch: { worktreeSubmodules: null },
    });
  });

  it("hide rows the server has no support for, and say so for a whole section", () => {
    const ids = (capabilities: Record<string, boolean>) =>
      shownRows(cleanup().Advanced, held(undefined, undefined, capabilities)).map(
        (entry) => entry.Id,
      );
    expect(ids({ storageCleanup: true })).toEqual(["worktreeUnchanged"]);
    expect(
      ids({ storageCleanup: true, settledWorktreeCleanup: true, storageCleanupRun: true }),
    ).toEqual(["worktreeSettledAfterDays", "worktreeUnchanged", "worktreeKeepWhen"]);
    expect(unsupportedNote(cleanup(), held())).toMatch(/^Update the selected environments/);
    expect(
      unsupportedNote(cleanup(), held(undefined, undefined, { storageCleanup: true })),
    ).toBeNull();
  });

  it("link only to web addresses and pages that exist", () => {
    expect(descriptionParts("Sign in under [Sharing & access](access). Done.")).toEqual([
      { Text: "Sign in under ", Link: null },
      { Text: "Sharing & access", Link: "access" },
      { Text: ". Done.", Link: null },
    ]);
    for (const entry of settingRows()) {
      for (const { Link } of descriptionParts(rowDescription(entry, held()))) {
        if (Link === null || Link.startsWith("https://")) continue;
        expect(settingsPageOf(Link), `${entry.Id}: ${Link}`).not.toBeNull();
      }
    }
  });

  it("search finds rows on every built page, title matches first", () => {
    const items = settingsSearchItems();
    expect(searchSettings(items, "")).toEqual([]);
    const tool = searchSettings(items, "tool calls");
    expect(tool[0]).toMatchObject({ Id: "toolCallVisibility", Page: "chat" });
    expect(searchSettings(items, "theme").map((item) => item.Id)).toContain("colorScheme");
    expect(searchSettings(items, "xyzzy")).toEqual([]);
    for (const item of items) expect(settingsPageOf(item.Page)?.Built, item.Id).toBe(true);
  });

  it("fall back to General for pages this client hasn't built", () => {
    expect(builtSettingsPage("providers")).toBe("providers");
    expect(builtSettingsPage("snap-shot")).toBe("general");
    expect(builtSettingsPage("nonsense")).toBe("general");
    expect(builtSettingsPage(null)).toBe("general");
  });
});

const config = (settings: Record<string, unknown> = {}): IWireServerConfig =>
  ({
    settings: serverSettings(settings),
    providers: [
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated", label: "Claude Ultra Subscription" },
        version: "2.1.0",
        models: [
          { slug: "opus", name: "Opus", capabilities: { optionDescriptors: [effort, fast] } },
          { slug: "sonnet", name: "Sonnet", capabilities: { optionDescriptors: [effort] } },
          { slug: "haiku", name: "Haiku", capabilities: { optionDescriptors: [] } },
          { slug: "mine", name: "Mine", isCustom: true },
        ],
      },
    ],
    keybindings: [],
  }) as unknown as IWireServerConfig;

const effort = { id: "reasoningEffort", type: "select", options: [] };
const fast = { id: "fastMode", type: "boolean" };

describe("provider settings", () => {
  it("tag models as stock does and show stock's auth line", () => {
    const [claude] = providerRows(config());
    expect(claude!.Models.map((model) => [model.Slug, model.Tags])).toEqual([
      ["opus", ["Fast mode"]],
      ["sonnet", []],
      ["haiku", ["No reasoning"]],
      ["mine", []],
    ]);
    expect(claude!.Headline).toBe("Authenticated · Claude Ultra Subscription");
    const off = providerRows({
      ...config(),
      providers: [{ ...config().providers[0]!, enabled: false }],
    } as IWireServerConfig);
    expect(off[0]!.Headline).toBe("Disabled");
  });

  it("show Checking provider status during the first check, not Not found", () => {
    const provider = (extra: Record<string, unknown>) =>
      ({
        ...config().providers[0],
        installed: false,
        status: "warning",
        auth: { status: "unknown" },
        ...extra,
      }) as unknown as IWireServerConfig["providers"][number];
    expect(providerHeadline(provider({}))).toBe("Checking provider status");
    expect(providerHeadline(provider({ availability: "unavailable" }))).toBe("Not found");
    expect(providerHeadline(provider({ driver: "acpRegistry" }))).toBe("Not found");
    expect(providerHeadline(provider({ status: "error" }))).toBe("Not found");
    expect(
      providerHeadline(
        provider({ driver: "antigravity", installed: true, auth: { status: "unknown" } }),
      ),
    ).toBe("Installed · Sign-in not checked");
    expect(
      providerHeadline(
        provider({
          installed: true,
          status: "ready",
          auth: { status: "authenticated", type: "customEndpoint" },
        }),
      ),
    ).toBe("Authenticated · Custom API endpoint");
  });

  it("disable every built-in model at once, or enable them all once all are hidden", () => {
    const [claude] = providerRows(config());
    const disable = bulkHiddenPatch(claude!)!;
    expect(disable.setModelsHidden?.map((entry) => [entry.model, entry.hidden])).toEqual([
      ["opus", true],
      ["sonnet", true],
      ["haiku", true],
    ]);
    expect(() => decodePatch(disable)).not.toThrow();
    const [hidden] = providerRows(
      config({
        providerModelPreferences: {
          claudeAgent: { hiddenModels: ["opus", "sonnet", "haiku"], modelOrder: [] },
        },
      }),
    );
    expect(allBuiltInHidden(hidden!)).toBe(true);
    expect(bulkHiddenPatch(hidden!)!.setModelsHidden?.every((entry) => !entry.hidden)).toBe(true);
    expect(filterModels(claude!.Models, "SON").map((model) => model.Slug)).toEqual(["sonnet"]);
    expect(filterModels(claude!.Models, " sönnét ").map((model) => model.Slug)).toEqual(["sonnet"]);
  });

  it("list Codex, Claude, and any other provider only once it's configured or enabled", () => {
    const provider = (driver: string, enabled: boolean) => ({
      instanceId: driver,
      driver,
      enabled,
      installed: true,
      status: "ready",
      auth: { status: "unknown" },
      version: null,
      models: [],
    });
    const listed = providerRows({
      ...config({ providerInstances: { kiro: { driver: "kiro", enabled: false } } }),
      providers: [
        provider("codex", false),
        provider("claudeAgent", true),
        provider("cursor", false),
        provider("grok", true),
        provider("kiro", false),
      ],
    } as unknown as IWireServerConfig).map((row) => row.InstanceId);
    expect(listed).toEqual(["codex", "claudeAgent", "grok", "kiro"]);
  });

  it("list every model in the stored order, marking hidden ones and favorites", () => {
    const [claude] = providerRows(
      config({
        favorites: [{ provider: "claudeAgent", model: "haiku" }],
        providerModelPreferences: {
          claudeAgent: { hiddenModels: ["sonnet", "mine"], modelOrder: ["haiku", "opus"] },
        },
      }),
    );
    expect(claude!.Models.map((model) => [model.Slug, model.Hidden, model.Favorite])).toEqual([
      ["haiku", false, true],
      ["opus", false, false],
      ["sonnet", true, false],
      ["mine", false, false],
    ]);
  });

  it("write hidden, favorite and order changes as stock's patch fields", () => {
    const [claude] = providerRows(config());
    for (const patch of [
      modelHiddenPatch("claudeAgent", "opus", true),
      modelFavoritePatch("claudeAgent", "opus", true),
      modelMovePatch(claude!, "sonnet", -1)!,
    ]) {
      expect(() => decodePatch(patch)).not.toThrow();
    }
    expect(modelMovePatch(claude!, "sonnet", -1)).toEqual({
      setProviderModelOrder: {
        provider: "claudeAgent",
        modelOrder: ["sonnet", "opus", "haiku", "mine"],
      },
    });
    expect(modelMovePatch(claude!, "opus", -1)).toBeNull();
    expect(modelHiddenPatch("claudeAgent", "opus", true)).toEqual({
      setModelsHidden: [{ provider: "claudeAgent", model: "opus", hidden: true }],
    });
  });

  it("disable a provider as an upsert of its stored instance, resetting text generation it served", () => {
    const settings = serverSettings({
      providerInstances: {
        claudeAgent: { driver: "claudeAgent", displayName: "Claude", enabled: true },
      },
      textGenerationModelSelection: { instanceId: "claudeAgent", model: "haiku" },
    });
    const write = providerEnabledWrite(
      settings,
      { InstanceId: "claudeAgent", Driver: "claudeAgent" },
      false,
    );
    expect(write.Mutation).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent", displayName: "Claude", enabled: false },
    });
    expect(write.Patch.textGenerationModelSelection?.instanceId).toBe(
      DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.instanceId,
    );
    expect(() => decodePatch(write.Patch)).not.toThrow();
    expect(() => decodeMutation(write.Mutation)).not.toThrow();
    const enable = providerEnabledWrite(
      serverSettings(),
      { InstanceId: "codex", Driver: "codex" },
      true,
    );
    expect(enable).toEqual({
      Patch: {},
      Mutation: {
        operation: "upsert",
        instanceId: "codex",
        instance: { driver: "codex", enabled: true },
      },
    });
  });
});

describe("usage access switch", () => {
  it("offer it on providers with a usage reader, reading the stored answer", () => {
    const [claude] = providerRows(
      config({
        providerInstances: { claudeAgent: { driver: "claudeAgent", usageAccess: "denied" } },
      }),
    );
    expect(claude!.ReadsUsage).toBe(true);
    expect(claude!.UsageAccessAllowed).toBe(false);
    expect(usageAccessDescription("claudeAgent")).toBe(
      "Reads its session history, and its sign-in to match limits to your account and ask Anthropic for your reset credits.",
    );
    expect(usageAccessDescription("codex")).toBe("Reads its session history.");
    const [kiro] = providerRows({
      ...config(),
      providers: [{ ...config().providers[0]!, instanceId: "kiro", driver: "kiro" }],
    } as IWireServerConfig);
    expect(kiro!.ReadsUsage).toBe(false);
    const [unanswered] = providerRows(config());
    expect(unanswered!.UsageAccessAllowed).toBe(false);
    const [allowed] = providerRows(
      config({
        providerInstances: { claudeAgent: { driver: "claudeAgent", usageAccess: "allowed" } },
      }),
    );
    expect(allowed!.UsageAccessAllowed).toBe(true);
  });

  it("write the answer as an upsert of the stored instance", () => {
    const settings = serverSettings({
      providerInstances: { claudeAgent: { driver: "claudeAgent", displayName: "Claude" } },
    });
    const write = usageAccessWrite(settings, "claudeAgent", "claudeAgent", false);
    expect(write).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent", displayName: "Claude", usageAccess: "denied" },
    });
    expect(() => decodeMutation(write)).not.toThrow();
  });
});

describe("idle compaction override", () => {
  it("offer it on Claude instances, reading a missing key as Use default", () => {
    const [claude] = providerRows(config());
    expect(hasIdleCompactionOverride(claude!)).toBe(true);
    expect(hasIdleCompactionOverride({ Driver: "codex" })).toBe(false);
    expect(instanceIdleCompaction(serverSettings(), claude!)).toBe("default");
    expect(INSTANCE_IDLE_COMPACTION_OPTIONS.map((option) => option.Value)).toEqual([
      "default",
      "onReturn",
      "beforeCacheExpires",
      "off",
    ]);
  });

  it("upsert the instance with the key set, dropping it and an emptied config for Use default", () => {
    const claude = { InstanceId: "claudeAgent", Driver: "claudeAgent" };
    const unconfigured = instanceIdleCompactionWrite(serverSettings(), claude, "off");
    expect(unconfigured).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent", config: { idleCompaction: "off" } },
    });
    expect(() => decodeMutation(unconfigured)).not.toThrow();
    const stored = serverSettings({
      providerInstances: {
        claudeAgent: {
          driver: "claudeAgent",
          enabled: true,
          config: { idleCompaction: "off", homePath: "~/.claude-work" },
        },
      },
    });
    expect(instanceIdleCompaction(stored, claude)).toBe("off");
    expect(instanceIdleCompactionWrite(stored, claude, "default")).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent", enabled: true, config: { homePath: "~/.claude-work" } },
    });
    const onlyOverride = serverSettings({
      providerInstances: {
        claudeAgent: { driver: "claudeAgent", config: { idleCompaction: "onReturn" } },
      },
    });
    expect(instanceIdleCompactionWrite(onlyOverride, claude, "default")).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent" },
    });
  });
});

describe("keybinding rows", () => {
  it("group stock's defaults with stock's labels, and mark custom bindings", () => {
    const groups = keybindingGroups([
      {
        command: "usage.open",
        shortcut: {
          key: "y",
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          modKey: true,
        },
      },
    ] as never);
    const titles = groups.map((group) => group.Title);
    expect(titles[0]).toBe("Navigation");
    const usage = groups
      .flatMap((group) => group.Rows)
      .filter((entry) => entry.Command === "usage.open");
    expect(usage.map((entry) => [entry.Key, entry.Source])).toEqual([["mod+y", "Custom"]]);
    const all = groups.flatMap((group) => group.Rows);
    expect(all.find((entry) => entry.Command === "usage.cost")?.Label).toBe("Usage: Cost");
    expect(all.some((entry) => entry.Source === "Default")).toBe(true);
    const rename = groups
      .find((group) => group.Title === "Threads")
      ?.Rows.find((entry) => entry.Command === "thread.rename");
    expect([rename?.Label, rename?.Key, rename?.Source]).toEqual([
      "Thread: Rename",
      "mod+alt+r",
      "Default",
    ]);
    expect(rename?.Unassigned).toBe(false);
  });

  it("read a default's key under `when: false` as unassigned", () => {
    const shortcut = {
      key: "b",
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      modKey: true,
    };
    const rows = keybindingGroups([
      { command: "sidebar.toggle", shortcut, whenAst: { type: "identifier", name: "false" } },
    ] as never).flatMap((group) => group.Rows);
    expect(
      rows
        .filter((row) => row.Command === "sidebar.toggle" && row.When === "false")
        .map((row) => row.Unassigned),
    ).toEqual([true]);
  });
});

describe("usage chart", () => {
  it("rounds the axis up to stock's 1, 2, 5 steps", () => {
    expect(niceScale(332.42, 4)).toEqual({ Max: 400, Ticks: [0, 100, 200, 300, 400] });
    expect(niceScale(0, 4)).toEqual({ Max: 0, Ticks: [0] });
  });

  it("keeps the smoothed line within its points' range, so a zero day doesn't dip below the axis", () => {
    const path = smoothPath([
      { X: 0, Y: 100 },
      { X: 10, Y: 100 },
      { X: 20, Y: 0 },
      { X: 30, Y: 100 },
    ]);
    const ys = [...path.matchAll(/,(-?[\d.]+)/g)].map((match) => Number(match[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  });
});
