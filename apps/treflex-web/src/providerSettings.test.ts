import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import {
  ClientServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  type ManagedPolicySummary,
  SecretProviderId,
  ServerSettings,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { hexToHsv, hsvToHex } from "./color";
import {
  copiedOptions,
  draftedModel,
  draftProblem,
  modelDraft,
  newModelSlug,
  OPTION_PRESETS,
  presetOption,
} from "./customModelEditor";
import type { IWireServerConfig, IWireServerSettings } from "./Infrastructure/settings";
import { providerFields, rejectsText, withField } from "./providerFields";
import {
  accented,
  allBuiltInHidden,
  bulkHiddenPatch,
  disablingPatch,
  driverDenial,
  filterModels,
  groupModels,
  instanceLocks,
  type IWireInstance,
  modelFavoritePatch,
  modelHiddenPatch,
  modelMovePatch,
  named,
  providerRows,
  providerSummary,
  removalOf,
  removedModelPatch,
  usageAccessDescription,
  usageAccessWrite,
  withCustomModels,
} from "./providerSettings";
import {
  blocksSave,
  type IVariable,
  newVariableRow,
  reconcileVariables,
  renameVariable,
  setVariableValue,
  variableRows,
  variablesToSave,
  withFieldVariable,
} from "./providerVariables";
import { argumentRows, seedRows } from "./rowsDraft";

const encodeSettings = Schema.encodeSync(Schema.toCodecJson(ServerSettings));
const decodePatch = Schema.decodeUnknownSync(Schema.toCodecJson(ClientServerSettingsPatch));

const settingsOf = (patch: Record<string, unknown> = {}) =>
  ({
    ...(encodeSettings(DEFAULT_SERVER_SETTINGS) as object),
    ...patch,
  }) as unknown as IWireServerSettings;

const effort = { id: "reasoningEffort", type: "select", options: [] };
const fast = { id: "fastMode", type: "boolean" };
const MINE = { slug: "mine", name: "Mine" };

const provider = (driver: string, extra: Record<string, unknown> = {}) => ({
  instanceId: driver,
  driver,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "unknown" },
  version: null,
  models: [],
  ...extra,
});

const CLAUDE = provider("claudeAgent", {
  displayName: "Claude",
  auth: { status: "authenticated", label: "Claude Ultra Subscription", email: "a@example.com" },
  version: "2.1.0",
  models: [
    { slug: "opus", name: "Opus", capabilities: { optionDescriptors: [effort, fast] } },
    { slug: "sonnet", name: "Sonnet", capabilities: { optionDescriptors: [effort] } },
    { slug: "haiku", name: "Haiku", capabilities: { optionDescriptors: [] } },
  ],
});

const configOf = (settings: Record<string, unknown> = {}, providers: unknown[] = [CLAUDE]) =>
  ({
    settings: settingsOf({
      providerInstances: {
        claudeAgent: { driver: "claudeAgent", config: { customModels: [MINE] } },
      },
      ...settings,
    }),
    providers,
    keybindings: [],
  }) as unknown as IWireServerConfig;

const rowOf = (id: string, config = configOf()) =>
  providerRows(config).find((row) => row.InstanceId === id)!;
const claude = (settings: Record<string, unknown> = {}) => rowOf("claudeAgent", configOf(settings));

