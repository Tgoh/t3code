import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  getTraitSelectChange,
  isReasoningControl,
  replaceDescriptorCurrentValue,
  stepProviderOptionChoice,
} from "@t3tools/client-runtime/model-traits";
import {
  normalizeCustomModelEntries,
  readInstanceCustomModels,
} from "@t3tools/client-runtime/custom-models";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  resolveProviderInstanceInitials,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  clampManagedRuntimeMode,
  DEFAULT_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  isProviderAvailable,
  type ModelCapabilities,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  buildProviderOptionSelectionsFromDescriptors,
  createModelSelection,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
  normalizeModelSlug,
  normalizeSelectionOptions,
  resolveSelectableModel,
  withImplicitFastModeDefault,
} from "@t3tools/shared/model";

import type {
  IModelFavorite,
  IProviderOption,
  IWireModelSelection,
  IWireRuntimeMode,
} from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";

export type ISelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
export type IBooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;
export type IColumnControl =
  | { Kind: "select"; Descriptor: ISelectDescriptor }
  | { Kind: "boolean"; Descriptor: IBooleanDescriptor };

export interface ITraits {
  Descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  Effort: IColumnControl | null;
  Others: IColumnControl[];
  Speed: ISelectDescriptor | null;
  Fast: IBooleanDescriptor | null;
  Ultracode: IBooleanDescriptor | null;
}

const asSelection = (selection: IWireModelSelection) => selection as unknown as ModelSelection;
const toWire = (selection: ModelSelection) => selection as unknown as IWireModelSelection;
const driverOf = (provider: IProviderOption | undefined) =>
  (provider?.Driver ?? provider?.InstanceId ?? "codex") as ProviderDriverKind;

export const providerOf = (
  providers: ReadonlyArray<IProviderOption>,
  selection: IWireModelSelection,
) => providers.find((provider) => provider.InstanceId === selection.instanceId);

// Follows hasRuntimeModelCatalog and isRuntimeModelDefaultAlias in apps/web/src/providerModels.ts:
// these drivers discover models at runtime, so a refresh can drop the model a thread uses.
const RUNTIME_CATALOG_DRIVERS = new Set([
  "codex",
  "opencode",
  "antigravity",
  "cursor",
  "pi",
  "acpRegistry",
]);

const selectable = (provider: IProviderOption | undefined) =>
  (provider?.Models ?? []).map((held) => ({ slug: held.Slug, name: held.Name }));

function missingFromCatalog(provider: IProviderOption | undefined, model: string): boolean {
  const driver = driverOf(provider);
  if (!RUNTIME_CATALOG_DRIVERS.has(driver)) return false;
  if (
    (driver === "antigravity" || driver === "acpRegistry") &&
    model === DEFAULT_MODEL_BY_PROVIDER[driver]
  ) {
    return false;
  }
  return resolveSelectableModel(driver, model, selectable(provider)) === null;
}

// Follows keepsUnavailableModelOptions: Antigravity lists its default only as an alias, which a
// slug lookup would call missing.
const isOffCatalog = (provider: IProviderOption | undefined, model: string) =>
  driverOf(provider) !== "antigravity" && missingFromCatalog(provider, model);

function withoutPlanAgent(caps: ModelCapabilities): ModelCapabilities {
  return {
    ...caps,
    optionDescriptors: (caps.optionDescriptors ?? []).flatMap((descriptor) => {
      if (descriptor.type !== "select" || descriptor.id !== "agent") return [descriptor];
      const options = descriptor.options.filter((option) => option.id !== "plan");
      if (options.length === 0) return [];
      const { currentValue: stored, ...rest } = descriptor;
      const currentValue =
        stored && options.some((option) => option.id === stored)
          ? stored
          : options.find((option) => option.isDefault)?.id;
      return [{ ...rest, options, ...(currentValue ? { currentValue } : {}) }];
    }),
  };
}

function capabilities(provider: IProviderOption | undefined, model: string): ModelCapabilities {
  const slug = resolveSelectableModel(driverOf(provider), model, selectable(provider));
  const held = provider?.Models.find((candidate) => candidate.Slug === slug);
  return withoutPlanAgent(held?.Capabilities ?? { optionDescriptors: [] });
}

