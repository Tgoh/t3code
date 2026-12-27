import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import { getProviderClient, providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  isProviderCheckPending,
  normalizeProviderAccentColor,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  DEFAULT_SERVER_SETTINGS,
  defaultInstanceIdForDriver,
  disallowedProviderMessage,
  isManagedDriverAllowed,
  type ManagedPolicySummary,
  type ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  resolveProviderInstanceEnabled,
  withProviderUsageAccess,
} from "@t3tools/contracts";
import {
  type CustomModelDefinition,
  readCustomModelEntries,
  toCustomModelSetting,
} from "@t3tools/shared/model";
import { foldSearchText } from "@t3tools/shared/path";

import type {
  IWireInstanceMutation,
  IWireServerConfig,
  IWireServerSettings,
  IWireSettingsPatch,
} from "./Infrastructure/settings";
import { configOf, configText, type IConfig } from "./providerFields";

type IWireProvider = IWireServerConfig["providers"][number];
type IWireProviderModel = IWireProvider["models"][number];
export type IWireInstance = IWireServerSettings["providerInstances"][ProviderInstanceId];

export interface IProviderModelRow {
  Slug: string;
  Name: string;
  Hidden: boolean;
  Favorite: boolean;
  Custom: boolean;
  /** False for a favorite the provider no longer lists, kept so its star can be cleared. */
  Reported: boolean;
  Tags: string[];
}

export type IProviderStatus = "disabled" | "error" | "neutral" | "ready" | "warning";

export interface IProviderRow {
  InstanceId: string;
  Driver: string;
  Name: string;
  Accent: string | undefined;
  Enabled: boolean;
  Status: IProviderStatus;
  Version: string | null;
  Headline: string;
  Detail: string | null;
  /** The whole of what's wrong, where `Detail` only names it. */
  Diagnostic: string | null;
  /** The signed-in account's address, and what kind of sign-in it is. */
  Email: string | null;
  AuthLabel: string | null;
  ReadsUsage: boolean;
  UsageAccessAllowed: boolean;
  Models: IProviderModelRow[];
}

const ALIAS_SLUGS = new Set(["default", "auto"]);

const hasReasoningControl = (model: Pick<IWireProviderModel, "capabilities">) =>
  (model.capabilities?.optionDescriptors ?? []).some((descriptor) =>
    isReasoningControl(descriptor as ProviderOptionDescriptor),
  );

// Follows describeModelCapabilities in apps/web/src/components/settings/ProviderModelsSection.tsx.
function modelTags(
  model: Pick<IWireProviderModel, "slug" | "isCustom" | "capabilities">,
  flagMissingReasoning: boolean,
): string[] {
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const tags: string[] = [];
  const fast = descriptors.some(
    (descriptor) =>
      descriptor.id === "fastMode" ||
      (descriptor.id === "serviceTier" &&
        descriptor.type === "select" &&
        descriptor.options.some((option) => option.id === "fast" || option.label === "Fast")),
  );
  if (fast) tags.push("Fast mode");
  if (
    flagMissingReasoning &&
    model.isCustom !== true &&
    model.capabilities != null &&
    !ALIAS_SLUGS.has(model.slug) &&
    !hasReasoningControl(model)
  ) {
    tags.push("No reasoning");
  }
  return tags;
}

// Follows isAntigravitySignInUnchecked in apps/web/src/components/settings/providerStatus.ts.
const isAntigravitySignInUnchecked = (provider: IWireProvider) =>
  provider.driver === "antigravity" &&
  provider.installed &&
  provider.status === "warning" &&
  provider.auth.status === "unknown" &&
  (provider.auth.type === undefined ||
    provider.auth.type === "oauth-personal" ||
    provider.auth.type === "oauth-business");

const authLabel = (auth: IWireProvider["auth"]) =>
  auth.type === "customEndpoint" ? "Custom API endpoint" : (auth.label ?? auth.type);

