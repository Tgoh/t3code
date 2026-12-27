import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import { AuthProvidersManageScope, sessionGrantsScope } from "@t3tools/contracts";
import { Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IEditInstance } from "./instanceEdits";
import { configOf, configText } from "./providerFields";
import { instanceOf } from "./providerSettings";
import { ProviderSetupRows } from "./ProviderSetupRows";
import { isSignedIn, setupKind } from "./providerSignIn";
import { SettingsRowFrame } from "./SettingsView";
import { buttonVariants } from "./ui/Button";

/** The provider instance, and what's left to do to set it up. */
export function useInstance(config: () => IWireServerConfig, instanceId: () => string) {
  const environmentState = useEntity(useProvider(Environment));
  const provider = () => config().providers.find((held) => held.instanceId === instanceId());
  const stored = () =>
    config().settings.providerInstances?.[instanceId() as never] as { driver: string } | undefined;
  const driver = () => stored()?.driver ?? provider()?.driver ?? "";
  const instance = () =>
    instanceOf(config().settings, { InstanceId: instanceId(), Driver: driver() });
  return {
    provider,
    driver,
    instance,
    name: () => provider()?.displayName ?? getProviderClient(driver())?.label ?? instanceId(),
    kind: () => setupKind(provider(), driver(), instance().config),
    canManage: () => sessionGrantsScope(environmentState().Session, AuthProvidersManageScope),
    environmentLabel: () => environmentState().Label || "this environment",
    signedIn: () => isSignedIn(provider(), null),
  };
}

/** Everything to set up on one provider instance, as rows of a settings section. */
export function InstanceSetup(props: {
  config: IWireServerConfig;
  instanceId: string;
  onEdit: IEditInstance;
  /** Connects a ChatGPT account as soon as this shows. */
  connects?: boolean;
  /** Offers to leave T3 Code's ChatGPT sign-in for the CLI's own. */
  offersCli?: boolean;
  onCancelled?: () => void;
}) {
  const held = useInstance(
    () => props.config,
    () => props.instanceId,
  );
  const target = () => ({ InstanceId: props.instanceId, Driver: held.driver() });
  return (
    <Show
      when={held.kind()}
      fallback={
        <SettingsRowFrame
          title="Account"
          description={
            held.provider() === undefined
              ? "Discovering sign-in methods…"
              : "No in-app sign-in advertised. Follow the provider's docs to finish setup."
          }
          control={
            <Show when={held.provider()?.setup?.documentationUrl}>
              {(docs) => (
                <a
                  class={buttonVariants({ variant: "outline", size: "sm" })}
                  href={docs()}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open docs
                </a>
              )}
            </Show>
          }
        />
      }
    >
      {(kind) => (
        <ProviderSetupRows
          kind={kind()}
          instanceId={props.instanceId}
          provider={held.provider()}
          name={getProviderClient(held.driver())?.label ?? held.name()}
          environmentLabel={held.environmentLabel()}
          binaryPath={configText(held.instance().config, "binaryPath")}
          enabled={held.provider()?.enabled ?? held.instance().enabled !== false}
          canManage={held.canManage()}
          connects={props.connects === true}
          onEnable={() =>
            void props.onEdit(target(), (instance) => ({ ...instance, enabled: true }))
          }
          onUseCli={
            props.offersCli === true
              ? () =>
                  void props.onEdit(target(), (instance) => ({
                    ...instance,
                    enabled: true,
                    config: { ...configOf(instance.config), enabled: true, setupMode: "existing" },
                  }))
              : undefined
          }
          onCancelled={props.onCancelled}
        />
      )}
    </Show>
  );
}
