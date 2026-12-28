// Follows apps/web/src/components/device/DevicePanel.tsx.
import type { JSX } from "@solidjs/web";
import type { DeviceServiceState, DeviceSummary } from "@t3tools/contracts";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { DeviceHostUpdates, DeviceLoadingView } from "./DeviceParts";
import {
  androidListUncertain,
  groupDevices,
  groupTitle,
  hostDiagnostics,
  hubReadiness,
  type IHostDiagnostic,
  platformName,
} from "./deviceReadiness";
import { deviceKey, dismissStopError, refreshDevices, reloadDevices, stopDevices } from "./Devices";
import { DeviceSetup } from "./DeviceSetup";
import { dismissDeviceError, leaveDeviceSetup, openDevice, powerOffDevice } from "./DeviceTabs";
import { DeviceWorkspace } from "./DeviceWorkspace";
import Environment from "./Environment";
import { ArrowUpRight, CircleAlert, Play, Smartphone, Square, X } from "./icons";
import { type ISurface, surfaceId } from "./RightPanel";
import ThreadSession, { closeSurfaces, floatDeviceTab } from "./ThreadSession";
import { Button } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";

/** A device tab: the device on screen, or the ones to pick from. */
export default function DevicePanel(props: { surface: Extract<ISurface, { Kind: "device" }> }) {
  const environmentState = useEntity(useProvider(Environment));
  const devices = () => environmentState().Local.Devices;
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const state = () => devices().State;
  const id = () => surfaceId(props.surface);
  const work = () => sessionState().Device;
  const pending = () => work()?.Pending ?? null;
  const needsSetup = () => {
    const held = state();
    return held !== null && (!held.onboardingCompleted || held.hostStatus === "disabled");
  };
  /** The tab's device, while this thread has it. */
  const active = () => {
    const held = state();
    const { Target: target } = props.surface;
    if (held === null || target === null || needsSetup()) return null;
    const mine = held.sessions.some(
      (one) =>
        one.threadId === sessionState().ThreadId &&
        one.hostId === target.HostId &&
        one.deviceId === target.DeviceId,
    );
    const device = held.devices.find(
      (one) => one.hostId === target.HostId && one.id === target.DeviceId,
    );
    return mine && device !== undefined ? device : null;
  };
  const activeKey = () => {
    const device = active();
    return device === null ? null : deviceKey(device);
  };
  const hostOf = (hostId: string) => state()?.hosts.find((host) => host.id === hostId);
  const diagnosticsOf = (hostId: string) => {
    const held = state();
    if (held === null) return undefined;
    return hostDiagnostics(held).find((one) => one.HostId === hostId)?.Detail;
  };
  const starting = () =>
    (state()?.bootingDevices ?? []).filter((one) => one.threadId === sessionState().ThreadId);
  const loading = () => {
    const held = state();
    return active() === null && (held === null || pending() !== null || hubReadiness(held).Busy);
  };
  const loadError = () => (state() === null ? devices().Error : null);
  const loadingMessage = () => {
    const error = loadError();
    if (error !== null) return error;
    const device = pending();
    if (device !== null) return device.booted ? "Opening device…" : "Starting device…";
    return state()?.hostStatus === "installing"
      ? (state()?.hostStatusDetail ?? "Installing device support…")
      : "Finding devices…";
  };

  return (
    <div class="flex min-h-0 flex-1 flex-col bg-background">
      <Presence when={needsSetup() && state()}>
        {(held) => (
          <DeviceSetup
            state={held()}
            onClose={() => void dispatch(leaveDeviceSetup, session, id())}
          />
        )}
      </Presence>
      <Show when={!needsSetup()}>
        <div class="relative flex min-h-0 flex-1 flex-col">
          <div
            class={`shrink-0 bg-background ${loading() ? "absolute inset-x-0 top-0 z-10 max-h-[40%] overflow-y-auto" : ""}`}
          >
            <Show when={state()}>
              {(held) => (
                <>
                  <div hidden={active() !== null}>
                    <For each={hostDiagnostics(held())} keyed={(one) => one.HostId}>
                      {(diagnostic) => (
                        <DiscoveryWarning
                          diagnostic={diagnostic()}
                          onRetry={() => dispatch(refreshDevices, devices().$Id)}
                        />
                      )}
                    </For>
                  </div>
                  <DeviceHostUpdates state={held()} />
                </>
              )}
            </Show>
            <Show when={starting().length > 0}>
              <div role="status" class="border-b px-3 py-2 text-xs text-muted-foreground">
                Starting{" "}
                {starting()
                  .map((device) => device.name)
                  .join(", ")}
                … This can take a minute.
              </div>
            </Show>
            <Show when={work()?.Error}>
              {(error) => (
                <Notice onDismiss={() => void dispatch(dismissDeviceError, session)}>
                  {error()}
                </Notice>
              )}
            </Show>
            <Show when={devices().StopError}>
              {(error) => (
                <Notice onDismiss={() => void dispatch(dismissStopError, devices().$Id)}>
                  {error()}
                </Notice>
              )}
            </Show>
          </div>
          <div class="@container relative flex min-h-0 flex-1">
            <Switch>
              <Match when={activeKey()} keyed>
                {(_key) => (
                  <Show when={active()}>
                    {(device) => (
                      <DeviceWorkspace
                        device={device()}
                        host={hostOf(device().hostId)}
                        hostDiagnostics={diagnosticsOf(device().hostId)}
                        onFloat={() => {
                          const { Target: target } = props.surface;
                          if (target !== null)
                            void dispatch(floatDeviceTab, session, { ...target });
                        }}
                        onClose={() => void dispatch(closeSurfaces, session, [id()])}
                        onPowerOff={() =>
                          void dispatch(powerOffDevice, session, {
                            HostId: device().hostId,
                            DeviceId: device().id,
                          })
                        }
                      />
                    )}
                  </Show>
                )}
              </Match>
              <Match when={loading()}>
                <DeviceLoadingView
                  name={pending()?.name ?? "Devices"}
                  description={
                    pending() === null
                      ? ""
                      : `${hostOf(pending()?.hostId ?? "")?.label ?? "Device host"} · ${pending()?.version}`
                  }
                  stage="opening"
                  message={loadingMessage()}
                  error={loadError() !== null}
                >
                  <Show when={loadError() !== null}>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void dispatch(reloadDevices, devices().$Id)}
                    >
                      Retry
                    </Button>
                  </Show>
                </DeviceLoadingView>
              </Match>
              <Match when={state()}>
                {(held) => (
                  <DeviceList
                    state={held()}
                    stopping={devices().Stopping}
                    onOpen={(device) => void dispatch(openDevice, session, id(), { ...device })}
                    onStop={(stopped) =>
                      void dispatch(
                        stopDevices,
                        devices().$Id,
                        stopped.map((device) => ({
                          hostId: device.hostId,
                          id: device.id,
                          platform: device.platform,
                        })),
                      )
                    }
                    onRefresh={() => void dispatch(refreshDevices, devices().$Id)}
                  />
                )}
              </Match>
            </Switch>
          </div>
        </div>
      </Show>
    </div>
  );
}