// Follows getProviderStatusKey in providerStatus.ts.
function providerStatus(provider: IWireProvider | undefined): IProviderStatus {
  if (provider === undefined) return "warning";
  if (!provider.enabled) return "disabled";
  return isAntigravitySignInUnchecked(provider) ? "neutral" : provider.status;
}

// Follows getProviderSummary in providerStatus.ts, with welcomeAgentState's "checking" from
// apps/web/src/onboarding/welcomePage.logic.ts.
export function providerSummary(provider: IWireProvider | undefined): {
  Headline: string;
  Detail: string | null;
} {
  if (provider === undefined) {
    return {
      Headline: "Checking provider status",
      Detail: "Waiting for the server to report installation and authentication details.",
    };
  }
  const { message } = provider;
  if (!provider.enabled || provider.status === "disabled") {
    return { Headline: "Disabled", Detail: null };
  }
  if (
    provider.availability !== "unavailable" &&
    provider.driver !== "acpRegistry" &&
    isProviderCheckPending(provider)
  ) {
    return { Headline: "Checking provider status", Detail: message ?? null };
  }
  if (!provider.installed) {
    return { Headline: "Not found", Detail: message ?? "CLI not detected on PATH." };
  }
  const label = authLabel(provider.auth);
  if (provider.auth.status === "unauthenticated") {
    return {
      Headline: label ? `Not authenticated · ${label}` : "Not authenticated",
      Detail: message ?? null,
    };
  }
  if (isAntigravitySignInUnchecked(provider)) {
    return { Headline: "Installed · Sign-in not checked", Detail: message ?? null };
  }
  if (provider.status === "warning") {
    return {
      Headline: "Needs attention",
      Detail: message ?? "The provider is installed, but the server could not fully verify it.",
    };
  }
  if (provider.status === "error") {
    return {
      Headline: "Unavailable",
      Detail: message ?? "The provider failed its startup checks.",
    };
  }
  if (provider.auth.status === "authenticated") {
    return {
      Headline: label ? `Authenticated · ${label}` : "Authenticated",
      Detail: message ?? null,
    };
  }
  return { Headline: "Available", Detail: message ?? null };
}

const COMPATIBILITY: Record<string, string> = {
  broken: "Incompatible",
  unsupported: "Unsupported",
  graceful: "Limited support",
};

// Follows inlineStatusDetail in ProviderInstanceCard.tsx.
function shownSummary(provider: IWireProvider | undefined, status: IProviderStatus) {
  const { Headline: headline, Detail: detail } = providerSummary(provider);
  const compatibility = COMPATIBILITY[provider?.compatibilityAdvisory?.status ?? ""];
  if (compatibility === undefined) return { Headline: headline, Detail: detail, Diagnostic: null };
  return {
    Headline: headline,
    Detail: compatibility,
    Diagnostic: status === "warning" || status === "error" ? detail : null,
  };
}

export function instanceOf(
  settings: IWireServerSettings,
  target: Pick<IProviderRow, "InstanceId" | "Driver">,
): IWireInstance {
  return (
    settings.providerInstances?.[target.InstanceId as ProviderInstanceId] ?? {
      driver: target.Driver as ProviderDriverKind,
    }
  );
}

