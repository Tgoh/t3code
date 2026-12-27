// Follows AddProviderInstanceDialog.tsx and AddProviderInstanceDialog.logic.ts in
// apps/web/src/components/settings.
import { getProviderClient, providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isManagedDriverAllowed,
  type ManagedPolicySummary,
  type ProviderDriverKind,
  resolveOfficialAcpRegistryIconUrl,
} from "@t3tools/contracts";

import type { IRegistryAgent } from "./Infrastructure/acpRegistry";
import type { IWireServerSettings } from "./Infrastructure/settings";
import {
  configOf,
  configText,
  type IConfig,
  type ProviderClientDefinition,
} from "./providerFields";
import type { IWireInstance } from "./providerSettings";
import type { IVariable } from "./providerVariables";

export const ACP_DRIVER = "acpRegistry";
const FIRST_DRIVER = "codex";

/** How an ACP agent is chosen: from the registry, by its ID, or as a command on the server. */
export type IAcpSource = "search" | "manual" | "local";

export interface IOffer {
  Featured: readonly ProviderClientDefinition[];
  More: readonly ProviderClientDefinition[];
  Acp: boolean;
}

/** The drivers a new instance can have, less the ones the organization's policy leaves out. */
export function offeredDrivers(policy: ManagedPolicySummary | undefined): IOffer {
  const allowed = (driver: string) => isManagedDriverAllowed(policy, driver as ProviderDriverKind);
  const own = providerClients.definitions.filter(
    ({ driverKind }) => driverKind !== ACP_DRIVER && allowed(driverKind),
  );
  return {
    Featured: own.filter((definition) => definition.featured !== false),
    More: own.filter((definition) => definition.featured === false),
    Acp: allowed(ACP_DRIVER),
  };
}

export const firstDriver = (offer: IOffer): string =>
  (offer.Featured[0] ?? offer.More[0])?.driverKind ?? (offer.Acp ? ACP_DRIVER : FIRST_DRIVER);

/** A policy that allows no driver leaves nothing to add. */
export const canAddProviders = (policy: ManagedPolicySummary | undefined) =>
  policy?.limits?.providers?.allowedDrivers?.length !== 0;

export interface IIdentityDraft {
  Label: string;
  Accent: string;
  /** Null while the ID still follows the label. */
  InstanceId: string | null;
}

/** Codex and Claude run under their own IDs before anything is configured. */
export const takenInstanceIds = (settings: IWireServerSettings): ReadonlySet<string> =>
  new Set(["codex", "claudeAgent", ...Object.keys(settings.providerInstances ?? {})]);

const driverLabel = (driver: string) => getProviderClient(driver)?.label ?? driver;

export const newIdentity = (driver: string): IIdentityDraft => ({
  Label: driverLabel(driver),
  Accent: "",
  InstanceId: null,
});

export function draftInstanceId(
  driver: string,
  identity: IIdentityDraft,
  taken: ReadonlySet<string>,
): string {
  if (identity.InstanceId !== null) return identity.InstanceId;
  const plain = driver === ACP_DRIVER ? `${driver}_custom` : driver;
  return deriveAvailableInstanceId(
    (label) => (label === driverLabel(driver) ? plain : deriveInstanceId(driver, label) || plain),
    identity.Label,
    taken,
  );
}

export function instanceIdError(id: string, taken: ReadonlySet<string>): string | null {
  if (id === "") return "Instance ID is required.";
  if (id.length > 64) return "Instance ID must be 64 characters or fewer.";
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)) {
    return "Instance ID must start with a letter and use only letters, digits, '-', or '_'.";
  }
  return taken.has(id) ? `An instance named '${id}' already exists.` : null;
}

/** Why the agent isn't chosen yet, or null once it is or the driver isn't ACP. */
export function acpSelectionError(
  driver: string,
  source: IAcpSource,
  agent: IRegistryAgent | null,
  config: IConfig,
): string | null {
  if (driver !== ACP_DRIVER) return null;
  if (source === "local") {
    return configText(config, "commandPath").trim() === "" ? "Executable is required." : null;
  }
  const chosen = source === "search" ? agent !== null : configText(config, "agentId").trim() !== "";
  return chosen ? null : "Select an ACP or configure one manually.";
}

export interface IStepErrors {
  Selection: string | null;
  InstanceId: string | null;
}

const PROVIDER_STEP = 0;
export const IDENTITY_STEP = 1;
export const CONFIG_STEP = 2;

export const wizardSteps = (driver: string, source: IAcpSource): readonly string[] => {
  if (driver !== ACP_DRIVER) return ["Provider", "Identity", "Config"];
  return source === "local" ? ["Provider", "Identity"] : ["Provider", "Identity", "Sign in"];
};

/** The step that adds the instance. Signing in to an ACP agent comes after it. */
export const addingStep = (driver: string) => (driver === ACP_DRIVER ? IDENTITY_STEP : CONFIG_STEP);

/** The step a move lands on: the first one passed on the way whose error blocks it. */
export function landingStep(
  from: number,
  to: number,
  errors: IStepErrors,
): { Step: number; Blocked: boolean } {
  const passes = (step: number) => from <= step && to > step;
  if (errors.Selection !== null && passes(PROVIDER_STEP)) {
    return { Step: PROVIDER_STEP, Blocked: true };
  }
  if (errors.InstanceId !== null && passes(IDENTITY_STEP)) {
    return { Step: IDENTITY_STEP, Blocked: true };
  }
  return { Step: to, Blocked: false };
}

/** The config an agent from the registry runs with. */
export function registryAgentConfig(agent: IRegistryAgent): IConfig {
  const icon = resolveOfficialAcpRegistryIconUrl(agent.icon);
  return {
    agentId: agent.id,
    distribution: "auto",
    ...(icon === null ? {} : { registryIconUrl: icon }),
  };
}

export const hasRegistryAgent = (settings: IWireServerSettings, agentId: string): boolean =>
  Object.values(settings.providerInstances ?? {}).some(
    ({ driver, config }) =>
      driver === ACP_DRIVER &&
      configText(config, "source") !== "local" &&
      configOf(config).agentId === agentId,
  );

export function newInstance(
  driver: string,
  identity: IIdentityDraft,
  held: IConfig,
  variables: readonly IVariable[],
): IWireInstance {
  const config = driver === "codex" ? { ...held, setupMode: "existing" } : held;
  const label = identity.Label.trim();
  const accentColor = normalizeProviderAccentColor(identity.Accent);
  return {
    driver: driver as ProviderDriverKind,
    enabled: true,
    ...(label === "" ? {} : { displayName: label }),
    ...(accentColor === undefined ? {} : { accentColor }),
    ...(Object.keys(config).length === 0 ? {} : { config }),
    ...(variables.length === 0 ? {} : { environment: [...variables] }),
  } as IWireInstance;
}
