// Follows apps/web/src/components/settings/ProjectDefaultsSettings.logic.ts, the text generation
// row of SettingsPanels.tsx and the model rows of SourceControlWritingSettings.tsx.
import {
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  isProviderAvailable,
  isProviderCheckoutInvestigationCapable,
  type ProjectId,
  type ProviderDriverKind,
  resolveReportedProviderEnabled,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveSelectableModel } from "@t3tools/shared/model";
import {
  resolveReviewGuideModelSelection,
  resolveSourceControlWriterModelSelection,
  resolveSpeechPostProcessingModelSelection,
} from "@t3tools/shared/serverSettings";

import { type IGeneratorModelLists, textTargets } from "./generatorConfig";
import type { IProviderOption, IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { dispatchSelection, keepsUnavailable, providerOf, providerOptions } from "./modelOptions";
import { projectProviderDefault } from "./newThreadDefaults";

export type IModelSettingKey =
  | "defaultModelSelection"
  | "fallbackModelSelection"
  | "textGenerationModelSelection"
  | "reviewGuideModelSelection"
  | "sourceControlWriterModelSelection"
  | "speechPostProcessingModelSelection";

export interface IModelChoice {
  Providers: IProviderOption[];
  /** The model in effect, or null where no provider can supply one. */
  Selection: IWireModelSelection | null;
  /** The selection's provider where it can't run, so isn't among `Providers`. */
  Unusable?: IProviderOption | undefined;
  /** Why the saved model can't run, which also holds back its options. */
  Note: string | null;
}

const settingsOf = (config: IWireServerConfig) => config.settings as unknown as ServerSettings;
const providersOf = (config: IWireServerConfig) => config.providers as readonly ServerProvider[];

const enabledIn = (
  config: IWireServerConfig,
  provider: ServerProvider,
  projectId: string | null = null,
) => resolveReportedProviderEnabled(settingsOf(config), projectId as ProjectId | null, provider);

function threadProviders(
  config: IWireServerConfig,
  projectId: string | null = null,
): IProviderOption[] {
  const enabled = new Set<string>(
    providersOf(config)
      .filter((provider) => enabledIn(config, provider, projectId))
      .map((provider) => provider.instanceId),
  );
  return providerOptions(config).filter((provider) => enabled.has(provider.InstanceId));
}

const listedModel = (provider: IProviderOption, model: string | undefined): string | null =>
  resolveSelectableModel(
    provider.Driver as ProviderDriverKind,
    model,
    provider.Models.map(({ Slug, Name }) => ({ slug: Slug, name: Name })),
  );

const firstModel = (provider: IProviderOption): string | undefined =>
  provider.Models.find((model) => model.IsDefault)?.Slug ?? provider.Models[0]?.Slug;

// Follows resolveEffectiveDefaultModelSelection in apps/web/src/modelSelection.ts.
function effectiveModel(
  provider: IProviderOption,
  selection: IWireModelSelection,
): IWireModelSelection {
  if (keepsUnavailable(provider, selection)) return selection;
  const model = listedModel(provider, selection.model) ?? firstModel(provider);
  return model === undefined || model === selection.model ? selection : { ...selection, model };
}

function providerNote(
  config: IWireServerConfig,
  instanceId: string,
  projectId: string | null,
): string {
  const provider = providersOf(config).find((held) => held.instanceId === instanceId);
  if (provider === undefined) return "This provider is not available on this environment.";
  const name = provider.displayName ?? provider.instanceId;
  return enabledIn(config, provider, projectId)
    ? `${name} is unavailable.`
    : `${name} is turned off.`;
}

function unusable(
  config: IWireServerConfig,
  offered: IProviderOption[],
  selection: IWireModelSelection,
): IProviderOption | undefined {
  if (providerOf(offered, selection) !== undefined) return undefined;
  const providers = config.providers
    .filter((held) => held.instanceId === selection.instanceId)
    .map((held) => ({ ...held, enabled: true, availability: "available" as const }));
  return providerOptions({ ...config, providers })[0];
}

/** For a project, `config` holds the settings as the project resolves them. */
export function defaultModelChoice(
  config: IWireServerConfig,
  projectId: string | null = null,
): IModelChoice {
  const Providers = threadProviders(config, projectId);
  const saved = config.settings.defaultModelSelection as IWireModelSelection | null;
  const selection =
    saved ??
    (projectProviderDefault(
      providersOf(config),
      settingsOf(config),
      projectId as ProjectId | null,
    ) as IWireModelSelection | null);
  if (selection === null) return { Providers, Selection: null, Note: null };
  const provider = providerOf(Providers, selection);
  if (provider === undefined) {
    return {
      Providers,
      Selection: selection,
      Unusable: unusable(config, Providers, selection),
      Note: saved === null ? null : providerNote(config, selection.instanceId, projectId),
    };
  }
  const effective = effectiveModel(provider, selection);
  return {
    Providers,
    Selection: effective,
    Note: keepsUnavailable(provider, effective) ? "This model is unavailable." : null,
  };
}

/** With no fallback saved, `Selection` is the default model, which only gives the picker a start. */
export function fallbackModelChoice(config: IWireServerConfig): IModelChoice {
  const saved = config.settings.fallbackModelSelection as IWireModelSelection | null;
  if (saved === null) return { ...defaultModelChoice(config), Note: null };
  const Providers = threadProviders(config);
  return {
    Providers,
    Selection: saved,
    Unusable: unusable(config, Providers, saved),
    Note: null,
  };
}

// Follows resolveAppModelSelectionState in apps/web/src/modelSelection.ts.
/** The model that writes text for `selection`: another provider's cheap one where its own can't. */
export function writingModel(
  providers: IProviderOption[],
  selection: IWireModelSelection,
): IWireModelSelection | null {
  const own = providerOf(providers, selection);
  const provider = own ?? providers[0];
  if (provider === undefined) return null;
  const cheap = DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[provider.Driver as ProviderDriverKind];
  const model =
    (own === undefined ? null : listedModel(own, selection.model)) ??
    listedModel(provider, cheap) ??
    firstModel(provider) ??
    cheap;
  if (model === undefined) return null;
  const options = own === undefined ? undefined : selection.options;
  return dispatchSelection(provider, {
    instanceId: provider.InstanceId,
    model,
    ...(options === undefined ? {} : { options }),
  } as IWireModelSelection);
}

const textModel = (config: IWireServerConfig) =>
  config.settings.textGenerationModelSelection as IWireModelSelection;

const writers = (
  config: IWireServerConfig,
  lists: IGeneratorModelLists,
  selection: IWireModelSelection,
) => {
  const enabled = new Set(threadProviders(config).map((provider) => provider.InstanceId));
  return textTargets(config, lists, selection).Providers.filter(
    (provider) =>
      enabled.has(provider.InstanceId) ||
      Object.hasOwn(config.settings.textGenerators, provider.InstanceId),
  );
};

export function textModelChoice(
  config: IWireServerConfig,
  lists: IGeneratorModelLists,
): IModelChoice {
  const saved = textModel(config);
  const Providers = writers(config, lists, saved);
  return { Providers, Selection: writingModel(Providers, saved), Note: null };
}

export function writerModelChoice(
  config: IWireServerConfig,
  lists: IGeneratorModelLists,
): IModelChoice {
  const saved = resolveSourceControlWriterModelSelection(
    settingsOf(config),
    providersOf(config),
    null,
  ) as IWireModelSelection;
  const Providers = writers(config, lists, saved);
  return { Providers, Selection: writingModel(Providers, saved), Note: null };
}

export function cleanupModelChoice(
  config: IWireServerConfig,
  lists: IGeneratorModelLists,
): IModelChoice {
  const saved = resolveSpeechPostProcessingModelSelection(
    settingsOf(config),
    providersOf(config),
  ) as IWireModelSelection;
  const Providers = writers(config, lists, saved);
  return { Providers, Selection: writingModel(Providers, saved), Note: null };
}

/** The coding agents that can read a pull request's checkout; a text generator can't. */
function guideAgents(config: IWireServerConfig): ServerProvider[] {
  return providersOf(config).filter(
    (provider) =>
      isProviderCheckoutInvestigationCapable(provider) &&
      isProviderAvailable(provider) &&
      enabledIn(config, provider),
  );
}

export function guideModelChoice(config: IWireServerConfig): IModelChoice {
  const agents = guideAgents(config);
  const saved = resolveReviewGuideModelSelection(
    settingsOf(config),
    agents,
    null,
  ) as IWireModelSelection;
  const able = new Set<string>(agents.map((provider) => provider.instanceId));
  const Providers = writers(config, {}, saved).filter(
    (provider) =>
      able.has(provider.InstanceId) &&
      !Object.hasOwn(config.settings.textGenerators, provider.InstanceId),
  );
  return { Providers, Selection: writingModel(Providers, saved), Note: null };
}

/** The model a separate review guide model starts on: the writer's where an agent runs it. */
export function guideModelSeed(config: IWireServerConfig): IWireModelSelection | null {
  const { Providers, Selection } = guideModelChoice(config);
  const writer = writerModelChoice(config, {}).Selection;
  return writer !== null && providerOf(Providers, writer) !== undefined ? writer : Selection;
}