// Follows the rows in apps/web/src/components/settings/ProviderSettingsPanel.tsx, which leave out
// an enabled provider that has no client definition and no settings, such as Replay.
/** The instances the page lists: grouped by driver, the drivers in the clients' own order. */
function listedInstances(config: IWireServerConfig): Array<{ Id: string; Driver: string }> {
  const configured = Object.entries(config.settings.providerInstances ?? {}).map(
    ([id, instance]) => ({ Id: id, Driver: instance.driver as string }),
  );
  const reported = (id: string) => config.providers.some((provider) => provider.instanceId === id);
  const known = providerClients.definitions
    .filter(
      ({ driverKind }) =>
        driverKind !== "cursor" || reported(defaultInstanceIdForDriver(driverKind)),
    )
    .map(({ driverKind }) => driverKind as string);
  const rows = known.flatMap((driver) => {
    const kind = driver as ProviderDriverKind;
    const slot = defaultInstanceIdForDriver(kind) as string;
    const own = configured.filter((instance) => instance.Driver === driver);
    const holder = configured.find((instance) => instance.Id === slot);
    const showsSlot =
      holder !== undefined
        ? holder.Driver === driver
        : getProviderClient(driver)?.hasDefaultInstance !== false &&
          (driver === "codex" ||
            driver === "claudeAgent" ||
            resolveProviderInstanceEnabled({ driver: kind }));
    return [
      ...(showsSlot ? [{ Id: slot, Driver: driver }] : []),
      ...own.filter((instance) => instance.Id !== slot),
    ];
  });
  const unknown = configured.filter((instance) => !known.includes(instance.Driver));
  const listed = new Set([...rows, ...unknown].map((row) => row.Id));
  const running = config.providers
    .filter((provider) => provider.enabled && !listed.has(provider.instanceId))
    .map((provider) => ({ Id: provider.instanceId as string, Driver: provider.driver as string }));
  return [...rows, ...unknown, ...running];
}

export function customModels(
  instance: Pick<IWireInstance, "driver" | "config">,
): readonly CustomModelDefinition[] {
  const stored = configOf(instance.config).customModels;
  return instance.driver === "antigravity" ? [] : readCustomModelEntries(stored);
}

// Follows deriveProviderModelsForDisplay in ProviderInstanceCard.tsx, and the favorites the
// provider doesn't list from ProviderModelsSection.tsx.
/** Every model, hidden ones too, in the stored order. */
function modelRows(
  settings: IWireServerSettings,
  id: ProviderInstanceId,
  instance: IWireInstance,
  provider: IWireProvider | undefined,
): IProviderModelRow[] {
  const live = provider?.models ?? [];
  const builtIn = live.filter((model) => model.isCustom !== true);
  const own = customModels(instance)
    .filter((entry) => !builtIn.some((model) => model.slug === entry.slug))
    .map((entry) => ({
      slug: entry.slug,
      name: entry.name,
      isCustom: true,
      capabilities: (entry.capabilities ??
        live.find((model) => model.isCustom === true && model.slug === entry.slug)?.capabilities ??
        null) as IWireProviderModel["capabilities"],
    }));
  const reported = [...builtIn, ...own];
  const slugs = new Set<string>(reported.map((model) => model.slug));
  const favorites = (settings.favorites ?? [])
    .filter((favorite) => favorite.provider === id)
    .map((favorite) => favorite.model as string);
  const gone = favorites
    .filter((slug) => !slugs.has(slug))
    .map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null }));
  const preferences = settings.providerModelPreferences?.[id];
  const hidden = new Set<string>(preferences?.hiddenModels ?? []);
  const order = new Map<string, number>(
    (preferences?.modelOrder ?? []).map((slug, index) => [slug, index]),
  );
  const rank = (slug: string) => order.get(slug) ?? order.size;
  const flagMissingReasoning = reported.some(hasReasoningControl);
  return [...reported, ...gone]
    .toSorted((left, right) => rank(left.slug) - rank(right.slug))
    .map((model) => ({
      Slug: model.slug,
      Name: model.name,
      Hidden: model.isCustom !== true && hidden.has(model.slug),
      Favorite: favorites.includes(model.slug),
      Custom: model.isCustom === true,
      Reported: slugs.has(model.slug),
      Tags: modelTags(model, flagMissingReasoning),
    }));
}

