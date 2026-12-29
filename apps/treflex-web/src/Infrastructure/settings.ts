import type {
  ClientServerSettingsPatch,
  ClientSettings,
  KeybindingRule,
  OrchestrationV2ArchivedShellSnapshot,
  ProviderConsumeResetCreditInput,
  ProviderConsumeResetCreditResult,
  ProviderInstanceMutation,
  ServerConfig,
  ServerSettings,
  ServerTelemetryStatus,
  TelemetryTier,
  UsageSummary,
  UsageSummaryInput,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { Wire } from "./wire";

export type IWireServerConfig = Wire<ServerConfig>;
export type IWireServerSettings = Wire<ServerSettings>;
export type IWireSettingsPatch = Wire<typeof ClientServerSettingsPatch.Type>;
export type IWireInstanceMutation = Wire<ProviderInstanceMutation>;
export type IWireClientSettings = Wire<ClientSettings>;
export type IWireArchivedShell = Wire<OrchestrationV2ArchivedShellSnapshot>;
export type IWireUsageSummary = Wire<UsageSummary>;
export type IWireUsageInput = Wire<UsageSummaryInput>;

interface IRefreshProvidersEffect extends Effect {
  $Type: "refreshProviders";
  EnvironmentId: string;
  /** Skipped when this environment was refreshed in the last five minutes, as stock does. */
  Automatic: boolean;
}

export const refreshProvidersEffect = defineEffect<IRefreshProvidersEffect, void>(
  "refreshProviders",
);

interface IConsumeResetCreditEffect extends Effect {
  $Type: "consumeResetCredit";
  EnvironmentId: string;
  Input: ProviderConsumeResetCreditInput;
}

/** Spends a reset credit, which can't be undone. */
export const consumeResetCreditEffect = defineEffect<
  IConsumeResetCreditEffect,
  ProviderConsumeResetCreditResult
>("consumeResetCredit");

interface IUpdateProviderEffect extends Effect {
  $Type: "updateProvider";
  EnvironmentId: string;
  Driver: string;
  InstanceId: string;
  TargetVersion: string | null;
}

/** Answers once the update has finished, with every provider's status. */
export const updateProviderEffect = defineEffect<
  IUpdateProviderEffect,
  IWireServerConfig["providers"]
>("updateProvider");

interface IUpdateServerSettingsEffect extends Effect {
  $Type: "updateServerSettings";
  EnvironmentId: string;
  Patch: IWireSettingsPatch;
  InstanceMutation: IWireInstanceMutation | null;
}

export const updateServerSettingsEffect = defineEffect<
  IUpdateServerSettingsEffect,
  IWireServerSettings
>("updateServerSettings");

export type IKeybindingChange =
  | { Kind: "remove"; Rule: KeybindingRule }
  | { Kind: "upsert"; Rule: KeybindingRule; Replace: KeybindingRule | null };

interface IChangeKeybindingEffect extends Effect {
  $Type: "changeKeybinding";
  EnvironmentId: string;
  Change: IKeybindingChange;
}

/** The config stream delivers the changed shortcuts. */
export const changeKeybindingEffect = defineEffect<IChangeKeybindingEffect, void>(
  "changeKeybinding",
);

interface ISetTelemetryTierEffect extends Effect {
  $Type: "setTelemetryTier";
  EnvironmentId: string;
  Tier: TelemetryTier;
  /** The server keeps its level, and still answers, when a write without this would raise it. */
  Raise: boolean;
}

export const setTelemetryTierEffect = defineEffect<ISetTelemetryTierEffect, ServerTelemetryStatus>(
  "setTelemetryTier",
);

interface ISaveSecretSettingsEffect extends Effect {
  $Type: "saveSecretSettings";
  EnvironmentId: string;
  Patch: IWireSettingsPatch;
}

/** Saves a patch that holds a secret, answering with the server's refusal or null. */
export const saveSecretSettingsEffect = defineEffect<ISaveSecretSettingsEffect, string | null>(
  "saveSecretSettings",
  { redact: true },
);

interface ISaveProviderInstanceEffect extends Effect {
  $Type: "saveProviderInstance";
  EnvironmentId: string;
  Mutation: IWireInstanceMutation;
  Patch: IWireSettingsPatch;
}

/**
 * Saves one provider instance, whose config and variables can hold secrets, with a patch of other
 * settings. Answers with why it wasn't saved, or null.
 */
export const saveProviderInstanceEffect = defineEffect<ISaveProviderInstanceEffect, string | null>(
  "saveProviderInstance",
  { redact: true },
);

interface ICheckProvidersEffect extends Effect {
  $Type: "checkProviders";
  EnvironmentId: string;
  /** Null checks every provider, and reads stored secrets again. */
  InstanceId: string | null;
}

/** Checks providers again, their models included. */
export const checkProvidersEffect = defineEffect<ICheckProvidersEffect, void>("checkProviders");

interface IStoredClientSettingsEffect extends Effect {
  $Type: "storedClientSettings";
}

/** The whole object with stock's defaults filled in. */
export const storedClientSettingsEffect = defineEffect<
  IStoredClientSettingsEffect,
  IWireClientSettings
>("storedClientSettings", { settles: "sync" });

interface IStoreClientSettingsEffect extends Effect {
  $Type: "storeClientSettings";
  Settings: IWireClientSettings;
}

export const storeClientSettingsEffect = defineEffect<IStoreClientSettingsEffect, void>(
  "storeClientSettings",
);

interface IArchivedShellEffect extends Effect {
  $Type: "archivedShell";
  EnvironmentId: string;
}

export const archivedShellEffect = defineEffect<IArchivedShellEffect, IWireArchivedShell>(
  "archivedShell",
);

interface IUsageSummaryEffect extends Effect {
  $Type: "usageSummary";
  EnvironmentId: string;
  Input: IWireUsageInput;
}

export const usageSummaryEffect = defineEffect<IUsageSummaryEffect, IWireUsageSummary>(
  "usageSummary",
);

interface IRefreshUsageRatesEffect extends Effect {
  $Type: "refreshUsageRates";
  EnvironmentId: string;
}

export const refreshUsageRatesEffect = defineEffect<IRefreshUsageRatesEffect, void>(
  "refreshUsageRates",
);
