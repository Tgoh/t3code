import {
  describeUnavailableProvider,
  getProviderStatusMessage,
  offersProviderSetup,
} from "@t3tools/client-runtime/provider-setup";
import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@t3tools/client-runtime/providerUpdateRequiredModels";
import { isProviderSnapshotPickerReady } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isProviderAvailable,
  officialAcpRegistryIconUrlForAgentId,
  resolveOfficialAcpRegistryIconUrl,
  type ServerProvider,
} from "@t3tools/contracts";

import type { IProviderOption, IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { keepsUnavailable } from "./modelOptions";

export interface IPickerProvider {
  InstanceId: string;
  Driver: string;
  Name: string;
  /** Its models are offered. */
  Ready: boolean;
  /** Its tab opens: it's ready, offers setup, or holds the thread's unavailable model. */
  Opens: boolean;
  /** Its name, or why it isn't ready. */
  Tip: string;
  /** What to set up, or null when there's nothing to. */
  Setup: string | null;
}

export interface IUpdateNotice {
  InstanceId: string;
  Text: string;
  /** Its own update reaches the version the models need. */
  Updatable: boolean;
}

const snapshotOf = (provider: IWireServerConfig["providers"][number]) =>
  provider as unknown as ServerProvider;

/**
 * Follows isProviderInstancePickerVisible and isProviderInstancePickerReady in
 * apps/web/src/providerInstances.ts, and selectableUnavailableInstanceIds in
 * apps/web/src/components/chat/ModelPickerContent.tsx.
 */
export function pickerProviders(
  config: Pick<IWireServerConfig, "providers"> | null,
  offered: ReadonlyArray<IProviderOption>,
  active: IWireModelSelection | null,
): IPickerProvider[] {
  return (config?.providers ?? [])
    .filter((provider) => provider.enabled)
    .map((provider) => {
      const snapshot = snapshotOf(provider);
      const option = offered.find((held) => held.InstanceId === provider.instanceId);
      const isAvailable = isProviderAvailable(snapshot);
      const Name = provider.displayName ?? provider.instanceId;
      const Ready = isAvailable && isProviderSnapshotPickerReady(snapshot);
      const Setup = offersProviderSetup(snapshot, {
        enabled: true,
        ready: Ready,
        hasModels: (option?.Models.length ?? 0) > 0,
      })
        ? getProviderStatusMessage(snapshot)
        : null;
      return {
        InstanceId: provider.instanceId,
        Driver: provider.driver,
        Name,
        Ready,
        Opens:
          Ready || Setup !== null || (option !== undefined && keepsUnavailable(option, active)),
        Tip: Ready
          ? Name
          : describeUnavailableProvider({
              displayName: Name,
              enabled: true,
              isAvailable,
              status: snapshot.status,
              snapshot,
            }),
        Setup,
      };
    });
}

/** The models `instanceIds`' providers hold back until they're updated, as one notice each. */
export function updateNotices(
  config: Pick<IWireServerConfig, "providers"> | null,
  instanceIds: ReadonlySet<string>,
  query: string,
): IUpdateNotice[] {
  return (config?.providers ?? []).flatMap((provider) => {
    if (!provider.enabled || !instanceIds.has(provider.instanceId)) return [];
    const snapshot = snapshotOf(provider);
    const Text = formatProviderUpdateRequiredNotice(snapshot, query);
    return Text === null
      ? []
      : [
          {
            InstanceId: provider.instanceId,
            Text,
            Updatable: !providerUpdateChannelLags(snapshot, query),
          },
        ];
  });
}

/**
 * An ACP Registry agent's own icon. Follows applyProviderInstanceBranding in
 * apps/web/src/providerInstances.ts and resolveProviderInstanceAcpRegistryIconUrl in
 * apps/web/src/components/chat/ProviderInstanceIcon.tsx.
 */
export function registryIconUrl(
  config: IWireServerConfig | null,
  instanceId: string | undefined,
): string | null {
  const provider = config?.providers.find((held) => held.instanceId === instanceId);
  if (provider?.driver !== "acpRegistry") return null;
  const raw = config?.settings?.providerInstances?.[provider.instanceId]?.config;
  const branding =
    raw !== null && typeof raw === "object" ? (raw as Readonly<Record<string, unknown>>) : {};
  if (branding.source === "local") return null;
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  return (
    resolveOfficialAcpRegistryIconUrl(text(branding.registryIconUrl) ?? provider.iconUrl ?? null) ??
    officialAcpRegistryIconUrlForAgentId(text(branding.agentId))
  );
}