function DeviceList(props: {
  state: DeviceServiceState;
  /** The devices being turned off, by `deviceKey`. */
  stopping: readonly string[];
  onOpen: (device: DeviceSummary) => void;
  onStop: (devices: readonly DeviceSummary[]) => void;
  onRefresh: () => void;
}) {
  const groups = () => groupDevices(props.state.devices);
  const readiness = () => hubReadiness(props.state);
  const failed = () => props.state.hostStatus === "failed";
  const isStopping = (device: DeviceSummary) => props.stopping.includes(deviceKey(device));
  const stoppable = () => props.state.devices.filter((device) => device.booted && !device.physical);
  const wantsAndroid = () =>
    readiness().Ready &&
    !androidListUncertain(props.state) &&
    !props.state.devices.some((device) => device.platform === "android") &&
    !props.state.hosts.some((host) =>
      host.platforms.some((one) => one.platform === "android" && !one.available),
    );
  return (
    <div class="scrollbar-gutter-both flex size-full flex-col overflow-y-auto px-5 py-8 text-sm text-muted-foreground">
      <div
        class={`mx-auto flex w-full max-w-xl flex-col gap-6 ${groups().length === 0 ? "my-auto items-center text-center" : ""}`}
      >
        <Show when={groups().length === 0}>
          <Smartphone class="size-6 opacity-60" />
          <p
            class="max-h-32 w-full max-w-sm overflow-y-auto whitespace-pre-line break-words"
            tabindex={failed() ? 0 : undefined}
          >
            {failed()
              ? (props.state.hostStatusDetail ?? "The device hub failed to start.")
              : "No simulators or emulators were found on this environment."}
          </p>
        </Show>
        <Show when={readiness().Ready && groups().length > 0}>
          <div class="w-full space-y-6 text-left">
            <For each={groups()} keyed={(group) => group.Platform}>
              {(group) => (
                <section class="space-y-3">
                  <div class="flex items-center gap-2 text-sm text-muted-foreground">
                    <Smartphone class="size-4 shrink-0" />
                    <h3 class="font-medium">{groupTitle(group())}</h3>
                  </div>
                  <div class="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-background">
                    <For each={group().Devices} keyed={deviceKey}>
                      {(device) => (
                        <DeviceRow
                          device={device()}
                          hostLabel={
                            props.state.hosts.find((host) => host.id === device().hostId)?.label ??
                            ""
                          }
                          stopping={isStopping(device())}
                          onOpen={() => props.onOpen(device())}
                          onStop={() => props.onStop([device()])}
                        />
                      )}
                    </For>
                  </div>
                </section>
              )}
            </For>
          </div>
        </Show>
        <Show when={wantsAndroid()}>
          <p class="max-w-sm text-xs">
            No Android virtual devices found. Create one in Android Studio's Device Manager, then
            refresh.
          </p>
        </Show>
        <div class={`flex flex-wrap gap-2 ${groups().length > 0 ? "self-start" : "self-center"}`}>
          <Button variant="outline" size="sm" onClick={() => props.onRefresh()}>
            Refresh devices
          </Button>
          <Show when={stoppable().length > 0}>
            <Button
              variant="outline"
              size="sm"
              disabled={stoppable().every(isStopping)}
              onClick={() => props.onStop(stoppable())}
            >
              Stop all devices
            </Button>
          </Show>
        </div>
      </div>
    </div>
  );
}