describe("the providers listed", () => {
  it("are Codex, Claude, then any configured or running one, grouped by driver", () => {
    const listed = providerRows(
      configOf(
        {
          providerInstances: {
            work: { driver: "claudeAgent", displayName: "Work" },
            kiro: { driver: "kiro", enabled: false },
            forked: { driver: "someFork" },
          },
        },
        [
          provider("codex", { enabled: false }),
          CLAUDE,
          provider("cursor", { enabled: false }),
          provider("replay"),
          provider("kiro", { enabled: false }),
        ],
      ),
    );
    expect(listed.map((row) => [row.InstanceId, row.Name])).toEqual([
      ["codex", "Codex"],
      ["claudeAgent", "Claude"],
      ["work", "Work"],
      ["kiro", "Kiro"],
      ["forked", "someFork"],
      ["replay", "replay"],
    ]);
  });

  it("show stock's status line, and Disabled when the settings turn one off", () => {
    expect(claude()).toMatchObject({
      Headline: "Authenticated · Claude Ultra Subscription",
      Email: "a@example.com",
      AuthLabel: "Claude Ultra Subscription",
      Status: "ready",
    });
    const off = claude({
      providerInstances: { claudeAgent: { driver: "claudeAgent", enabled: false } },
    });
    expect(off).toMatchObject({ Headline: "Disabled", Enabled: false, Status: "disabled" });
    expect(off.Email).toBeNull();
    expect(rowOf("codex")).toMatchObject({
      Headline: "Checking provider status",
      Status: "warning",
    });
  });

  it("name what's wrong with a version, keeping the whole of it for the tooltip", () => {
    const broken = {
      ...CLAUDE,
      status: "error",
      message: "Version 2.1.0 can't start a session.",
      compatibilityAdvisory: { status: "broken" },
    };
    expect(rowOf("claudeAgent", configOf({}, [broken]))).toMatchObject({
      Detail: "Incompatible",
      Diagnostic: "Version 2.1.0 can't start a session.",
    });
  });

  it("show Checking provider status during the first check, not Not found", () => {
    const headline = (extra: Record<string, unknown>) =>
      providerSummary({
        ...CLAUDE,
        installed: false,
        status: "warning",
        auth: { status: "unknown" },
        ...extra,
      } as unknown as IWireServerConfig["providers"][number]).Headline;
    expect(headline({})).toBe("Checking provider status");
    expect(headline({ availability: "unavailable" })).toBe("Not found");
    expect(headline({ driver: "acpRegistry" })).toBe("Not found");
    expect(headline({ status: "error" })).toBe("Not found");
    expect(headline({ driver: "antigravity", installed: true })).toBe(
      "Installed · Sign-in not checked",
    );
    expect(
      headline({
        installed: true,
        status: "ready",
        auth: { status: "authenticated", type: "customEndpoint" },
      }),
    ).toBe("Authenticated · Custom API endpoint");
  });
});

