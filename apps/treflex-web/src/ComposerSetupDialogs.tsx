import { lazy, Loading, Match, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { openView } from "./Settings";
import { Caught } from "./ui/Caught";
import { Presence } from "./ui/Presence";

const AddProviderDialog = lazy(() => import("./AddProviderDialog"));
const ProviderSetupDialog = lazy(() => import("./ProviderSetupDialog"));

/** What the model menu opened: one instance's setup, or the Add provider wizard. */
export type IComposerSetup = { Kind: "setup"; InstanceId: string } | { Kind: "add" };

/** Sets a provider up or adds one over the thread, so its draft stays in view. */
export function ComposerSetupDialogs(props: { shown: IComposerSetup | null; onClose: () => void }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const shown = () => {
    const config = environmentState().Replica.Config;
    return props.shown !== null && config !== null && { ...props.shown, Config: config };
  };
  return (
    <Presence when={shown()}>
      {(held) => (
        <Caught
          fallback={
            <p role="alert" class="m-0 px-2 text-[0.8125rem] text-destructive">
              Couldn't load provider setup. Reload to try again.
            </p>
          }
        >
          <Loading fallback={null}>
            <Switch>
              <Match when={held().Kind === "add"}>
                <AddProviderDialog
                  config={held().Config as IWireServerConfig}
                  environmentLabel={environmentState().Label || "this environment"}
                  onAdded={() => {}}
                  onClose={() => props.onClose()}
                />
              </Match>
              <Match when={instanceOf(held())}>
                {(instanceId) => (
                  <ProviderSetupDialog
                    config={held().Config as IWireServerConfig}
                    instanceId={instanceId()}
                    onSettings={() => {
                      props.onClose();
                      void dispatch(openView, environment, { Kind: "settings", Page: "providers" });
                    }}
                    onClose={() => props.onClose()}
                  />
                )}
              </Match>
            </Switch>
          </Loading>
        </Caught>
      )}
    </Presence>
  );
}

const instanceOf = (shown: IComposerSetup) => (shown.Kind === "setup" ? shown.InstanceId : null);