function DeviceRow(props: {
  device: DeviceSummary;
  hostLabel: string;
  stopping: boolean;
  onOpen: () => void;
  onStop: () => void;
}) {
  const details = () =>
    [
      "",
      props.device.version,
      ...(props.device.physical ? ["Physical"] : []),
      props.device.booted ? "Running" : "Stopped",
    ]
      .join(" · ")
      .trim();
  return (
    <div class="flex items-center gap-3 px-3 py-3">
      <span class="grid size-8 shrink-0 place-items-center rounded-md border border-border/60">
        <Smartphone class="size-4" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col">
        <span dir="auto" class="truncate text-sm font-medium text-foreground">
          {props.device.name}
        </span>
        <span class="flex min-w-0 gap-1 text-xs text-muted-foreground">
          <span dir="auto" class="shrink-[99999] truncate">
            {props.hostLabel}
          </span>
          <span class="truncate">{details()}</span>
        </span>
      </div>
      <Show when={props.device.booted && !props.device.physical}>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={props.stopping}
          aria-label={`Stop ${props.device.name}`}
          data-tip="Stop"
          onClick={() => props.onStop()}
        >
          <Show when={props.stopping} fallback={<Square />}>
            <Spinner size="xs" />
          </Show>
        </Button>
      </Show>
      <Button
        variant="outline"
        size="sm"
        disabled={props.stopping}
        aria-label={`${props.device.booted ? "Open" : "Start"} ${props.device.name}`}
        onClick={() => props.onOpen()}
      >
        <Show when={props.device.booted} fallback={<Play />}>
          <ArrowUpRight />
        </Show>
        {props.device.booted ? "Open" : "Start"}
      </Button>
    </div>
  );
}