function resolved(provider: IProviderOption | undefined, selection: IWireModelSelection) {
  const caps = capabilities(provider, selection.model);
  const selections = withImplicitFastModeDefault(caps, asSelection(selection).options);
  return { selections, descriptors: getProviderOptionDescriptors({ caps, selections }) };
}

/** The model's options as the picker shows them: reasoning in the column, speed in the footer. */
export function modelTraits(
  provider: IProviderOption | undefined,
  selection: IWireModelSelection,
): ITraits {
  const descriptors = isOffCatalog(provider, selection.model)
    ? []
    : resolved(provider, selection).descriptors;
  const selects = descriptors.filter((held): held is ISelectDescriptor => held.type === "select");
  const toggles = descriptors.filter((held): held is IBooleanDescriptor => held.type === "boolean");
  const speed = selects.find((held) => held.id === "serviceTier") ?? null;
  const fast = toggles.find((held) => held.id === "fastMode") ?? null;
  const ultracode = toggles.find((held) => held.id === "ultracode") ?? null;
  const controls: IColumnControl[] = [
    ...selects
      .filter((held) => held !== speed)
      .map((held) => ({ Kind: "select" as const, Descriptor: held })),
    ...toggles
      .filter((held) => held !== fast && held !== ultracode)
      .map((held) => ({ Kind: "boolean" as const, Descriptor: held })),
  ];
  const effort = controls.find((control) => isReasoningControl(control.Descriptor)) ?? null;
  return {
    Descriptors: descriptors,
    Effort: effort,
    Others: controls.filter((control) => control !== effort),
    Speed: speed,
    Fast: fast,
    Ultracode: ultracode,
  };
}

export const selectValue = (descriptor: ISelectDescriptor, selection: IWireModelSelection) =>
  getDescriptorStringValue(descriptor, asSelection(selection)) ?? "";

/** The selection after picking a select option, or null when the option can't be picked. */
export function withSelectValue(
  traits: ITraits,
  selection: IWireModelSelection,
  descriptor: ISelectDescriptor,
  value: string,
): IWireModelSelection | null {
  const change = getTraitSelectChange(
    {
      descriptors: traits.Descriptors,
      primarySelectDescriptor:
        traits.Descriptors.find((held): held is ISelectDescriptor => held.type === "select") ??
        null,
      ultrathinkPromptControlled: false,
      ultrathinkInBodyText: false,
    },
    descriptor,
    "",
    value,
  );
  if (change === null) return null;
  return toWire(
    createModelSelection(
      selection.instanceId as ProviderInstanceId,
      selection.model,
      change.modelOptions,
    ),
  );
}

/** The selection one reasoning level up or down, or null when the model has no other level. */
export function withSteppedEffort(
  traits: ITraits,
  selection: IWireModelSelection,
  direction: 1 | -1,
): IWireModelSelection | null {
  if (traits.Effort?.Kind !== "select") return null;
  const descriptor = traits.Effort.Descriptor;
  const next = stepProviderOptionChoice(descriptor, selectValue(descriptor, selection), direction);
  return next === null ? null : withSelectValue(traits, selection, descriptor, next.id);
}

export function withBooleanValue(
  traits: ITraits,
  selection: IWireModelSelection,
  descriptorId: string,
  value: boolean,
): IWireModelSelection {
  return toWire(
    createModelSelection(
      selection.instanceId as ProviderInstanceId,
      selection.model,
      buildProviderOptionSelectionsFromDescriptors(
        replaceDescriptorCurrentValue(traits.Descriptors, descriptorId, value),
      ),
    ),
  );
}

/** What a turn sends: the options the user stated, normalized against the model's catalog. */
export function dispatchSelection(
  provider: IProviderOption | undefined,
  selection: IWireModelSelection,
): IWireModelSelection {
  const instanceId = selection.instanceId as ProviderInstanceId;
  if (isOffCatalog(provider, selection.model)) {
    const options = asSelection(selection).options?.filter(
      (option) => option.id !== "agent" || option.value !== "plan",
    );
    return toWire(createModelSelection(instanceId, selection.model, options));
  }
  const { selections, descriptors } = resolved(provider, selection);
  return toWire(
    createModelSelection(
      instanceId,
      selection.model,
      buildExplicitProviderOptionSelectionsFromDescriptors(descriptors, selections),
    ),
  );
}

