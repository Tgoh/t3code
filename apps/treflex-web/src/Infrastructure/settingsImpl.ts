// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each call
import { request, requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import {
  ClientServerSettingsPatch,
  type ClientSettings,
  ClientSettingsSchema,
  EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ArchivedShellSnapshot,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderInstanceMutation,
  ServerProviderUpdatedPayload,
  ServerSettings,
  UsageSummary,
  UsageSummaryInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { implementation } from "treflex";

import { isProjectSort } from "../projectOrder";
import { inEnvironment, onceRegistered } from "./commandsImpl";
import {
  archivedShellEffect,
  changeKeybindingEffect,
  checkProvidersEffect,
  type IWireArchivedShell,
  type IWireClientSettings,
  type IWireServerConfig,
  type IWireServerSettings,
  type IWireUsageSummary,
  consumeResetCreditEffect,
  refreshProvidersEffect,
  refreshUsageRatesEffect,
  saveProviderInstanceEffect,
  saveSecretSettingsEffect,
  setTelemetryTierEffect,
  storeClientSettingsEffect,
  storedClientSettingsEffect,
  updateProviderEffect,
  updateServerSettingsEffect,
  usageSummaryEffect,
} from "./settings";
import { answerOf, refusalOf } from "./serverError";
import { wireCodec } from "./wire";

// Stock's key (CLIENT_SETTINGS_STORAGE_KEY in apps/web/src/clientPersistenceStorage.ts).
const CLIENT_SETTINGS_KEY = "t3code:client-settings:v1";

// The wire types keep brands that the JSON codecs' encoded types drop, hence the casts.
const encodeSettingsJson = Schema.encodeSync(wireCodec(ServerSettings));
const encodeSettings = (value: ServerSettings) => encodeSettingsJson(value) as IWireServerSettings;
const decodePatch = Schema.decodeUnknownSync(wireCodec(ClientServerSettingsPatch));
const decodeMutation = Schema.decodeUnknownSync(wireCodec(ProviderInstanceMutation));
const decodeClient = Schema.decodeUnknownSync(wireCodec(ClientSettingsSchema));
// Fills the defaults a stored value lacks, such as a key added since it was saved.
const decodeStoredClient = Schema.decodeUnknownSync(Schema.toCodecJson(ClientSettingsSchema));
const encodeClientJson = Schema.encodeSync(wireCodec(ClientSettingsSchema));
const encodeClient = (value: ClientSettings) => encodeClientJson(value) as IWireClientSettings;
const encodeArchivedJson = Schema.encodeSync(wireCodec(OrchestrationV2ArchivedShellSnapshot));
const encodeArchived = (value: OrchestrationV2ArchivedShellSnapshot) =>
  encodeArchivedJson(value) as IWireArchivedShell;
const decodeUsageInput = Schema.decodeUnknownSync(wireCodec(UsageSummaryInput));
const encodeUsageJson = Schema.encodeSync(wireCodec(UsageSummary));
const encodeUsage = (value: UsageSummary) => encodeUsageJson(value) as IWireUsageSummary;

const encodeUpdatedJson = Schema.encodeSync(wireCodec(ServerProviderUpdatedPayload));
const encodeUpdated = (value: ServerProviderUpdatedPayload) =>
  encodeUpdatedJson(value) as { providers: IWireServerConfig["providers"] };

const allowAll = { authorize: () => Effect.void };

export const refreshProvidersImpl = implementation(refreshProvidersEffect, async (input) => {
  const environmentId = EnvironmentId.make(input.EnvironmentId);
  await refreshUsageLimits(
    environmentId,
    () =>
      onceRegistered(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.serverRefreshProviders, {
          limitsOnly: true,
          fresh: !input.Automatic,
          workspaceSnapshotsOnDemand: true,
          omitProviders: true,
        }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      ),
    input.Automatic,
  );
});

export const consumeResetCreditImpl = implementation(consumeResetCreditEffect, (input) =>
  inEnvironment(input.EnvironmentId, request(WS_METHODS.providerConsumeResetCredit, input.Input)),
);

export const updateProviderImpl = implementation(updateProviderEffect, async (input) => {
  const { providers } = encodeUpdated(
    await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverUpdateProvider, {
        provider: ProviderDriverKind.make(input.Driver),
        instanceId: ProviderInstanceId.make(input.InstanceId),
        ...(input.TargetVersion === null ? {} : { targetVersion: input.TargetVersion }),
      }),
    ),
  );
  return providers;
});

export const updateServerSettingsImpl = implementation(updateServerSettingsEffect, async (input) =>
  encodeSettings(
    await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverUpdateSettings, {
        patch: decodePatch(input.Patch),
        ...(input.InstanceMutation === null
          ? {}
          : { providerInstanceMutation: decodeMutation(input.InstanceMutation) }),
      }),
    ),
  ),
);

export const changeKeybindingImpl = implementation(changeKeybindingEffect, async (input) => {
  const { Change: change } = input;
  await inEnvironment(
    input.EnvironmentId,
    change.Kind === "remove"
      ? request(WS_METHODS.serverRemoveKeybinding, change.Rule).pipe(Effect.asVoid)
      : request(WS_METHODS.serverUpsertKeybinding, {
          ...change.Rule,
          ...(change.Replace === null ? {} : { replace: change.Replace }),
        }).pipe(Effect.asVoid),
  );
});

export const setTelemetryTierImpl = implementation(setTelemetryTierEffect, (input) =>
  inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.serverSetTelemetryTier, {
      tier: input.Tier,
      ...(input.Raise ? { raise: true } : {}),
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  ),
);

export const saveSecretSettingsImpl = implementation(saveSecretSettingsEffect, (input) =>
  refusalOf(
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverUpdateSettings, { patch: decodePatch(input.Patch) }),
    ),
  ),
);