export function providerRows(config: IWireServerConfig): IProviderRow[] {
  const { settings } = config;
  return listedInstances(config).map(({ Id: id, Driver: driver }) => {
    const instanceId = id as ProviderInstanceId;
    const instance = instanceOf(settings, { InstanceId: id, Driver: driver });
    const live = config.providers.find((provider) => provider.instanceId === id);
    const configured = settings.providerInstances?.[instanceId] !== undefined;
    const enabled =
      configured || getProviderClient(driver) !== undefined
        ? resolveProviderInstanceEnabled(instance as ProviderInstanceConfig)
        : live?.enabled === true;
    const provider = live && { ...live, enabled };
    const status = enabled ? providerStatus(provider) : "disabled";
    const signedIn = enabled && live?.auth.status === "authenticated";
    return {
      InstanceId: id,
      Driver: driver,
      Name: instanceName(instance, live),
      Accent: normalizeProviderAccentColor(instance.accentColor),
      Enabled: enabled,
      Status: status,
      Version: live?.version ?? null,
      ...(enabled
        ? shownSummary(provider, status)
        : { Headline: "Disabled", Detail: null, Diagnostic: null }),
      Email: (signedIn && live.auth.email?.trim()) || null,
      AuthLabel: (signedIn && authLabel(live.auth)) || null,
      ReadsUsage: USAGE_DRIVERS.has(driver),
      UsageAccessAllowed: instance.usageAccess === "allowed",
      Models: modelRows(settings, instanceId, instance, live),
    };
  });
}

const instanceName = (instance: IWireInstance, live?: IWireProvider): string =>
  instance.displayName?.trim() ||
  getProviderClient(instance.driver)?.label ||
  live?.displayName ||
  instance.driver;

/** One change to an instance, made to whatever it is when the change is saved. */
export type IInstanceEdit = (instance: IWireInstance) => IWireInstance;

export function withConfig(instance: IWireInstance, config: IConfig | undefined): IWireInstance {
  const { config: _config, ...rest } = instance;
  return config === undefined ? rest : { ...rest, config };
}

export const named =
  (name: string): IInstanceEdit =>
  ({ displayName: _name, ...rest }) =>
    name.trim() === "" ? rest : { ...rest, displayName: name.trim() };

/** Gives the instance an accent color, or with anything but a color takes it away. */
export const accented =
  (color: string): IInstanceEdit =>
  ({ accentColor: _accent, ...rest }) => {
    const accentColor = normalizeProviderAccentColor(color);
    return accentColor === undefined ? rest : { ...rest, accentColor };
  };

export const withCustomModels =
  (change: (models: readonly CustomModelDefinition[]) => CustomModelDefinition[]): IInstanceEdit =>
  (instance) =>
    withConfig(instance, {
      ...configOf(instance.config),
      customModels: change(customModels(instance)).map(toCustomModelSetting),
    });

// Follows updateInstance in ProviderSettingsPanel.tsx.
/** What else a provider's disabling changes: it can't go on writing titles and commit messages. */
export function disablingPatch(
  settings: IWireServerSettings,
  instanceId: string,
): IWireSettingsPatch {
  if (settings.textGenerationModelSelection?.instanceId !== instanceId) return {};
  return {
    textGenerationModelSelection: JSON.parse(
      JSON.stringify(DEFAULT_SERVER_SETTINGS.textGenerationModelSelection),
    ) as IWireServerSettings["textGenerationModelSelection"],
  };
}

export interface IInstanceRemoval {
  Kind: "delete" | "reset";
  Question: string;
  /** What goes with it, for the confirmation. */
  Consequence: string;
  Failure: string;
  /** The registry agent whose downloaded files may go too. */
  AgentId: string | null;
}

// Follows deleteInstance, resetDefaultInstance and confirmProviderInstanceRemoval in
// ProviderSettingsPanel.tsx.
/** How an instance's settings are taken away: a default one is reset. Null when it has none. */
export function removalOf(
  settings: IWireServerSettings,
  row: Pick<IProviderRow, "InstanceId" | "Driver" | "Name">,
): IInstanceRemoval | null {
  const instance = settings.providerInstances?.[row.InstanceId as ProviderInstanceId];
  if (instance === undefined) return null;
  const lost = "Its saved settings, including any custom binary path, will be removed.";
  const driver = row.Driver as ProviderDriverKind;
  if (getProviderClient(driver) && row.InstanceId === defaultInstanceIdForDriver(driver)) {
    const turnsOff =
      resolveProviderInstanceEnabled(instance as ProviderInstanceConfig) &&
      !resolveProviderInstanceEnabled({ driver });
    return {
      Kind: "reset",
      Question: `Reset the ${row.Name} provider to its defaults?`,
      Consequence: turnsOff ? `${lost} It will also be turned off.` : lost,
      Failure: "Could not reset provider instance",
      AgentId: null,
    };
  }
  const agentId = configText(instance.config, "agentId").trim();
  const downloads =
    driver === "acpRegistry" && configText(instance.config, "source") !== "local" && agentId !== "";
  return {
    Kind: "delete",
    Question: `Remove the ${row.Name} provider instance?`,
    Consequence: lost,
    Failure: "Could not delete provider instance",
    AgentId: downloads ? agentId : null,
  };
}