export interface ITriggerSuffix {
  Word: string | null;
  Speed: "Fast" | "Ultrafast" | null;
  Ultracode: boolean;
  ContextWindow: string | null;
  Detail: string | null;
}

/** What the model trigger shows after the name, with the effort shown as its word. */
export function triggerSuffix(traits: ITraits, selection: IWireModelSelection): ITriggerSuffix {
  const modelSelection = asSelection(selection);
  const primary =
    traits.Descriptors.find((held): held is ISelectDescriptor => held.type === "select") ?? null;
  const display = buildTraitsTriggerDisplay({
    descriptors: traits.Descriptors,
    primarySelectDescriptorId: primary?.id ?? null,
    ultrathinkPromptControlled: false,
    modelSelection,
  });
  const reasoning = traits.Effort?.Descriptor ?? null;
  const word =
    reasoning === null
      ? null
      : reasoning.type === "boolean"
        ? `${reasoning.label} ${reasoning.currentValue === true ? "On" : "Off"}`
        : (getProviderOptionCurrentLabel(reasoning, modelSelection) ??
          (reasoning.id === "thinking" ? reasoning.label : null));
  const contextWindowDescriptor =
    traits.Descriptors.find((held) => held.type === "select" && held.id === "contextWindow") ??
    null;
  const contextWindow =
    contextWindowDescriptor === null
      ? null
      : (getProviderOptionCurrentLabel(contextWindowDescriptor, modelSelection) ?? null);
  const speed =
    display.speedIcon === "fast" ? "Fast" : display.speedIcon === "ultrafast" ? "Ultrafast" : null;
  return {
    Word: word,
    Speed: speed,
    Ultracode: display.ultracode,
    ContextWindow: contextWindow,
    Detail: display.label === "" ? null : display.label,
  };
}

// Follows isSameModel in apps/web/src/composerDraftStore.ts, which compares custom models by slug;
// the provider list here doesn't mark custom models, so every slug normalizes.
const isSameModel = (driver: ProviderDriverKind, left: string, right: string) =>
  left === right || normalizeModelSlug(left, driver) === normalizeModelSlug(right, driver);

/**
 * Options to carry onto a newly picked model: remembered ones, else the thread's for its own model,
 * rebuilt against the picked model's capabilities.
 */
export function pickedSelection(
  provider: IProviderOption,
  model: string,
  remembered: ReadonlyArray<ProviderOptionSelection> | undefined,
  thread: IWireModelSelection | null,
): IWireModelSelection {
  const instanceId = provider.InstanceId as ProviderInstanceId;
  const options =
    remembered !== undefined && remembered.length > 0
      ? remembered
      : thread !== null &&
          thread.instanceId === instanceId &&
          isSameModel(driverOf(provider), thread.model, model)
        ? asSelection(thread).options
        : undefined;
  return toWire(
    normalizeSelectionOptions(
      createModelSelection(instanceId, model, options),
      provider.Driver,
      keepingModel(provider, model)?.Models.find((held) => held.Slug === model)?.Capabilities,
    ),
  );
}

/** Why a started thread can't move to this model, or null when it can. */
export function modelChangeBlock(input: {
  Started: boolean;
  SupportsHandoff: boolean;
  CurrentInstanceId: string | null;
  NextInstanceId: string;
}): string | null {
  if (!input.Started || input.CurrentInstanceId === null) return null;
  if (input.CurrentInstanceId === input.NextInstanceId || input.SupportsHandoff) return null;
  return "This thread does not support switching providers after it has started.";
}

export const FAVORITES_TAB = "favorites";

export interface IPickerModel {
  InstanceId: string;
  Driver: string | undefined;
  ProviderName: string;
  Slug: string;
  Name: string;
  IsFavorite: boolean;
  IsNew?: true;
  IsUnavailable?: true;
}

export interface IPickerList {
  Models: IPickerModel[];
  /** Older models behind Show more on a provider tab, or null when there are none. */
  Legacy: { Count: number; Expanded: boolean } | null;
}

const favoriteKey = (instanceId: string, slug: string) => `${instanceId}\n${slug}`;