function Notice(props: { onDismiss: () => void; children: JSX.Element }) {
  return (
    <div
      role="alert"
      class="flex items-start gap-2 border-b bg-destructive/5 px-3 py-2 text-xs text-destructive"
    >
      <CircleAlert class="mt-1 size-3.5 shrink-0" />
      <div
        class="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words"
        tabindex={0}
      >
        {props.children}
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Dismiss device error"
        onClick={() => props.onDismiss()}
      >
        <X />
      </Button>
    </div>
  );
}

/** What a working host warns about, until it's dismissed or the warning changes. */
function DiscoveryWarning(props: { diagnostic: IHostDiagnostic; onRetry: () => Promise<unknown> }) {
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const cause = () => `${props.diagnostic.Incomplete.join()}\u0000${props.diagnostic.Detail}`;
  // Forgotten once the cause changes, so one that comes back later shows again.
  const [dismissed, setDismissed] = createSignal<string | null>((held?: string | null) =>
    held === cause() ? held : null,
  );
  const platforms = () => props.diagnostic.Incomplete.map(platformName);
  const text = () => {
    const { Label: host } = props.diagnostic;
    const names = platforms();
    if (names.length > 1) return `${names.join(" and ")} lists on ${host} may be incomplete.`;
    if (names.length === 1) return `${names[0]} list on ${host} may be incomplete.`;
    return `Device discovery on ${host} reported a warning.`;
  };
  const retry = () => {
    setRetrying(true);
    void props.onRetry().finally(() => setRetrying(false));
  };
  return (
    <Show when={dismissed() === null}>
      <div
        role="status"
        class="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b px-3 py-1 text-xs text-muted-foreground"
      >
        <span class="flex min-w-0 flex-1 basis-56 items-start gap-2">
          <CircleAlert class="mt-px size-3.5 shrink-0 text-warning-foreground" />
          <span class="min-w-0">{text()}</span>
        </span>
        <span class="ml-auto flex shrink-0 items-center gap-0.5">
          <Show when={platforms().length > 0}>
            <Button
              size="micro"
              variant="ghost"
              disabled={retrying()}
              aria-label={`Retry device discovery on ${props.diagnostic.Label}`}
              onClick={retry}
            >
              {retrying() ? "Retrying…" : "Retry"}
            </Button>
          </Show>
          <Button
            ref={setButton}
            size="micro"
            variant="ghost"
            aria-label={`Details for ${props.diagnostic.Label}`}
            aria-haspopup="dialog"
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen((held) => !held)}
          >
            Details
          </Button>
          <Presence when={open() && button()}>
            {(anchor) => (
              <PopoverPopup
                anchor={anchor()}
                align="end"
                width="lg"
                padding="compact"
                label={`Details for ${props.diagnostic.Label}`}
                onClose={() => setOpen(false)}
              >
                <p class="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                  {props.diagnostic.Detail}
                </p>
              </PopoverPopup>
            )}
          </Presence>
          <Button
            size="icon-micro"
            variant="ghost"
            aria-label={`Dismiss device warning for ${props.diagnostic.Label}`}
            onClick={() => {
              setOpen(false);
              setDismissed(cause());
            }}
          >
            <X />
          </Button>
        </span>
      </div>
    </Show>
  );
}