describe("a provider's models", () => {
  it("are tagged as stock tags them", () => {
    expect(claude().Models.map((model) => [model.Slug, model.Tags])).toEqual([
      ["opus", ["Fast mode"]],
      ["sonnet", []],
      ["haiku", ["No reasoning"]],
      ["mine", []],
    ]);
  });

  it("group favorites first and hidden ones last, and move only within a group", () => {
    const row = claude({
      favorites: [
        { provider: "claudeAgent", model: "haiku" },
        { provider: "claudeAgent", model: "retired" },
      ],
      providerModelPreferences: {
        claudeAgent: { hiddenModels: ["sonnet", "mine"], modelOrder: ["mine", "sonnet", "opus"] },
      },
    });
    const models = groupModels(row.Models);
    expect(models.map((model) => [model.Slug, model.Group])).toEqual([
      ["haiku", "favorite"],
      ["retired", "favorite"],
      ["mine", "visible"],
      ["opus", "visible"],
      ["sonnet", "hidden"],
    ]);
    expect(modelMovePatch("claudeAgent", models, "mine", -1)).toBeNull();
    expect(modelMovePatch("claudeAgent", models, "opus", 1)).toBeNull();
    const moved = modelMovePatch("claudeAgent", models, "opus", -1)!;
    expect(moved.setProviderModelOrder?.modelOrder).toEqual([
      "haiku",
      "retired",
      "opus",
      "mine",
      "sonnet",
    ]);
    expect(() => decodePatch(moved)).not.toThrow();
    const held = groupModels(row.Models, new Map([["sonnet", false]]));
    expect(held.find((model) => model.Slug === "sonnet")?.Group).toBe("visible");
  });

  it("hide every built-in one at once, or show them all once all are hidden", () => {
    const disable = bulkHiddenPatch(claude())!;
    expect(disable.setModelsHidden?.map((entry) => [entry.model, entry.hidden])).toEqual([
      ["opus", true],
      ["sonnet", true],
      ["haiku", true],
    ]);
    const hidden = claude({
      providerModelPreferences: {
        claudeAgent: { hiddenModels: ["opus", "sonnet", "haiku"], modelOrder: [] },
      },
    });
    expect(allBuiltInHidden(hidden)).toBe(true);
    expect(bulkHiddenPatch(hidden)!.setModelsHidden?.every((entry) => !entry.hidden)).toBe(true);
    expect(filterModels(claude().Models, " sönnét ").map((model) => model.Slug)).toEqual([
      "sonnet",
    ]);
    for (const patch of [
      disable,
      modelHiddenPatch("claudeAgent", "opus", true),
      modelFavoritePatch("claudeAgent", "opus", true),
    ]) {
      expect(() => decodePatch(patch)).not.toThrow();
    }
  });

  it("refuse a slug that's empty, built in or saved, and clear up after a removed one", () => {
    const { Models: models } = claude();
    expect(newModelSlug("  ", models)).toEqual({ Error: "Enter a model slug." });
    expect(newModelSlug("opus", models)).toEqual({ Error: "That model is already built in." });
    expect(newModelSlug("mine", models)).toEqual({
      Error: "That custom model is already saved.",
    });
    expect(newModelSlug("new-one", models)).toEqual({ Slug: "new-one" });
    const settings = settingsOf({
      favorites: [{ provider: "claudeAgent", model: "mine" }],
      providerModelPreferences: {
        claudeAgent: { hiddenModels: [], modelOrder: ["mine", "opus"] },
      },
    });
    expect(removedModelPatch(settings, "claudeAgent", "mine")).toEqual({
      setProviderModelOrder: { provider: "claudeAgent", modelOrder: ["opus"] },
      setModelFavorites: [{ provider: "claudeAgent", model: "mine", favorite: false }],
    });
    expect(removedModelPatch(settings, "claudeAgent", "other")).toEqual({});
  });

  it("keep a custom model's options through the editor", () => {
    const entry = { slug: "mine", name: "mine", capabilities: null };
    const draft = modelDraft(entry);
    expect(draftedModel(draft)).toEqual(entry);
    const reasoning = presetOption(OPTION_PRESETS.claudeAgent![0]!);
    const edited = draftedModel({ ...draft, Name: "My model", Options: [reasoning] });
    expect(edited.name).toBe("My model");
    expect(edited.capabilities?.optionDescriptors?.[0]).toMatchObject({
      id: "effort",
      type: "select",
      currentValue: "high",
    });
    expect(draftedModel(modelDraft(edited))).toEqual(edited);
    expect(draftProblem({ ...draft, Options: [reasoning, reasoning] })).toBe(
      'Option 2: id "effort" is used twice.',
    );
    expect(draftProblem({ ...draft, Options: [{ ...reasoning, Choices: [] }] })).toBe(
      "Option 1 needs at least one choice.",
    );
  });

  it("leave out what only a built-in model can do when its options are copied", () => {
    const options = copiedOptions(
      {
        optionDescriptors: [
          { id: "contextWindow", label: "Context", type: "boolean" },
          {
            id: "effort",
            label: "Reasoning",
            type: "select",
            options: [
              { id: "high", label: "High", isDefault: true },
              { id: "ultrathink", label: "Ultrathink" },
            ],
            promptInjectedValues: ["ultrathink"],
          },
        ],
      },
      "claudeAgent",
    );
    expect(options.map((option) => option.Id)).toEqual(["effort"]);
    expect(options[0]!.Choices.map((choice) => choice.Id)).toEqual(["high"]);
  });
});