/** Hides the models the user hid for this provider and applies their order, as stock's settings do. */
export function applyModelPreferences<T extends { slug: string; isCustom?: boolean | undefined }>(
  models: ReadonlyArray<T>,
  preferences:
    | { readonly hiddenModels: ReadonlyArray<string>; readonly modelOrder: ReadonlyArray<string> }
    | undefined,
): T[] {
  const hidden = new Set(preferences?.hiddenModels ?? []);
  const order = new Map((preferences?.modelOrder ?? []).map((slug, index) => [slug, index]));
  return models
    .map((model, index) => ({ model, index }))
    .filter(({ model }) => model.isCustom === true || !hidden.has(model.slug))
    .sort(
      (left, right) =>
        (order.get(left.model.slug) ?? Number.POSITIVE_INFINITY) -
          (order.get(right.model.slug) ?? Number.POSITIVE_INFINITY) || left.index - right.index,
    )
    .map(({ model }) => model);
}

type IWireModels = IWireServerConfig["providers"][number]["models"];

/**
 * Follows getAppModelOptionsForInstance in apps/web/src/modelSelection.ts: the user's own models
 * come from settings, since the provider's list can lag an edit there.
 */
function withCustomModels(
  provider: IWireServerConfig["providers"][number],
  settings: IWireServerConfig["settings"] | undefined,
): IWireModels {
  const builtIn = provider.models.filter((model) => model.isCustom !== true);
  const custom = normalizeCustomModelEntries(
    readInstanceCustomModels(
      { providerInstances: settings?.providerInstances ?? {} } as Parameters<
        typeof readInstanceCustomModels
      >[0],
      ProviderInstanceId.make(provider.instanceId),
      ProviderDriverKind.make(provider.driver),
    ),
    new Set(builtIn.map((model) => model.slug)),
  );
  return [
    ...builtIn,
    ...custom.map(
      (entry) =>
        ({
          slug: entry.slug,
          name: entry.name,
          isCustom: true,
          capabilities:
            provider.models.find((model) => model.isCustom === true && model.slug === entry.slug)
              ?.capabilities ?? entry.capabilities,
        }) as IWireModels[number],
    ),
  ];
}

/** The providers the composer offers: enabled and available, with the user's model preferences. */
export function providerOptions(config: IWireServerConfig): IProviderOption[] {
  const preferences = config.settings?.providerModelPreferences ?? {};
  return config.providers
    .filter(
      (provider) =>
        provider.enabled &&
        isProviderAvailable(provider as unknown as Parameters<typeof isProviderAvailable>[0]),
    )
    .map((provider): IProviderOption => {
      const preference = preferences[provider.instanceId];
      return {
        InstanceId: provider.instanceId,
        Driver: provider.driver,
        Name: provider.displayName ?? provider.instanceId,
        ...(provider.supportsConversationRollback === false ? { SupportsRollback: false } : {}),
        ...(provider.supportedRuntimeModes === undefined
          ? {}
          : { SupportedRuntimeModes: [...provider.supportedRuntimeModes] }),
        ...(provider.slashCommands.length === 0
          ? {}
          : { SlashCommands: [...provider.slashCommands] }),
        ...(provider.skills.length === 0 ? {} : { Skills: [...provider.skills] }),
        ...((preference?.hiddenModels.length ?? 0) === 0
          ? {}
          : { HiddenModels: [...preference!.hiddenModels] }),
        ...shownAndHidden(withCustomModels(provider, config.settings), preference),
      };
    });
}

type IOfferedModel = IProviderOption["Models"][number];