export interface IInstanceLocks {
  /** Keys inside the instance's config that can't change. */
  Config: ReadonlySet<string>;
  Variables: ReadonlySet<string>;
  /** Every variable is the administrator's, not only the named ones. */
  AllVariables: boolean;
  Reason: string;
}

// Follows managedInstanceLocks in apps/web/src/state/managedPolicy.ts.
/** What the organization's policy pins on instances of `driver`, or null when nothing is. */
export function instanceLocks(
  policy: ManagedPolicySummary | undefined,
  driver: string,
): IInstanceLocks | null {
  const paths = policy?.limits?.providers?.lockedInstanceFields?.[driver as ProviderDriverKind];
  if (policy === undefined || paths === undefined || paths.length === 0) return null;
  const under = (prefix: string) =>
    new Set(paths.flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])));
  return {
    Config: under("config."),
    Variables: under("environment."),
    AllVariables: paths.includes("environment"),
    Reason: `Managed by ${policy.organization}.`,
  };
}

/** Why the organization's policy won't let `driver` be turned on, or null when it will. */
export const driverDenial = (
  policy: ManagedPolicySummary | undefined,
  driver: string,
): string | null =>
  isManagedDriverAllowed(policy, driver as ProviderDriverKind)
    ? null
    : disallowedProviderMessage(policy?.organization, getProviderClient(driver)?.label ?? driver);

// Follows the `driverKind`s of PROVIDER_PRESENTATION in apps/web/src/components/usage/usageProviders.ts.
const USAGE_DRIVERS = new Set([
  "codex",
  "claudeAgent",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "muse",
]);

// Follows UsageAccessReads in apps/web/src/components/usage/UsageAccessReads.tsx.
export function usageAccessDescription(driver: string): string {
  switch (driver) {
    case "claudeAgent":
      return "Reads its session history, and its sign-in to match limits to your account and ask Anthropic for your reset credits.";
    case "opencode":
      return "Reads its usage database, and its Go key to ask OpenCode for your Go limits.";
    case "antigravity":
      return "Reads its conversation history, and its sign-in to ask Google for your limits.";
    case "cursor":
      return "Asks Grok Build for your account's usage, using the API key you gave T3 Code.";
    default:
      return "Reads its session history.";
  }
}

// Follows useUsageAccessChoices in apps/web/src/components/usage/UsageAccessDialog.tsx.
export function usageAccessWrite(
  settings: IWireServerSettings,
  instanceId: string,
  driver: string,
  allowed: boolean,
): IWireInstanceMutation {
  const id = ProviderInstanceId.make(instanceId);
  const instance = withProviderUsageAccess(
    settings.providerInstances?.[id] as ProviderInstanceConfig | undefined,
    driver as ProviderDriverKind,
    allowed ? "allowed" : "denied",
  );
  return { operation: "upsert", instanceId: id, instance: instance as never };
}

export const modelHiddenPatch = (
  instanceId: string,
  slug: string,
  hidden: boolean,
): IWireSettingsPatch => ({
  setModelsHidden: [{ provider: ProviderInstanceId.make(instanceId), model: slug, hidden }],
});

export const modelFavoritePatch = (
  instanceId: string,
  slug: string,
  favorite: boolean,
): IWireSettingsPatch => ({
  setModelFavorites: [{ provider: ProviderInstanceId.make(instanceId), model: slug, favorite }],
});

