// Follows apps/web/src/components/device/DeviceSetup.tsx.
import {
  AuthSettingsWriteScope,
  type DeviceConfigureInput,
  type DevicePlatform,
  type DeviceServiceState,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { DeviceHostUpdates } from "./DeviceParts";
import { hostDiagnostics, hubReadiness, platformName, platformSetup } from "./deviceReadiness";
import { refreshDevices, setUpDevices } from "./Devices";
import Environment from "./Environment";
import { Check, CircleAlert } from "./icons";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Spinner } from "./ui/Spinner";
import { Switch } from "./ui/Switch";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "./ui/Wizard";

const STATUS = "flex items-center gap-2 text-xs text-muted-foreground";
const PLATFORMS: readonly DevicePlatform[] = ["ios", "android"];

type IPending = "hub" | "check" | "agent" | "complete";

export function DeviceSetup(props: { state: DeviceServiceState; onClose: () => void }) {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const devices = () => environmentState().Local.Devices.$Id;
  const canConfigure = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  const [pending, setPending] = createSignal<IPending | null>(null);
  const [step, setStep] = createSignal(0);
  const enabled = () => props.state.hostStatus !== "disabled";
  const readiness = () => hubReadiness(props.state);
  const locked = () => readiness().Busy || pending() !== null;
  const noLocalPlatform = () =>
    props.state.hosts.some(
      (host) => host.kind === "local" && !host.platforms.some((platform) => platform.available),
    );

  const update = (kind: IPending, input: DeviceConfigureInput) => {
    setPending(kind);
    void dispatch(setUpDevices, devices(), input).finally(() => setPending(null));
  };
  const check = () => {
    setPending("check");
    void dispatch(refreshDevices, devices()).finally(() => setPending(null));
  };

  return (
    <Dialog onClose={props.onClose}>
      <WizardPopup>
        <WizardHeader
          title="Set up devices"
          description="Review what runs on this environment before using simulators and emulators."
        >
          <WizardSteps
            steps={["Device hub", "Simulators", "Agent access"]}
            currentStep={step()}
            onStepChange={setStep}
            isStepDisabled={(requested) => locked() || requested > step()}
          />
        </WizardHeader>
        <WizardPanel>
          <DeviceHostUpdates state={props.state} />
          <Show when={step() === 0}>
            <section class="space-y-3 text-sm">
              <h3 class="font-medium">Enable the device hub</h3>
              <div class="flex items-start justify-between gap-4">
                <p class="text-muted-foreground">
                  Enable this environment to open simulators and emulators, whether they run here or
                  on a remote device host.
                </p>
                <Switch
                  checked={enabled()}
                  disabled={!canConfigure() || locked()}
                  aria-label="Enable device hub"
                  onCheckedChange={(checked) =>
                    update("hub", {
                      enabled: checked,
                      ...(checked ? {} : { agentAccessEnabled: false }),
                    })
                  }
                />
              </div>
              <HubStatus
                state={props.state}
                pending={pending() === "hub" || (readiness().Busy && pending() !== "agent")}
              />
            </section>
          </Show>
          <Show when={step() === 1 || (step() === 0 && enabled() && noLocalPlatform())}>
            <section class={`space-y-3 text-sm ${step() === 0 ? "mt-4" : ""}`}>
              <h3 class="font-medium">Check simulator support</h3>
              <PlatformChecks
                state={props.state}
                checking={pending() === "check"}
                disabled={!enabled() || locked()}
                onCheck={check}
              />
            </section>
          </Show>
          <Show when={step() === 2}>
            <section class="space-y-3 text-sm">
              <h3 class="font-medium">Allow agent control</h3>
              <div class="flex items-start justify-between gap-4">
                <p class="text-muted-foreground">
                  Allow new agent sessions in this environment to start and control local and remote
                  devices, with required tools set up automatically.
                </p>
                <Switch
                  checked={props.state.agentAccessEnabled}
                  disabled={!canConfigure() || !enabled() || locked()}
                  aria-label="Allow agents to control devices"
                  onCheckedChange={(checked) => update("agent", { agentAccessEnabled: checked })}
                />
              </div>
              <AgentStatus state={props.state} pending={pending() === "agent"} />
              <p class="text-xs text-muted-foreground">
                Leave this off to keep manual device controls without giving agents access.
              </p>
            </section>
          </Show>
          <Show when={props.state.hostStatus === "failed" && props.state.hostStatusDetail}>
            {(detail) => (
              <p role="alert" class="mt-3 text-xs text-destructive">
                {detail()}
              </p>
            )}
          </Show>
        </WizardPanel>
        <WizardFooter>
          <Show
            when={step() > 0}
            fallback={
              <Button variant="outline" onClick={() => props.onClose()}>
                Cancel
              </Button>
            }
          >
            <Button variant="outline" disabled={locked()} onClick={() => setStep(step() - 1)}>
              Back
            </Button>
          </Show>
          <Show
            when={step() < 2}
            fallback={
              <Button
                disabled={!canConfigure() || !readiness().Ready || pending() !== null}
                onClick={() => update("complete", { onboardingCompleted: true })}
              >
                {pending() === "complete" ? "Saving…" : "Done"}
              </Button>
            }
          >
            <Button
              disabled={!readiness().Ready || pending() !== null}
              onClick={() => setStep(step() + 1)}
            >
              Continue
            </Button>
          </Show>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}

function HubStatus(props: { state: DeviceServiceState; pending: boolean }) {
  return (
    <SolidSwitch>
      <Match when={props.pending}>
        <p role="status" class={STATUS}>
          <Spinner size="xs" />
          {props.state.hostStatus === "installing"
            ? "Installing device hub…"
            : props.state.hostStatus === "starting"
              ? "Starting device hub…"
              : "Updating device hub…"}
        </p>
      </Match>
      <Match when={hubReadiness(props.state).Ready}>
        <p role="status" class={STATUS}>
          <Check class="size-3 text-success" />
          Device hub is ready.
        </p>
      </Match>
    </SolidSwitch>
  );
}

function AgentStatus(props: { state: DeviceServiceState; pending: boolean }) {
  return (
    <SolidSwitch>
      <Match when={props.pending}>
        <p role="status" class={STATUS}>
          <Spinner size="xs" />
          {props.state.hostStatus === "installing"
            ? "Installing agent tools…"
            : props.state.hostStatus === "starting"
              ? "Starting agent tools…"
              : "Updating agent access…"}
        </p>
      </Match>
      <Match
        when={
          props.state.agentAccessEnabled &&
          hubReadiness(props.state).Ready &&
          props.state.hosts.some((host) => host.agentDeviceInstalled)
        }
      >
        <p role="status" class={STATUS}>
          <Check class="size-3 text-success" />
          Agent tools are ready.
        </p>
      </Match>
    </SolidSwitch>
  );
}

function PlatformChecks(props: {
  state: DeviceServiceState;
  checking: boolean;
  disabled: boolean;
  onCheck: () => void;
}) {
  const diagnostics = () => hostDiagnostics(props.state);
  return (
    <div class="space-y-3">
      <For each={PLATFORMS}>
        {(platform) => {
          const setup = () => platformSetup(props.state, platform);
          return (
            <div class="flex gap-2 rounded-md border border-border/60 px-3 py-2">
              <Show
                when={setup().Ready}
                fallback={<CircleAlert class="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
              >
                <Check class="mt-0.5 size-4 shrink-0 text-success" />
              </Show>
              <div>
                <p class="font-medium">{platformName(platform)}</p>
                <p class="text-xs text-muted-foreground">{setup().Message}</p>
              </div>
            </div>
          );
        }}
      </For>
      <Show when={diagnostics().length > 0}>
        <div role="status" class="space-y-1 text-xs text-muted-foreground">
          <For each={diagnostics()}>
            {(diagnostic) => (
              <p class="whitespace-pre-line break-words">
                {diagnostic.Label}: {diagnostic.Detail}
              </p>
            )}
          </For>
        </div>
      </Show>
      <p class="text-xs text-muted-foreground">
        You can use either platform. Fixing a missing platform does not block the other one.
      </p>
      <Button size="compact" variant="outline" disabled={props.disabled} onClick={props.onCheck}>
        <Show when={props.checking}>
          <Spinner size="xs" />
        </Show>
        {props.checking ? "Checking…" : "Check again"}
      </Button>
    </div>
  );
}