function shownAndHidden(
  models: IWireModels,
  preference: Parameters<typeof applyModelPreferences>[1],
): Pick<IProviderOption, "Models" | "Hidden"> {
  const hidden = new Set(preference?.hiddenModels ?? []);
  const shown: IOfferedModel[] = [];
  const kept: NonNullable<IProviderOption["Hidden"]> = [];
  const ordered = applyModelPreferences(models, {
    hiddenModels: [],
    modelOrder: preference?.modelOrder ?? [],
  });
  for (const model of ordered) {
    const offered: IOfferedModel = {
      Slug: model.slug,
      Name: model.name,
      ...(model.shortName === undefined ? {} : { ShortName: model.shortName }),
      ...(model.subProvider === undefined ? {} : { SubProvider: model.subProvider }),
      IsDefault: model.isDefault === true,
      ...(model.isLegacy === true ? { IsLegacy: true } : {}),
      ...(model.badge === "new" ? { IsNew: true as const } : {}),
      ...(model.capabilities == null
        ? {}
        : { Capabilities: model.capabilities as ModelCapabilities }),
    };
    if (model.isCustom !== true && hidden.has(model.slug)) {
      kept.push({ ...offered, Position: shown.length });
    } else {
      shown.push(offered);
    }
  }
  return { Models: shown, ...(kept.length === 0 ? {} : { Hidden: kept }) };
}

/**
 * The provider as a thread using `model` sees it. Follows `keepHiddenSelection` in
 * apps/web/src/modelSelection.ts: a model hidden after a thread picked it stays listed for it.
 */
export function keepingModel(
  provider: IProviderOption | undefined,
  model: string,
): IProviderOption | undefined {
  const held = provider?.Hidden?.find((candidate) => candidate.Slug === model);
  if (provider === undefined || held === undefined) return provider;
  const { Position, ...kept } = held;
  const models = [...provider.Models];
  models.splice(Position, 0, kept);
  return { ...provider, Models: models };
}

/** The providers as a thread using `selection` sees them. */
export const providersKeeping = (
  providers: IProviderOption[],
  selection: IWireModelSelection | null,
): IProviderOption[] =>
  selection === null || !providers.some((provider) => provider.Hidden !== undefined)
    ? providers
    : providers.map((provider) =>
        provider.InstanceId === selection.instanceId
          ? keepingModel(provider, selection.model)!
          : provider,
      );

export interface IInstanceBadge {
  Name: string;
  Initials: string;
  Accent?: string;
}

type IBadgedProvider = Pick<
  IWireServerConfig["providers"][number],
  "instanceId" | "driver" | "displayName" | "enabled" | "accentColor"
>;

/**
 * Follows deriveProviderInstanceEntries, applyProviderInstanceBranding and
 * sortProviderInstanceEntries in apps/web/src/providerInstances.ts: each driver's default instance
 * first, which `resolveProviderInstanceInitials` gives the first pick of initials.
 */
export function instanceEntries(
  providers: readonly IBadgedProvider[],
  instances: Readonly<Record<string, { config?: unknown } | undefined>> = {},
) {
  const entries = providers.map((provider) => {
    const raw = provider.driver === "acpRegistry" ? instances[provider.instanceId]?.config : null;
    const branding =
      raw !== null && typeof raw === "object" ? (raw as Readonly<Record<string, unknown>>) : null;
    const agentId =
      branding?.source === "local" || typeof branding?.agentId !== "string"
        ? ""
        : branding.agentId.trim();
    const driverKind = ProviderDriverKind.make(provider.driver);
    return {
      instanceId: provider.instanceId,
      driverKind,
      displayName: resolveProviderInstanceDisplayName({
        instanceId: ProviderInstanceId.make(provider.instanceId),
        driver: driverKind,
        displayName: provider.displayName,
      }),
      accentColor: normalizeProviderAccentColor(provider.accentColor),
      ...(agentId === "" ? {} : { acpRegistryAgentId: agentId }),
      enabled: provider.enabled,
      isDefault: provider.instanceId === defaultInstanceIdForDriver(driverKind),
    };
  });
  const drivers = [...new Set(entries.map((entry) => entry.driverKind))];
  return drivers.flatMap((driver) => {
    const bucket = entries.filter((entry) => entry.driverKind === driver);
    return [...bucket.filter((entry) => entry.isDefault), ...bucket.filter((e) => !e.isDefault)];
  });
}

export function instanceBadges(config: IWireServerConfig): Record<string, IInstanceBadge> {
  const entries = instanceEntries(config.providers, config.settings?.providerInstances ?? {});
  const badges: Record<string, IInstanceBadge> = {};
  for (const entry of entries) {
    if (!shouldShowInstanceBadge(entry, entries)) continue;
    badges[entry.instanceId] = {
      Name: entry.displayName,
      Initials: resolveProviderInstanceInitials(entry, entries),
      ...(entry.accentColor === undefined ? {} : { Accent: entry.accentColor }),
    };
  }
  return badges;
}

