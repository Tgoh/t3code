// Follows DeviceHostUpdates.tsx and DeviceLoadingView.tsx in apps/web/src/components/device.
import type { JSX } from "@solidjs/web";
import type { DeviceServiceState } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { retryDeviceHost } from "./Devices";
import Environment from "./Environment";
import { Smartphone } from "./icons";
import { Button } from "./ui/Button";
import { Spinner } from "./ui/Spinner";

const UPDATING = ["installing", "starting", "failed"];

/** The hosts that are starting, or couldn't. */
export function DeviceHostUpdates(props: { state: DeviceServiceState }) {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const [retrying, setRetrying] = createSignal<string | null>(null);
  const hosts = () =>
    props.state.hostStatus === "disabled"
      ? []
      : props.state.hosts.filter((host) =>
          UPDATING.includes(props.state.hostStatuses[host.id]?.status ?? ""),
        );
  const retry = (hostId: string) => {
    setRetrying(hostId);
    void dispatch(retryDeviceHost, environmentState().Local.Devices.$Id, hostId).finally(() =>
      setRetrying(null),
    );
  };
  return (
    <div class="space-y-2">
      <For each={hosts()} keyed={(host) => host.id}>
        {(host) => {
          const status = () => props.state.hostStatuses[host().id];
          const failed = () => status()?.status === "failed";
          return (
            <div
              role={failed() ? "alert" : "status"}
              class="flex items-start gap-3 rounded-md border border-border/60 px-3 py-2 text-xs"
            >
              <div class="min-w-0 flex-1">
                <p class="font-medium">{host().label}</p>
                <p class="whitespace-pre-wrap break-words text-muted-foreground">
                  {status()?.detail ??
                    (failed()
                      ? "Device support could not start."
                      : status()?.status === "installing"
                        ? "Installing device tools…"
                        : "Starting device tools…")}
                </p>
                <Show when={failed()}>
                  <p class="mt-1 text-muted-foreground">
                    Check the host connection and network access, then retry. Your device settings
                    are saved.
                  </p>
                </Show>
              </div>
              <Show when={failed() && props.state.supportsHostRetry}>
                <Button
                  size="compact"
                  variant="outline"
                  disabled={retrying() !== null}
                  onClick={() => retry(host().id)}
                >
                  {retrying() === host().id ? "Retrying…" : "Retry"}
                </Button>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}

export function DeviceLoadingView(props: {
  name: string;
  description: string;
  stage: "opening" | "stream";
  message: string;
  error: boolean;
  children?: JSX.Element;
}) {
  return (
    <div
      role={props.error ? "alert" : "status"}
      class="flex size-full items-center justify-center bg-background px-6 py-10"
    >
      <div class="flex max-w-sm flex-col items-center gap-3 text-center">
        <div class="grid size-12 place-items-center rounded-xl border bg-muted/30">
          <Smartphone class="size-6 text-muted-foreground" />
        </div>
        <div class="space-y-1">
          <p class="text-sm font-medium">{props.name}</p>
          <Show when={props.description}>
            <p class="text-xs text-muted-foreground">{props.description}</p>
          </Show>
        </div>
        <div class="flex items-center gap-2 text-xs text-muted-foreground">
          <Show when={!props.error}>
            <Spinner size="xs" />
          </Show>
          <span>{props.message}</span>
        </div>
        {props.children}
        <Show when={!props.error}>
          <div
            class="flex w-24 gap-1"
            role="img"
            aria-label={
              props.stage === "opening" ? "Step 1 of 2: open device" : "Step 2 of 2: connect video"
            }
          >
            <span class="h-1 flex-1 rounded-full bg-foreground/60" />
            <span
              class={`h-1 flex-1 rounded-full ${props.stage === "stream" ? "bg-foreground/60" : "bg-muted"}`}
            />
          </div>
        </Show>
      </div>
    </div>
  );
}
