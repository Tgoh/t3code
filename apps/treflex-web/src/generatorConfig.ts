// Follows apps/web/src/textGenerators.ts.
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  isSecretReference,
  type ManagedPolicySummary,
  type SettingsSecretValue,
  TextGeneratorConfig,
} from "@t3tools/contracts";
import { parseUrl } from "@t3tools/shared/url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { IProviderOption, IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import type { IGeneratorConfig, IGeneratorModel } from "./Infrastructure/textGenerators";
import { type IInstanceBadge, instanceBadges, providerOptions } from "./modelOptions";

export interface IGeneratorPreset {
  Id: "openai" | "openrouter" | "anthropic" | "custom";
  Label: string;
  Kind: IGeneratorConfig["kind"];
  /** Empty for a custom server, whose URL the user enters. */
  BaseUrl: string;
}

export const GENERATOR_PRESETS: readonly IGeneratorPreset[] = [
  { Id: "openai", Label: "OpenAI", Kind: "openaiCompatible", BaseUrl: "https://api.openai.com/v1" },
  {
    Id: "openrouter",
    Label: "OpenRouter",
    Kind: "openaiCompatible",
    BaseUrl: "https://openrouter.ai/api/v1",
  },
  {
    Id: "anthropic",
    Label: "Anthropic",
    Kind: "anthropic",
    BaseUrl: "https://api.anthropic.com/v1",
  },
  {
    Id: "custom",
    Label: "Custom (OpenAI-compatible)",
    Kind: "openaiCompatible",
    BaseUrl: "",
  },
];

type IService = Pick<IGeneratorConfig, "kind" | "baseUrl">;

export type IGeneratorBrand = "openai" | "openrouter" | "anthropic" | "ollama" | "openaiCompatible";

/** The service a generator reaches, which picks its icon. */
export function generatorBrand({ kind, baseUrl }: IService): IGeneratorBrand {
  if (kind === "anthropic") return "anthropic";
  const url = parseUrl(baseUrl);
  const host = url?.hostname ?? "";
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) return "openrouter";
  if (host === "api.openai.com") return "openai";
  return url?.port === "11434" || host.includes("ollama") ? "ollama" : "openaiCompatible";
}

export function generatorName(config: IGeneratorConfig): string {
  const preset = GENERATOR_PRESETS.find(
    (held) => held.BaseUrl === config.baseUrl && held.Kind === config.kind,
  );
  return config.label || preset?.Label || parseUrl(config.baseUrl)?.host || config.baseUrl;
}

export interface IGeneratorRow {
  Id: string;
  Name: string;
  Brand: IGeneratorBrand;
  Config: IGeneratorConfig;
}

export const generatorRows = (config: IWireServerConfig): IGeneratorRow[] =>
  Object.entries(config.settings.textGenerators).map(([Id, held]) => ({
    Id,
    Name: generatorName(held),
    Brand: generatorBrand(held),
    Config: held,
  }));

/** The server drops text generators where the organization lists the providers it allows. */
export const offersGenerators = (config: IWireServerConfig): boolean =>
  (config.managedPolicy as ManagedPolicySummary | undefined)?.limits?.providers?.allowedDrivers ===
  undefined;

/** A model selection names a generator as it does a provider instance, so their IDs can't match. */
export function newGeneratorId(preset: IGeneratorPreset, config: IWireServerConfig): string {
  const taken = new Set<string>([
    ...Object.keys(config.settings.providerInstances),
    ...Object.keys(config.settings.textGenerators),
    ...config.providers.map((provider) => provider.instanceId),
    ...providerClients.definitions.map((definition) => definition.driverKind),
  ]);
  let id: string = preset.Id;
  for (let suffix = 2; taken.has(id); suffix += 1) id = `${preset.Id}-${suffix}`;
  return id;
}

export interface IGeneratorDraft {
  Preset: IGeneratorPreset;
  BaseUrl: string;
  Label: string;
  Key: SettingsSecretValue;
}

export const newGeneratorDraft = (existing: IGeneratorConfig | null): IGeneratorDraft => ({
  Preset: GENERATOR_PRESETS[0]!,
  BaseUrl: existing?.baseUrl ?? GENERATOR_PRESETS[0]!.BaseUrl,
  Label: existing?.label ?? "",
  Key: isSecretReference(existing?.apiKey) ? existing.apiKey : "",
});