const builtInModels = (models: readonly IProviderModelRow[]) =>
  models.filter((model) => !model.Custom && model.Reported);

export const allBuiltInHidden = (row: Pick<IProviderRow, "Models">) => {
  const builtIn = builtInModels(row.Models);
  return builtIn.length > 0 && builtIn.every((model) => model.Hidden);
};

// Follows nextHiddenModelsForBulkToggle in ProviderModelsSection.tsx: hides every built-in model,
// or shows them all once they're all hidden.
export function bulkHiddenPatch(
  row: Pick<IProviderRow, "InstanceId" | "Models">,
): IWireSettingsPatch | null {
  const builtIn = builtInModels(row.Models);
  if (builtIn.length === 0) return null;
  const hidden = !allBuiltInHidden(row);
  return {
    setModelsHidden: builtIn.map((model) => ({
      provider: ProviderInstanceId.make(row.InstanceId),
      model: model.Slug,
      hidden,
    })),
  };
}

export type IModelGroup = "favorite" | "visible" | "hidden";

export interface IGroupedModel extends IProviderModelRow {
  Group: IModelGroup;
}

// Follows groupModelsForDisplay in ProviderModelsSection.tsx.
/**
 * Favorites, then shown models, then hidden ones, each in the stored order. `held` says where a
 * model toggled in this list was before, so its row doesn't jump away from the pointer.
 */
export function groupModels(
  models: readonly IProviderModelRow[],
  held: ReadonlyMap<string, boolean> = new Map(),
): IGroupedModel[] {
  const grouped = models.map((model): IGroupedModel => {
    const hidden = !model.Custom && (held.get(model.Slug) ?? model.Hidden);
    return { ...model, Group: model.Favorite ? "favorite" : hidden ? "hidden" : "visible" };
  });
  return (["favorite", "visible", "hidden"] as const).flatMap((group) =>
    grouped.filter((model) => model.Group === group),
  );
}

export const MODEL_FILTER_THRESHOLD = 8;

// Follows the model filter in ProviderModelsSection.tsx.
export const filterModels = <M extends IProviderModelRow>(
  models: readonly M[],
  filter: string,
): readonly M[] => {
  const needle = foldSearchText(filter.trim());
  return needle === ""
    ? models
    : models.filter(
        (model) =>
          foldSearchText(model.Name).includes(needle) ||
          foldSearchText(model.Slug).includes(needle),
      );
};

/** The listed order with `slug` moved one place, or null at either end of its group. */
export function modelMovePatch(
  instanceId: string,
  models: readonly IGroupedModel[],
  slug: string,
  direction: -1 | 1,
): IWireSettingsPatch | null {
  const from = models.findIndex((model) => model.Slug === slug);
  const to = from + direction;
  if (from === -1 || models[from]!.Group !== models[to]?.Group) return null;
  const order = models.map((model) => model.Slug);
  [order[from], order[to]] = [order[to]!, order[from]!];
  return {
    setProviderModelOrder: { provider: ProviderInstanceId.make(instanceId), modelOrder: order },
  };
}

// Follows handleRemove in ProviderModelsSection.tsx.
/** What's left to clear up once a custom model is removed: its place in the order and its star. */
export function removedModelPatch(
  settings: IWireServerSettings,
  instanceId: string,
  slug: string,
): IWireSettingsPatch {
  const id = ProviderInstanceId.make(instanceId);
  const order = settings.providerModelPreferences?.[id]?.modelOrder ?? [];
  const starred = (settings.favorites ?? []).some(
    (favorite) => favorite.provider === id && favorite.model === slug,
  );
  return {
    ...(order.includes(slug)
      ? {
          setProviderModelOrder: {
            provider: id,
            modelOrder: order.filter((model) => model !== slug),
          },
        }
      : {}),
    ...(starred ? modelFavoritePatch(instanceId, slug, false) : {}),
  };
}

export type { CustomModelDefinition };