describe("a change to a provider", () => {
  const instance = {
    driver: "claudeAgent",
    displayName: "Claude",
    config: { homePath: "~/.claude-work" },
  } as unknown as IWireInstance;

  it("drops an emptied name or color, and keeps the rest of the config", () => {
    expect(named("  Work ")(instance).displayName).toBe("Work");
    expect(named(" ")(instance)).not.toHaveProperty("displayName");
    expect(accented("#2563EB")(instance).accentColor?.toLowerCase()).toBe("#2563eb");
    expect(accented("")(accented("#2563eb")(instance))).not.toHaveProperty("accentColor");
    const added = withCustomModels((models) => [
      ...models,
      { slug: "mine", name: "mine", capabilities: null },
    ])(instance);
    expect(added.config).toEqual({ homePath: "~/.claude-work", customModels: ["mine"] });
  });

  it("resets text generation when it turns off the provider that serves it", () => {
    const settings = settingsOf({
      textGenerationModelSelection: { instanceId: "work", model: "haiku" },
    });
    const patch = disablingPatch(settings, "work");
    expect(patch.textGenerationModelSelection?.instanceId).toBe(
      DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.instanceId,
    );
    expect(() => decodePatch(patch)).not.toThrow();
    expect(disablingPatch(settings, "codex")).toEqual({});
  });

  it("is held back by the organization's policy", () => {
    const policy = {
      organization: "Acme",
      limits: {
        providers: {
          allowedDrivers: ["claudeAgent"],
          lockedInstanceFields: { claudeAgent: ["config.homePath", "environment.API_KEY"] },
        },
      },
    } as unknown as ManagedPolicySummary;
    const locks = instanceLocks(policy, "claudeAgent")!;
    expect([...locks.Config]).toEqual(["homePath"]);
    expect([...locks.Variables]).toEqual(["API_KEY"]);
    expect(locks.AllVariables).toBe(false);
    expect(instanceLocks(policy, "codex")).toBeNull();
    expect(driverDenial(policy, "claudeAgent")).toBeNull();
    expect(driverDenial(policy, "codex")).toContain("Codex");
    expect(driverDenial(undefined, "codex")).toBeNull();
  });
});

describe("removing a provider's settings", () => {
  const removal = (InstanceId: string, instance: Record<string, unknown> & { driver: string }) =>
    removalOf(settingsOf({ providerInstances: { [InstanceId]: instance } }), {
      InstanceId,
      Driver: instance.driver,
      Name: "Mine",
    });

  it("resets a driver's own instance, and warns when that turns it off", () => {
    expect(removal("codex", { driver: "codex" })).toMatchObject({ Kind: "reset", AgentId: null });
    expect(removal("codex", { driver: "codex" })?.Consequence).not.toContain("turned off");
    expect(removal("kiro", { driver: "kiro", enabled: true })?.Consequence).toContain("turned off");
    expect(
      removalOf(settingsOf(), { InstanceId: "codex", Driver: "codex", Name: "Codex" }),
    ).toBeNull();
  });

  it("deletes any other, naming only a registry agent's files to go too", () => {
    const config = { agentId: "made-up-agent" };
    expect(removal("codex_2", { driver: "codex" })).toMatchObject({ Kind: "delete" });
    expect(removal("one", { driver: "acpRegistry", config })).toMatchObject({
      Kind: "delete",
      AgentId: "made-up-agent",
    });
    expect(
      removal("one", { driver: "acpRegistry", config: { ...config, source: "local" } })?.AgentId,
    ).toBeNull();
  });
});

describe("usage access", () => {
  it("is offered where there's a usage reader, with the stored answer", () => {
    const answered = (usageAccess: string) =>
      claude({ providerInstances: { claudeAgent: { driver: "claudeAgent", usageAccess } } });
    expect(claude()).toMatchObject({ ReadsUsage: true, UsageAccessAllowed: false });
    expect(answered("denied").UsageAccessAllowed).toBe(false);
    expect(answered("allowed").UsageAccessAllowed).toBe(true);
    expect(rowOf("kiro", configOf({}, [provider("kiro")])).ReadsUsage).toBe(false);
    expect(usageAccessDescription("codex")).toBe("Reads its session history.");
  });

  it("is written as an upsert of the stored instance", () => {
    const settings = settingsOf({
      providerInstances: { claudeAgent: { driver: "claudeAgent", displayName: "Claude" } },
    });
    expect(usageAccessWrite(settings, "claudeAgent", "claudeAgent", false)).toEqual({
      operation: "upsert",
      instanceId: "claudeAgent",
      instance: { driver: "claudeAgent", displayName: "Claude", usageAccess: "denied" },
    });
  });
});