const FIELDS_DROPPED = "This environment does not support this setting. Update T3 Code on it.";

// Follows providerInstanceFieldsDropped in apps/web/src/components/settings/ProviderSettingsPanel.logic.ts.
/** An older server saves an instance without the fields its schema lacks, and still answers with success. */
function fieldsDropped(mutation: ProviderInstanceMutation, saved: ServerSettings): boolean {
  if (mutation.operation === "remove") return false;
  const kept = saved.providerInstances[mutation.instanceId];
  if (kept === undefined) return false;
  return Object.entries(mutation.instance).some(
    ([key, value]) =>
      key !== "config" && value !== undefined && kept[key as keyof typeof kept] === undefined,
  );
}

export const saveProviderInstanceImpl = implementation(
  saveProviderInstanceEffect,
  async (input) => {
    const mutation = decodeMutation(input.Mutation);
    const answer = await answerOf(
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.serverUpdateSettings, {
          patch: decodePatch(input.Patch),
          providerInstanceMutation: mutation,
        }),
      ),
    );
    if (answer.Error !== null) return answer.Error;
    return fieldsDropped(mutation, answer.Data) ? FIELDS_DROPPED : null;
  },
);

export const checkProvidersImpl = implementation(checkProvidersEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.serverRefreshProviders, {
      refreshModels: true,
      ...(input.InstanceId === null
        ? { reloadSecrets: true, omitProviders: true }
        : { instanceId: ProviderInstanceId.make(input.InstanceId) }),
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
});

// Treflex queues follow-ups by default where stock steers. Saved settings always carry stock's
// "steer", so each browser is switched to "queue" once, and a later choice of "steer" holds.
// The key predates the rename; a new one would switch every browser again.
const QUEUE_DEFAULT_KEY = "reflex:follow-up-queue-default:v1";
// Likewise for file links, which treflex opens in the side panel by default and stock in a dialog.
const FILE_LINK_DEFAULT_KEY = "treflex:file-link-panel-default:v1";
const TREFLEX_DEFAULTS = { followUpBehavior: "queue", fileLinkOpenTarget: "panel" };

// Treflex sorts projects manually by default where stock sorts by update, and saved settings
// always carry stock's default, so each browser takes its old treflex sort once.
const PROJECT_SORT_MOVED_KEY = "reflex:project-sort-moved:v1";
const LEGACY_PROJECT_SORT_KEY = "reflex-web:project-sort";
const LEGACY_PROJECT_SORT_DEFAULT = "manual";

function readClientSettings(): unknown {
  try {
    const held = localStorage.getItem(CLIENT_SETTINGS_KEY);
    const parsed: unknown = held === null ? {} : JSON.parse(held);
    let settings = typeof parsed === "object" && parsed !== null ? parsed : {};
    let changed = false;
    if (localStorage.getItem(QUEUE_DEFAULT_KEY) === null) {
      settings = { ...settings, followUpBehavior: TREFLEX_DEFAULTS.followUpBehavior };
      localStorage.setItem(QUEUE_DEFAULT_KEY, "1");
      changed = true;
    }
    if (localStorage.getItem(FILE_LINK_DEFAULT_KEY) === null) {
      settings = { ...settings, fileLinkOpenTarget: TREFLEX_DEFAULTS.fileLinkOpenTarget };
      localStorage.setItem(FILE_LINK_DEFAULT_KEY, "1");
      changed = true;
    }
    if (localStorage.getItem(PROJECT_SORT_MOVED_KEY) === null) {
      const sort = parseJson(localStorage.getItem(LEGACY_PROJECT_SORT_KEY) ?? "null");
      settings = {
        ...settings,
        sidebarProjectSortOrder: isProjectSort(sort) ? sort : LEGACY_PROJECT_SORT_DEFAULT,
      };
      localStorage.removeItem(LEGACY_PROJECT_SORT_KEY);
      localStorage.setItem(PROJECT_SORT_MOVED_KEY, "1");
      changed = true;
    }
    if (changed) localStorage.setItem(CLIENT_SETTINGS_KEY, JSON.stringify(settings));
    return settings;
  } catch {
    return TREFLEX_DEFAULTS;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function decodeStored(held: unknown): ClientSettings {
  try {
    return decodeClient(held);
  } catch {
    return decodeStoredClient(held);
  }
}

export function storedClientSettings(): IWireClientSettings {
  try {
    return encodeClient(decodeStored(readClientSettings()));
  } catch {
    return encodeClient(decodeStoredClient(TREFLEX_DEFAULTS));
  }
}

export const storedClientSettingsImpl = implementation(
  storedClientSettingsEffect,
  storedClientSettings,
);

export const storeClientSettingsImpl = implementation(storeClientSettingsEffect, (effect) => {
  localStorage.setItem(
    CLIENT_SETTINGS_KEY,
    JSON.stringify(encodeClient(decodeClient(effect.Settings))),
  );
});

export const archivedShellImpl = implementation(archivedShellEffect, async (input) =>
  encodeArchived(
    await onceRegistered(
      input.EnvironmentId,
      request(ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot, {}),
    ),
  ),
);

export const usageSummaryImpl = implementation(usageSummaryEffect, async (input, action) =>
  encodeUsage(
    await onceRegistered(
      input.EnvironmentId,
      request(WS_METHODS.serverGetUsageSummary, decodeUsageInput(input.Input)),
      action?.signal,
    ),
  ),
);

export const refreshUsageRatesImpl = implementation(refreshUsageRatesEffect, async (input) => {
  await inEnvironment(input.EnvironmentId, request(WS_METHODS.serverRefreshUsageRates, {}));
});
