import {
  ClientServerSettingsPatch,
  ClientSettingsSchema,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import type { IWireClientSettings, IWireServerSettings } from "./Infrastructure/settings";
import { groupKeybindingRows, keybindingRows } from "./keybindingRows";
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
  selectOptions,
  SETTINGS_SECTIONS,
  settingRows,
  settingsPageOf,
  shownRows,
  unsupportedNote,
} from "./settingsPages";
import { storedPreferences } from "./testing/server";
import { niceScale, smoothPath } from "./usageChart";

const encodeServerSettings = Schema.encodeSync(Schema.toCodecJson(ServerSettings));
const encodeClientSettings = Schema.encodeSync(Schema.toCodecJson(ClientSettingsSchema));
const decodeClientDefaults = Schema.decodeUnknownSync(ClientSettingsSchema);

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
  Stage: "dev",
  ThemeShowsArt: true,
  Preferences: storedPreferences,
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
      if (write.Store === "device") continue;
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
      for (const option of selectOptions(entry.Control, held())) {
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

  it("show an unset panel animation as 200 ms, keep a chosen 0, and reset to unset", () => {
    const panels = row("panelAnimations");
    const off = { ...held(), Preferences: { ...held().Preferences, PanelAnimation: 0 } };
    expect(panels.Read(held())).toBe(200);
    expect(rowReset(panels, held())).toBeNull();
    expect(panels.Read(off)).toBe(0);
    expect(panels.Write(0, held())).toEqual({ Store: "device", Patch: { PanelAnimation: 0 } });
    expect(rowReset(panels, off)).toEqual({ Store: "device", Patch: { PanelAnimation: null } });
  });

  it("bring back every sidebar link, keeping what stock hid that this client doesn't offer", () => {
    const entries = row("navigationEntries");
    const hiding = (...HiddenNavigation: string[]) => ({
      ...held(),
      Preferences: { ...held().Preferences, HiddenNavigation },
    });
    expect(rowReset(entries, hiding("usage"))).toBeNull();
    expect(rowReset(entries, hiding("issues", "usage"))).toEqual({
      Store: "device",
      Patch: { HiddenNavigation: ["usage"] },
    });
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

  it("read an unset workspace mode as what it resolves to, and reset a set one to unset", () => {
    const workspace = row("defaultThreadEnvMode");
    const unset = held();
    const chosen = held(serverSettings({ defaultThreadEnvMode: "worktree" }));
    expect(workspace.Read(unset)).toBe("local");
    expect(rowReset(workspace, unset)).toBeNull();
    expect(workspace.Read(chosen)).toBe("worktree");
    expect(rowReset(workspace, chosen)).toEqual({
      Store: "server",
      Patch: { defaultThreadEnvMode: null },
    });
  });

  it("reset a model setting only once it differs, and leave the separate ones to their switch", () => {
    const model = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };
    const reset = (id: string, patch = {}) => rowReset(row(id), held(serverSettings(patch)));
    expect(reset("defaultModelSelection")).toBeNull();
    expect(reset("defaultModelSelection", { defaultModelSelection: model })).toEqual({
      Store: "server",
      Patch: { defaultModelSelection: null },
    });
    expect(reset("textGenerationModelSelection")).toBeNull();
    expect(reset("textGenerationModelSelection", { textGenerationModelSelection: model })).toEqual({
      Store: "server",
      Patch: {
        textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
      },
    });
    expect(
      reset("sourceControlWriterModelSelection", { sourceControlWriterModelSelection: model }),
    ).toBeNull();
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
        ? selectOptions(idle.Control, modern).find((option) => option.Value === "off")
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
    const waiting = { ...held(), Server: null, Capabilities: null };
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

  it("fall back to General for pages this client hasn't built", () => {
    expect(builtSettingsPage("providers")).toBe("providers");
    expect(builtSettingsPage("snap-shot")).toBe("general");
    expect(builtSettingsPage("nonsense")).toBe("general");
    expect(builtSettingsPage(null)).toBe("general");
  });
});

describe("keybinding rows", () => {
  it("group stock's defaults with stock's labels, and mark custom bindings", () => {
    const custom = {
      command: "usage.open",
      shortcut: {
        key: "y",
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        modKey: true,
      },
    };
    const groups = groupKeybindingRows(keybindingRows([custom] as never, "Win32"));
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