export const modelFavoritesOf = (config: IWireServerConfig): IModelFavorite[] =>
  (config.settings?.favorites ?? []).map((favorite) => ({
    Provider: favorite.provider,
    Model: favorite.model,
  }));

/**
 * Favorites first when any is offered, except on a started thread, which opens on its own provider,
 * and when the active provider isn't ready, whose tab says why.
 */
export function initialPickerTab(input: {
  Providers: ReadonlyArray<IProviderOption>;
  Favorites: ReadonlyArray<IModelFavorite>;
  ActiveInstanceId: string | null;
  Started: boolean;
  Unready?: ReadonlySet<string>;
  /** The active provider offers setup, or holds the thread's unavailable model. */
  ActiveNeedsAttention?: boolean;
}): string | null {
  const active = input.ActiveInstanceId ?? input.Providers[0]?.InstanceId ?? null;
  if (input.Started || input.ActiveNeedsAttention) return active;
  const offered = input.Favorites.some((favorite) =>
    input.Providers.some(
      (provider) =>
        provider.InstanceId === favorite.Provider &&
        !input.Unready?.has(provider.InstanceId) &&
        provider.Models.some((model) => model.Slug === favorite.Model),
    ),
  );
  return offered ? FAVORITES_TAB : active;
}

/** Whether a provider tab opens with its older models shown: only when the active model is one of them. */
export function legacyStartsExpanded(
  providers: ReadonlyArray<IProviderOption>,
  favorites: ReadonlyArray<IModelFavorite>,
  selection: IWireModelSelection | null,
): boolean {
  if (selection === null) return false;
  const model = providerOf(providers, selection)?.Models.find(
    (held) => held.Slug === selection.model,
  );
  return (
    model?.IsLegacy === true &&
    !favorites.some(
      (favorite) => favorite.Provider === selection.instanceId && favorite.Model === model.Slug,
    )
  );
}

// Follows appendUnavailableDynamicModelSelection in apps/web/src/modelSelection.ts.
/** Whether `active` uses a model this provider's catalog no longer lists, which stays shown for it. */
export function keepsUnavailable(
  provider: IProviderOption,
  active: IWireModelSelection | null,
): boolean {
  const slug = active?.instanceId === provider.InstanceId ? active.model.trim() : "";
  return (
    slug !== "" &&
    !(provider.HiddenModels ?? []).includes(slug) &&
    missingFromCatalog(provider, slug)
  );
}

/**
 * A provider tab lists favorites first, then its current models, with older ones behind Show more.
 * The Favorites tab lists favorites in provider order, and a query ranks every provider's models.
 */
