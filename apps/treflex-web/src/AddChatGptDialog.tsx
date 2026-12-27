// Follows apps/web/src/components/settings/AddCodexAccountDialog.tsx.
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { useInstanceEdits } from "./instanceEdits";
import { InstanceSetup } from "./InstanceSetup";
import { isConnected } from "./providerSignIn";
import { addChatGptAccount } from "./Settings";
import { SettingsRowFrame } from "./SettingsView";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Input } from "./ui/Input";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "./ui/Wizard";

/** Adds a ChatGPT account as a Codex instance of its own, signs in, and closes once it connects. */
export function AddChatGptDialog(props: {
  config: IWireServerConfig;
  note: JSX.Element;
  onAdded: (instanceId: string) => void;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const { edit } = useInstanceEdits();
  const adding = useInFlight(addChatGptAccount, () => environmentState());
  const [name, setName] = createSignal("Personal");
  const [added, setAdded] = createSignal<string | null>(null);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const displayName = () => `ChatGPT - ${name().trim()}`;

  createEffect(
    () => isConnected(props.config.providers.find((held) => held.instanceId === added())),
    (connected) => {
      if (connected) props.onClose();
    },
  );
  const add = async () => {
    if (name().trim() === "") return;
    setRefusal(null);
    const answer = await dispatch(addChatGptAccount, environment, displayName());
    if (answer === undefined) return;
    if (answer.Refusal !== null) {
      setRefusal(answer.Refusal);
      return;
    }
    props.onAdded(answer.InstanceId);
    setAdded(answer.InstanceId);
  };

  return (
    <Dialog keepsOnOutsidePress onClose={props.onClose}>
      <WizardPopup size="wide">
        <WizardHeader
          title={added() === null ? "Add ChatGPT account" : displayName()}
          description="Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page."
        />
        <WizardPanel>
          <Show
            when={added()}
            fallback={
              <form
                id={`${id}-form`}
                class="grid gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void add();
                }}
              >
                <div class="rounded-xl border border-border/60 bg-card/40">
                  <SettingsRowFrame
                    title={<label for={`${id}-name`}>Account name</label>}
                    description="Shown in the provider list and model picker."
                    control={
                      <Input
                        id={`${id}-name`}
                        size="sm"
                        class="w-full md:w-56"
                        placeholder="e.g. Personal or Work"
                        value={name()}
                        disabled={adding()}
                        onInput={(event) => setName(event.currentTarget.value)}
                      />
                    }
                  />
                </div>
                {props.note}
                <Show when={refusal()}>
                  {(reason) => (
                    <p role="alert" class="m-0 text-sm text-destructive wrap-anywhere">
                      Could not add ChatGPT account. {reason()}
                    </p>
                  )}
                </Show>
              </form>
            }
          >
            {(instanceId) => (
              <div class="rounded-xl border border-border/60 bg-card/40 [&>*+*]:border-t">
                <InstanceSetup
                  config={props.config}
                  instanceId={instanceId()}
                  connects
                  onEdit={edit}
                  onCancelled={props.onClose}
                />
              </div>
            )}
          </Show>
        </WizardPanel>
        <WizardFooter>
          <Show
            when={added() === null}
            fallback={
              <Button size="sm" variant="outline" onClick={() => props.onClose()}>
                Finish later
              </Button>
            }
          >
            <Button size="sm" variant="outline" disabled={adding()} onClick={() => props.onClose()}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form={`${id}-form`}
              disabled={adding() || name().trim() === ""}
            >
              {adding() ? "Adding account…" : "Continue"}
            </Button>
          </Show>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
