// Follows apps/web/src/components/device/deviceStreamSession.ts, and the layout functions at the top
// of DeviceStreamView.tsx beside it.
import type { DuoCommand } from "@t3tools/client-runtime/device/duo-control";
import { createCanvasFrameSink } from "@t3tools/client-runtime/device/frame";
import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import {
  createDeviceStreamClient,
  type DeviceScreenSize,
  type DeviceStreamStatus,
} from "@t3tools/client-runtime/device/stream";
import type { DevicePlatform } from "@t3tools/contracts";
import { createSignal, onCleanup, onSettled } from "solid-js";

const DEVICE_HUB_PATH = "/api/device-hub";
const MAX_REFUSALS = 3;

export const hubAccess = (hostId: string): DeviceHubAccess => ({
  httpBase: location.origin + DEVICE_HUB_PATH,
  wsBase: location.origin.replace(/^http/, "ws") + DEVICE_HUB_PATH,
  query: { hostId },
  credentials: true,
});

export interface IStreamedDevice {
  HostId: string;
  DeviceId: string;
  Platform: DevicePlatform;
  /** The host has only serve-sim's stream and input socket, as Simlock's do. */
  ServeSimOnly: boolean;
}

export interface IDeviceStreamState {
  Status: DeviceStreamStatus;
  Detail: string | null;
  /** A frame has been drawn, so a reconnect can go on showing it. */
  HasFrame: boolean;
  Screen: DeviceScreenSize | null;
  /** What an `<img>` shows in place of the canvas, for a browser that can't decode the video. */
  MjpegUrl: string | null;
  /** Changes when the image has to be fetched afresh. */
  MjpegGeneration: number;
  InputConnected: boolean;
  InputDetail: string | null;
  /** The iPhone Duo's hinge and stands, which take one command at a time. */
  DuoControl: { Pending: boolean; Requested: DuoCommand | null; Error: string | null };
  /** The browser couldn't show the device in 3D. */
  PhoneUnavailable: boolean;
}

/** A device's picture and input, from the call until the component that made it goes. */
export function createDeviceStream(device: IStreamedDevice) {
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  // The state as last told, which a signal read before the next flush would miss.
  let held: IDeviceStreamState = {
    Status: "connecting",
    Detail: null,
    HasFrame: false,
    Screen: null,
    MjpegUrl: null,
    MjpegGeneration: 0,
    InputConnected: false,
    InputDetail: null,
    DuoControl: { Pending: false, Requested: null, Error: null },
    PhoneUnavailable: false,
  };
  // Written during teardown too: letting go of the Duo's panels restarts the flat video.
  const [state, setState] = createSignal(held, { ownedWrite: true });
  let frameListener: (() => void) | null = null;
  let controlRejectedListener: (() => void) | null = null;
  let stopped = false;
  let refusals = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const update = (patch: Partial<IDeviceStreamState>) => {
    if (stopped) return;
    held = { ...held, ...patch };
    setState(held);
  };
  const client = createDeviceStreamClient(
    {
      platform: device.Platform,
      deviceId: device.DeviceId,
      access: hubAccess(device.HostId),
      serveSimOnly: device.ServeSimOnly,
    },
    createCanvasFrameSink(canvas, () => frameListener?.()),
    {
      onDuoControl: ({ pending, requested, error }) => {
        if (error !== null && error !== held.DuoControl.Error) controlRejectedListener?.();
        update({ DuoControl: { Pending: pending, Requested: requested, Error: error } });
      },
      onDuoUnavailable: () => update({ PhoneUnavailable: true }),
      onStatus: (status, detail) => {
        if (status === "streaming") refusals = 0;
        update({
          Status: status,
          Detail: detail ?? null,
          HasFrame: held.HasFrame || status === "streaming",
        });
      },
      onScreen: (screen) => update({ Screen: screen }),
      // The client stops itself before it says this, and says nothing more.
      onUnauthorized: () => {
        refusals += 1;
        if (refusals >= MAX_REFUSALS) {
          update({ Status: "error", Detail: "Device connection was refused." });
          return;
        }
        update({ Status: "connecting", Detail: null });
        retryTimer = setTimeout(() => client.start(), 1_000 * refusals);
      },
      onMjpegFallback: (url) =>
        update({ MjpegUrl: url, MjpegGeneration: held.MjpegGeneration + 1 }),
      onCanvasVideo: () => update({ MjpegUrl: null }),
      onInputConnected: (connected, detail) =>
        update({ InputConnected: connected, InputDetail: detail ?? null }),
    },
  );
  onCleanup(() => {
    stopped = true;
    clearTimeout(retryTimer);
    client.stop();
  });
  onSettled(() => client.start());
  return {
    state,
    /** Takes touches, keys and button presses. */
    remote: client,
    canvas,
    /** Told of each frame drawn on the canvas, which the 3D views copy. */
    setFrameListener: (listener: (() => void) | null) => {
      frameListener = listener;
    },
    /** Told when the device refuses a Duo command, so the 3D view drops the pose it was showing. */
    setControlRejectedListener: (listener: (() => void) | null) => {
      controlRejectedListener = listener;
    },
    markPhoneUnavailable: () => update({ PhoneUnavailable: true }),
    reconnect: () => {
      clearTimeout(retryTimer);
      refusals = 0;
      client.stop();
      update({ PhoneUnavailable: false });
      client.start();
    },
  };
}

export type IDeviceStream = ReturnType<typeof createDeviceStream>;

/**
 * Whether a reconnect can go on showing the last frame. Only the canvas keeps one: the image that
 * stands in for it goes blank.
 */
export const keepsFrame = (state: IDeviceStreamState): boolean =>
  state.Status === "connecting" &&
  state.HasFrame &&
  state.InputConnected &&
  state.Screen !== null &&
  state.MjpegUrl === null;

const isLandscape = (screen: DeviceScreenSize): boolean =>
  screen.orientation === "landscape_left" || screen.orientation === "landscape_right";

/** Width over height as the person should see it. */
export function screenAspect(platform: DevicePlatform, screen: DeviceScreenSize | null): number {
  if (screen === null) return platform === "ios" ? 9 / 19.5 : 9 / 20;
  const long = Math.max(screen.width, screen.height);
  const short = Math.min(screen.width, screen.height);
  return isLandscape(screen) ? long / short : short / long;
}

/** How far to turn the picture: iOS sends an upright one however the device is held. */
export function screenRotation(platform: DevicePlatform, screen: DeviceScreenSize | null): number {
  if (platform !== "ios" || screen === null || screen.width > screen.height) return 0;
  switch (screen.orientation) {
    case "landscape_left":
      return 90;
    case "landscape_right":
      return -90;
    case "portrait_upside_down":
      return 180;
    default:
      return 0;
  }
}
