// Follows apps/web/src/components/device/DeviceWorkspace.tsx.
import { captureDeviceScreenshot } from "@t3tools/client-runtime/device/screenshot";
import type { DeviceHostSummary, DeviceSummary } from "@t3tools/contracts";
import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import DeviceControls, { getDefaultDeviceControls, readDeviceDetail } from "./DeviceControls";
import { DeviceRail } from "./DeviceRail";
import { createDeviceStream, hubAccess } from "./deviceStream";
import { DeviceStreamView } from "./DeviceStreamView";
import { DeviceToolsPanel } from "./DeviceToolsPanel";
import { createDeviceView } from "./deviceView";
import Environment from "./Environment";
import { errorText } from "./errorText";
import {
  type DeviceForegroundInfo,
  type DeviceHubTarget,
  subscribeDeviceForeground,
} from "./stockDevices";

const DOWNLOAD_URL_LIFETIME_MS = 60_000;

function download(image: Blob, deviceName: string): void {
  const url = URL.createObjectURL(image);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${deviceName.replace(/[^a-z0-9-]/gi, "-")}-${Date.now()}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

interface IWorkspaceProps {
  device: DeviceSummary;
  host: DeviceHostSummary | undefined;
  /** What the host warns about while it works. */
  hostDiagnostics: string | undefined;
  onFloat: () => void;
  onClose: () => void;
  onPowerOff: () => void;
}

/** One device's live screen and its controls. Mount it afresh for each device. */
export function DeviceWorkspace(props: IWorkspaceProps) {
  const environmentState = useEntity(useProvider(Environment));
  const controls = useProvider(DeviceControls, () =>
    getDefaultDeviceControls(
      environmentState().EnvironmentId,
      props.device.hostId,
      props.device.id,
    ),
  );
  return (
    <DeviceControls value={controls}>
      <Workspace {...props} />
    </DeviceControls>
  );
}

function Workspace(props: IWorkspaceProps) {
  const controls = useProvider(DeviceControls);
  const controlsState = useEntity(controls);
  const dispatch = useDispatch();
  const target = untrack(() => ({
    HostId: props.device.hostId,
    DeviceId: props.device.id,
    Platform: props.device.platform,
    ServeSimOnly: props.host?.kind === "simlock",
    Name: props.device.name,
  }));
  const hub: DeviceHubTarget = {
    access: hubAccess(target.HostId),
    platform: target.Platform,
    deviceId: target.DeviceId,
  };
  const [toolsOpen, setToolsOpen] = createSignal(false);
  const [axOverlay, setAxOverlay] = createSignal(false);
  const stream = createDeviceStream(target);
  const view = createDeviceView(target, stream, axOverlay);
  // Settings run commands on the device's own machine, which Expo and Simlock don't allow.
  const commands = () => props.host?.kind === "local" || props.host?.kind === "ssh";
  onSettled(() => {
    // eslint-disable-next-line treflex/no-action-in-lifecycle -- the settings are this view's own state, seeded by DeviceWorkspace
    if (commands()) void dispatch(readDeviceDetail, controls);
  });
  // Undefined until the device says, when the app its settings came with stands in.
  const [reported, setReported] = createSignal<DeviceForegroundInfo | null | undefined>(undefined);
  createEffect(commands, (runs) =>
    runs ? subscribeDeviceForeground(hub, (app) => setReported(app)) : undefined,
  );
  const foreground = () => {
    const app = reported();
    return app === undefined ? (controlsState().Detail?.foregroundApp ?? null) : app;
  };
  const [capturing, setCapturing] = createSignal(false);
  const [captureError, setCaptureError] = createSignal<string | null>(null);
  const saveScreenshot = async () => {
    const { name } = props.device;
    setCapturing(true);
    setCaptureError(null);
    try {
      const image = await captureDeviceScreenshot(
        hub,
        // Closing the panel doesn't cancel it: the person asked for the file.
        new AbortController().signal,
      );
      download(image, name);
    } catch (error) {
      setCaptureError(errorText(error));
    } finally {
      setCapturing(false);
    }
  };
  return (
    <>
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <Show when={captureError() ?? (toolsOpen() ? null : controlsState().Error)}>
          {(message) => (
            <p role="alert" class="px-3 py-2 text-xs text-destructive">
              {message()}
            </p>
          )}
        </Show>
        <div class="min-h-0 flex-1">
          <DeviceStreamView
            stream={stream}
            view={view}
            platform={target.Platform}
            name={props.device.name}
            description={`${props.host?.label ?? "Device host"} · ${props.device.version}`}
            axTarget={axOverlay() ? hub : null}
          >
            <DeviceRail
              platform={target.Platform}
              hostKind={props.host?.kind}
              commands={commands()}
              stream={stream}
              view={view}
              toolsOpen={toolsOpen()}
              onTools={() => setToolsOpen((open) => !open)}
              capturing={capturing()}
              onScreenshot={() => void saveScreenshot()}
              onFloat={props.onFloat}
              onClose={props.onClose}
              onPowerOff={props.onPowerOff}
            />
          </DeviceStreamView>
        </div>
      </div>
      <Show when={toolsOpen()}>
        <DeviceToolsPanel
          target={hub}
          hostDiagnostics={props.hostDiagnostics}
          foreground={foreground()}
          axOverlay={axOverlay()}
          onAxOverlay={setAxOverlay}
          onClose={() => setToolsOpen(false)}
        />
      </Show>
    </>
  );
}