export function pickerList(input: {
  Providers: ReadonlyArray<IProviderOption>;
  /** Providers whose models can't be picked now. */
  Unready?: ReadonlySet<string>;
  Favorites: ReadonlyArray<IModelFavorite>;
  Tab: string | null;
  Query: string;
  LegacyExpanded: boolean;
  Active: IWireModelSelection | null;
}): IPickerList {
  const favorites = new Set(
    input.Favorites.map((favorite) => favoriteKey(favorite.Provider, favorite.Model)),
  );
  const active = input.Active;
  const all = input.Providers.flatMap((provider) => {
    const models: Array<IProviderOption["Models"][number] & { IsUnavailable?: true }> =
      input.Unready?.has(provider.InstanceId) ? [] : [...provider.Models];
    if (active !== null && keepsUnavailable(provider, active)) {
      const slug = active.model.trim();
      models.push({ Slug: slug, Name: slug, IsDefault: false, IsUnavailable: true });
    }
    return models.map((model) => ({
      InstanceId: provider.InstanceId,
      Driver: provider.Driver,
      ProviderName: provider.Name,
      Slug: model.Slug,
      Name: model.Name,
      IsFavorite: favorites.has(favoriteKey(provider.InstanceId, model.Slug)),
      ...(model.IsNew ? { IsNew: true as const } : {}),
      ...(model.IsUnavailable ? { IsUnavailable: true as const } : {}),
      IsLegacy: model.IsLegacy === true,
      ShortName: model.ShortName,
      SubProvider: model.SubProvider,
    }));
  });
  const shown = (models: typeof all): IPickerModel[] =>
    models.map(({ IsLegacy: _legacy, ShortName: _short, SubProvider: _sub, ...model }) => model);
  if (input.Query.trim() !== "") {
    const ranked = rankModelPickerSearch(all, input.Query, (model) => ({
      driverKind: model.Driver ?? model.InstanceId,
      providerDisplayName: model.ProviderName,
      name: model.Name,
      slug: model.Slug,
      isFavorite: model.IsFavorite,
      ...(model.ShortName === undefined ? {} : { shortName: model.ShortName }),
      ...(model.SubProvider === undefined ? {} : { subProvider: model.SubProvider }),
    }));
    return { Models: shown(ranked), Legacy: null };
  }
  if (input.Tab === FAVORITES_TAB) {
    return { Models: shown(all.filter((model) => model.IsFavorite)), Legacy: null };
  }
  const tab = all.filter((model) => model.InstanceId === input.Tab);
  const ordered = [
    ...tab.filter((model) => model.IsFavorite),
    ...tab.filter((model) => !model.IsFavorite),
  ];
  const current = ordered.filter((model) => !model.IsLegacy || model.IsFavorite);
  const legacy = ordered.filter((model) => model.IsLegacy && !model.IsFavorite);
  if (legacy.length === 0) return { Models: shown(current), Legacy: null };
  return {
    Models: shown(input.LegacyExpanded ? [...current, ...legacy] : current),
    Legacy: { Count: legacy.length, Expanded: input.LegacyExpanded },
  };
}

export const RUNTIME_MODES: ReadonlyArray<IWireRuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

/** Why the organization's policy forbids `mode`, or null when it doesn't. */
export const runtimeModeDenial = (
  config: Pick<IWireServerConfig, "managedPolicy"> | null | undefined,
  mode: IWireRuntimeMode,
): string | null =>
  managedRuntimeModeDenial(
    config?.managedPolicy as Parameters<typeof managedRuntimeModeDenial>[0],
    mode,
  ) ?? null;

/**
 * What the policy says about a thread already in a mode it forbids, with the broadest of `modes` it
 * allows, or null when `mode` is allowed. Follows runtimeModeCeilingDenial in
 * apps/web/src/components/chat/ChatComposer.tsx.
 */
export function runtimeModeCeiling(
  config: Pick<IWireServerConfig, "managedPolicy"> | null | undefined,
  mode: IWireRuntimeMode,
  modes: ReadonlyArray<IWireRuntimeMode>,
): { Denial: string; Fallback: IWireRuntimeMode | null } | null {
  const Denial = runtimeModeDenial(config, mode);
  if (Denial === null) return null;
  const policy = config?.managedPolicy as Parameters<typeof clampManagedRuntimeMode>[0];
  return { Denial, Fallback: clampManagedRuntimeMode(policy, mode, modes) ?? null };
}

// Follows draftSupportedRuntimeModes in apps/web/src/components/chat/runtimeModeConfig.ts.
/** The modes at least one of these models' providers supports, or undefined for all of them. */
export function anySupportedModes(
  providers: readonly IProviderOption[],
  selections: ReadonlyArray<{ readonly instanceId: string }>,
): ReadonlyArray<IWireRuntimeMode> | undefined {
  const supported = selections.map(
    (selection) =>
      providers.find((provider) => provider.InstanceId === selection.instanceId)
        ?.SupportedRuntimeModes ?? [],
  );
  if (supported.some((modes) => modes.length === 0)) return undefined;
  return RUNTIME_MODES.filter((mode) => supported.some((modes) => modes.includes(mode)));
}

/** The modes a provider supports (all when it reports none) and the mode a thread really runs in. */
export function compatibleRuntimeMode(
  mode: IWireRuntimeMode,
  supported: ReadonlyArray<IWireRuntimeMode> | undefined,
) {
  const modes =
    supported !== undefined && supported.length > 0
      ? RUNTIME_MODES.filter((held) => supported.includes(held))
      : RUNTIME_MODES;
  return { Modes: modes, Mode: modes.includes(mode) ? mode : (modes[0] ?? mode) };
}
