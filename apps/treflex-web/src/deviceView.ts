// Follows the flat and 3D choice in apps/web/src/components/device/DeviceStreamView.tsx.
import { resolveDeviceShape } from "@t3tools/client-runtime/device/shape-profile";
import { createMemo, createSignal } from "solid-js";

import { createAndroidFold } from "./deviceFold";
import { type IDeviceStream, type IStreamedDevice, keepsFrame, screenAspect } from "./deviceStream";
import { deviceKeyboard, deviceModel } from "./stockDevices";

/** Whether a device's screen is shown flat or in 3D, and what the 3D view can do. */
export function createDeviceView(
  device: IStreamedDevice & { Name: string },
  stream: IDeviceStream,
  axOverlay: () => boolean,
) {
  const { Platform: platform, Name: name } = device;
  const { remote, state } = stream;
  const model = deviceModel(platform, name);
  const keyboard = deviceKeyboard(platform, name);
  const duo = model?.id === "iphone-duo";
  // The Duo's fold and stand controls exist only in 3D, so it opens there.
  const [wantsPhone, setWantsPhone] = createSignal(duo);
  const [keyboardAttached, setKeyboardAttached] = createSignal(false);
  let cancelInput: (() => void) | null = null;
  let resetPose: (() => void) | null = null;
  const hinged = () => state().Screen?.supportsHingeAngle === true;
  const phoneBlocked = () => {
    if (duo && !hinged()) return "iPhone Duo 3D requires Device Hub 0.11.0 or newer";
    if (state().PhoneUnavailable) return "3D is unavailable on this browser";
    if (state().MjpegUrl !== null) return "3D requires the H.264 stream";
    return axOverlay() ? "Turn off accessibility frames to use 3D" : null;
  };
  const phone = createMemo(
    () =>
      wantsPhone() &&
      phoneBlocked() === null &&
      (state().Status === "streaming" || keepsFrame(state())),
  );
  return {
    model,
    keyboard,
    duo,
    fold: platform === "android" ? createAndroidFold(device, state) : null,
    phone,
    /** Why the 3D view can't be shown. */
    phoneBlocked,
    showPhone: () => setWantsPhone(true),
    showFlat: () => setWantsPhone(false),
    profile: createMemo(() => {
      const aspect = screenAspect(platform, state().Screen);
      return resolveDeviceShape({ platform, name, portraitAspect: Math.min(aspect, 1 / aspect) });
    }),
    keyboardAttached,
    toggleKeyboard: () => {
      const attach = !keyboardAttached();
      cancelInput?.();
      if (attach && state().Screen?.orientation !== "landscape_right") {
        remote.setOrientation("landscape_right");
      }
      setKeyboardAttached(attach);
    },
    resetView: () => {
      const orientation = keyboardAttached() ? "landscape_right" : "portrait";
      if (!duo && state().Screen?.orientation !== orientation) remote.setOrientation(orientation);
      resetPose?.();
    },
    /** Lets go of a touch on the 3D view, before a control moves the device under it. */
    cancelInput: () => cancelInput?.(),
    onInputCancel: (cancel: (() => void) | null) => {
      cancelInput = cancel;
    },
    onResetReady: (reset: (() => void) | null) => {
      resetPose = reset;
    },
  };
}

export type IDeviceView = ReturnType<typeof createDeviceView>;