describe("a driver's settings fields", () => {
  const field = (driver: string, key: string, config: unknown = {}) =>
    providerFields(getProviderClient(driver)!, config).find((entry) => entry.Key === key);

  it("offer Claude's idle compaction, dropping the key and an emptied config for the default", () => {
    const compaction = field("claudeAgent", "idleCompaction")!;
    expect(compaction.Control).toBe("select");
    expect(compaction.Options.map((option) => option.value)).toContain("onReturn");
    expect(field("codex", "idleCompaction")).toBeUndefined();
    expect(withField(undefined, compaction, "off")).toEqual({ idleCompaction: "off" });
    expect(withField({ idleCompaction: "off" }, compaction, "")).toBeUndefined();
    expect(withField({ idleCompaction: "off", homePath: "~/w" }, compaction, "")).toEqual({
      homePath: "~/w",
    });
  });

  it("never store text a field's schema refuses", () => {
    for (const driver of ["codex", "claudeAgent", "opencode", "pi", "acpRegistry"]) {
      for (const entry of providerFields(getProviderClient(driver)!, {})) {
        if (entry.Accepts("not a number")) continue;
        expect(rejectsText(entry, "not a number"), `${driver}.${entry.Key}`).toBe(true);
        expect(withField({}, entry, "not a number")).toBeUndefined();
      }
    }
  });

  it("show a local ACP agent only its executable", () => {
    const keys = providerFields(getProviderClient("acpRegistry")!, { source: "local" }).map(
      (entry) => entry.Key,
    );
    expect(keys.toSorted()).toEqual(["commandPath", "source"]);
  });

  it("keep an argument row's id by its value, but not once a copy of it went", () => {
    const rows = argumentRows(["a", "b", "b"]);
    const moved = argumentRows(["b", "a", "b"], rows);
    expect(moved[1]!.Id).toBe(rows[0]!.Id);
    const fewer = argumentRows(["a", "b"], rows);
    expect(fewer[0]!.Id).toBe(rows[0]!.Id);
    expect(rows.map((row) => row.Id)).not.toContain(fewer[1]!.Id);
  });
});

describe("environment variables", () => {
  const saved = (name: string): IVariable => ({
    name,
    value: "",
    sensitive: true,
    valueRedacted: true,
  });

  it("hold every save back while a row's name won't do, but not for a blank new row", () => {
    const rows = [...variableRows([saved("API_KEY")]), newVariableRow()];
    expect(variablesToSave(rows)).toEqual([saved("API_KEY")]);
    const typed = setVariableValue(rows, rows[1]!.Id, "made-up");
    expect(blocksSave(typed[1]!)).toBe(true);
    expect(variablesToSave(typed)).toBeNull();
    const done = variablesToSave(renameVariable(typed, rows[1]!.Id, " OTHER "));
    expect(done?.[1]).toMatchObject({ name: "OTHER", value: "made-up", sensitive: true });
  });

  it("keep an unsaved row, and the ids of saved ones, through a change from elsewhere", () => {
    const seeded = seedRows([saved("API_KEY")], (value) => variableRows(value));
    const added = newVariableRow();
    const draft = { ...seeded, Rows: [...seeded.Rows, added] };
    const next = reconcileVariables(draft, [saved("NEW"), saved("API_KEY")]);
    expect(next.Rows.map((row) => row.Variable.name)).toEqual(["NEW", "API_KEY", ""]);
    expect(next.Rows[1]!.Id).toBe(seeded.Rows[0]!.Id);
    expect(next.Rows[2]!.Id).toBe(added.Id);
  });

  it("add, replace and drop a field's own variable", () => {
    const field = { name: "API_KEY", label: "API key" };
    const added = withFieldVariable(undefined, field, " made-up ");
    expect(added).toEqual([{ name: "API_KEY", value: "made-up", sensitive: true }]);
    const secret = {
      provider: SecretProviderId.make("work"),
      reference: "op://Vault/Item/key",
    };
    expect(withFieldVariable(added, field, secret)).toEqual([
      { name: "API_KEY", value: secret, sensitive: true },
    ]);
    expect(withFieldVariable(added, field, null)).toEqual([]);
  });
});

describe("the color picker's math", () => {
  it("gives each color back", () => {
    for (const color of ["#000000", "#ffffff", "#2563eb", "#ff0000", "#0a7f3c", "#c040ff"]) {
      expect(hsvToHex(hexToHsv(color))).toBe(color);
    }
    expect(hsvToHex({ H: 360, S: 1, V: 1 })).toBe("#ff0000");
  });
});