const decodeConfig = Schema.decodeUnknownOption(TextGeneratorConfig);

/** The marker a saved key arrives as. Sending it back keeps the key. */
export const storedKey = (existing: IGeneratorConfig | null): string =>
  typeof existing?.apiKey === "string" ? existing.apiKey : "";

export const needsKey = (existing: IGeneratorConfig | null, draft: IGeneratorDraft): boolean =>
  existing === null && draft.Preset.Id !== "custom";

/** The config to save, or null while something's missing. */
export function draftedGenerator(
  existing: IGeneratorConfig | null,
  draft: IGeneratorDraft,
): IGeneratorConfig | null {
  const apiKey =
    typeof draft.Key === "string" ? draft.Key.trim() || storedKey(existing) : draft.Key;
  if (needsKey(existing, draft) && apiKey === "") return null;
  const label = draft.Label.trim();
  const config = decodeConfig({
    kind: existing?.kind ?? draft.Preset.Kind,
    ...(label === "" ? {} : { label }),
    baseUrl: draft.BaseUrl.trim(),
    apiKey,
    enabled: existing?.enabled ?? true,
  });
  return Option.isSome(config) ? (config.value as IGeneratorConfig) : null;
}

/** A server too old for an update takes the whole generator, as it does a new one. */
export function generatorPatch(
  server: IWireServerConfig,
  id: string,
  config: IGeneratorConfig,
  isNew: boolean,
): IWireSettingsPatch {
  const updates = !isNew && server.environment?.capabilities.textGeneratorUpdates === true;
  return {
    textGenerators: { [id]: updates ? { update: config } : config },
  } as IWireSettingsPatch;
}

export const GENERATOR_TASKS = [
  { Key: "textGenerationModelSelection", Label: "Thread titles and other generated text" },
  {
    Key: "sourceControlWriterModelSelection",
    Label: "Commit messages, pull requests, and branch names",
  },
  { Key: "speechPostProcessingModelSelection", Label: "Voice transcript cleanup" },
] as const;

export type IGeneratorModelLists = Readonly<
  Record<string, { List: readonly IGeneratorModel[] | null } | undefined>
>;

// Follows getTextGenerationModelOptionsForInstance in apps/web/src/modelSelection.ts.
function writingModels(
  provider: IProviderOption,
  reported: IWireServerConfig["providers"],
): IProviderOption {
  const unable = new Set(
    reported
      .find((held) => held.instanceId === provider.InstanceId)
      ?.models.filter((model) => model.supportsTextGeneration === false)
      .map((model) => model.slug),
  );
  return unable.size === 0
    ? provider
    : { ...provider, Models: provider.Models.filter((model) => !unable.has(model.Slug)) };
}

/** The providers and generators that can write text. A generator replaces a provider of its ID. */
export function textTargets(
  config: IWireServerConfig,
  models: IGeneratorModelLists,
  selection: IWireModelSelection,
): { Providers: IProviderOption[]; Badges: Record<string, IInstanceBadge> } {
  const generators = generatorRows(config).filter((row) => row.Config.enabled);
  const writers = config.providers.filter(
    (provider) =>
      provider.supportsTextGeneration !== false &&
      !Object.hasOwn(config.settings.textGenerators, provider.instanceId),
  );
  const offered = generators.map((row): IProviderOption => {
    const list = models[row.Id]?.List ?? [];
    const missing =
      selection.instanceId === row.Id && !list.some((model) => model.id === selection.model)
        ? [{ id: selection.model, name: selection.model }]
        : [];
    return {
      InstanceId: row.Id,
      Driver: row.Brand,
      Name: row.Name,
      Models: [...list, ...missing].map((model) => ({
        Slug: model.id,
        Name: model.name,
        IsDefault: false,
      })),
    };
  });
  const branded = generators.map((row) => ({
    instanceId: row.Id,
    driver: row.Brand,
    displayName: row.Name,
    enabled: true,
  }));
  return {
    Providers: [
      ...providerOptions({ ...config, providers: writers }).map((provider) =>
        writingModels(provider, writers),
      ),
      ...offered,
    ],
    Badges: instanceBadges({ ...config, providers: branded } as unknown as IWireServerConfig),
  };
}
