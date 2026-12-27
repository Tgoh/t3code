import { describe, expect, it } from "vite-plus/test";

import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import {
  initialPickerTab,
  pickerList,
  providerOptions,
  runtimeModeCeiling,
  runtimeModeDenial,
} from "./modelOptions";
import { pickerProviders, registryIconUrl, updateNotices } from "./pickerProviders";
import { wireProvider } from "./testing/server";

const model = { slug: "one", name: "One", isCustom: false, capabilities: null };
const configOf = (
  providers: unknown[],
  settings: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) =>
  ({
    providers,
    settings: { providerInstances: {}, ...settings },
    ...extra,
  }) as unknown as IWireServerConfig;

const signedOut = wireProvider("codex", [model], {
  displayName: "Codex",
  status: "error",
  auth: { status: "unauthenticated" },
  setup: { canAuthenticate: true, canInstall: true },
});
const broken = wireProvider("claudeAgent", [model], {
  displayName: "Claude",
  status: "error",
  message: "The CLI crashed.",
});
const missing = wireProvider("gone", [], { displayName: "Gone", availability: "unavailable" });

describe("the picker's providers", () => {
  it("lists every enabled provider, opening only those with something to show", () => {
    const config = configOf([
      wireProvider("devReplay", [model]),
      signedOut,
      broken,
      missing,
      wireProvider("off", [model], { enabled: false }),
    ]);
    const listed = pickerProviders(config, providerOptions(config), null);
    expect(listed.map((held) => [held.InstanceId, held.Ready, held.Opens])).toEqual([
      ["devReplay", true, true],
      ["codex", false, true],
      ["claudeAgent", false, false],
      ["gone", false, false],
    ]);
    expect(listed[1]!.Setup).toBe("Open provider setup to sign in.");
    expect(listed[2]!.Tip).toBe("Claude: Unavailable. The CLI crashed.");
  });

  it("offers no models of a provider that isn't ready, but keeps a thread's own unavailable one", () => {
    const pi = wireProvider("pi", [model], { status: "error" });
    const config = configOf([pi, wireProvider("devReplay", [model])]);
    const options = providerOptions(config);
    const listFor = (active: IWireModelSelection | null) =>
      pickerList({
        Providers: options,
        Unready: new Set(["pi"]),
        Favorites: [],
        Tab: "pi",
        Query: "",
        LegacyExpanded: false,
        Active: active,
      }).Models.map((held) => held.Slug);
    const active = { instanceId: "pi", model: "vanished" } as IWireModelSelection;
    expect(listFor(null)).toEqual([]);
    expect(listFor(active)).toEqual(["vanished"]);
    expect(pickerProviders(config, options, null)[0]!.Opens).toBe(false);
    expect(pickerProviders(config, options, active)[0]!.Opens).toBe(true);
  });

  it("opens on a provider that needs attention, and ignores favorites that can't be picked", () => {
    const options = providerOptions(configOf([signedOut, wireProvider("devReplay", [model])]));
    const opens = (extra: Partial<Parameters<typeof initialPickerTab>[0]>) =>
      initialPickerTab({
        Providers: options,
        Favorites: [{ Provider: "codex", Model: "one" }],
        ActiveInstanceId: "devReplay",
        Started: false,
        ...extra,
      });
    expect(opens({})).not.toBe("devReplay");
    expect(opens({ Unready: new Set(["codex"]) })).toBe("devReplay");
    expect(opens({ ActiveInstanceId: "codex", ActiveNeedsAttention: true })).toBe("codex");
  });

  it("says which models wait for a provider update, and whether its own update reaches them", () => {
    const waiting = (latestVersion: string) =>
      configOf([
        wireProvider("codex", [model], {
          updateRequiredModels: [{ slug: "gpt-9", name: "GPT-9", minVersion: "2.0.0" }],
          versionAdvisory: { latestVersion },
        }),
      ]);
    const only = new Set(["codex"]);
    const [notice] = updateNotices(waiting("2.1.0"), only, "");
    expect(notice!.Text).toContain("GPT-9");
    expect(notice!.Updatable).toBe(true);
    expect(updateNotices(waiting("1.9.0"), only, "")[0]!.Updatable).toBe(false);
    expect(updateNotices(waiting("2.1.0"), only, "something else")).toEqual([]);
    expect(updateNotices(waiting("2.1.0"), new Set(), "")).toEqual([]);
  });

  it("takes an ACP agent's icon only from the official registry", () => {
    const iconOf = (config: Record<string, unknown>) =>
      registryIconUrl(
        configOf([wireProvider("agent", [model], { driver: "acpRegistry" })], {
          providerInstances: { agent: { driver: "acpRegistry", config } },
        }),
        "agent",
      );
    expect(iconOf({ agentId: "goose" })).toMatch(/^https:\/\/.*goose/);
    expect(iconOf({ agentId: "goose", registryIconUrl: "https://evil.example/x.svg" })).toBe(
      iconOf({ agentId: "goose" }),
    );
    expect(iconOf({ agentId: "goose", source: "local" })).toBeNull();
    expect(registryIconUrl(configOf([signedOut]), "codex")).toBeNull();
  });
});

describe("the models offered", () => {
  it("takes custom models from settings, over the provider's lagging list, and marks new ones", () => {
    const provider = wireProvider("codex", [
      { ...model, badge: "new" },
      { slug: "removed", name: "removed", isCustom: true, capabilities: null },
    ]);
    const [offered] = providerOptions(
      configOf([provider], {
        providerInstances: {
          codex: { driver: "codex", config: { customModels: ["my-model", "one"] } },
        },
      }),
    );
    expect(offered!.Models.map((held) => [held.Slug, held.IsNew === true])).toEqual([
      ["one", true],
      ["my-model", false],
    ]);
  });
});

describe("a managed policy's permissions", () => {
  const config = configOf(
    [],
    {},
    {
      managedPolicy: {
        organization: "Example Corp",
        lockedSettings: [],
        limits: { maxRuntimeMode: "auto-accept-edits" },
      },
    },
  );

  it("forbids the modes above its ceiling and offers the broadest one left", () => {
    expect(runtimeModeDenial(config, "auto-accept-edits")).toBeNull();
    expect(runtimeModeDenial(config, "full-access")).toContain("Example Corp");
    expect(runtimeModeDenial(configOf([]), "full-access")).toBeNull();
    const modes = ["approval-required", "auto-accept-edits", "auto", "full-access"] as const;
    expect(runtimeModeCeiling(config, "full-access", modes)?.Fallback).toBe("auto-accept-edits");
    expect(runtimeModeCeiling(config, "full-access", ["full-access"])?.Fallback).toBeNull();
    expect(runtimeModeCeiling(config, "approval-required", modes)).toBeNull();
  });
});
