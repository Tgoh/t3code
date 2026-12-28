// Follows apps/web/src/components/device/mountDeviceViewer.ts.
import { createPhoneInteraction } from "@t3tools/client-runtime/device/phone-interaction";

import { phoneTrackpad } from "./stockDevices";

export type IPhoneInteraction = ReturnType<typeof createPhoneInteraction>;
type ITrackpad = ReturnType<typeof phoneTrackpad>;
type ITrackpadPinch = NonNullable<Parameters<typeof phoneTrackpad>[2]>;

interface IMountableViewer {
  readonly resize: (width: number, height: number, pixelRatio: number) => void;
  readonly screenPoint: (
    x: number,
    y: number,
    captured?: boolean,
  ) => { x: number; y: number } | null;
  readonly orbit: (deltaX: number, deltaY: number) => void;
  readonly setInteractionActive: (active: boolean, mode: "touch" | "orbit") => void;
  readonly resetPose: () => void;
  readonly dispose: () => void;
}

export interface IViewerReady {
  /** Draws the newest frame. */
  frame: () => void;
  pinch?: ITrackpadPinch;
  dispose?: () => void;
}

export interface IViewerHooks {
  onInputCancel: (cancel: (() => void) | null) => void;
  onResetReady: (reset: (() => void) | null) => void;
  onFrameListener: (listener: (() => void) | null) => void;
  onUnavailable: () => void;
}

/** What a canvas holds once its 3D viewer has loaded. */
export interface IViewerSlot<V> {
  viewer: V | null;
  interaction: IPhoneInteraction | null;
}

/** Loads a 3D viewer onto a canvas, and returns what takes it down. */
export function mountDeviceViewer<V extends IMountableViewer>(
  canvas: HTMLCanvasElement,
  host: HTMLElement,
  slot: IViewerSlot<V>,
  options: IViewerHooks & {
    /** Answers with the constructor, so a canvas gone before it loads never builds a viewer. */
    load: () => Promise<() => V>;
    touch: (phase: "begin" | "move" | "end", point: { x: number; y: number }) => void;
    cancelInput?: (viewer: V) => void;
    ready: (viewer: V, cancelTrackpad: () => void) => IViewerReady;
  },
): () => void {
  let disposed = false;
  let trackpad: ITrackpad | null = null;
  let mounted: IViewerReady | null = null;
  const resize = () => {
    const { width, height } = host.getBoundingClientRect();
    slot.viewer?.resize(width, height, window.devicePixelRatio);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const cancel = () => {
    slot.interaction?.end();
    trackpad?.cancel();
    if (slot.viewer !== null) options.cancelInput?.(slot.viewer);
  };
  options.onInputCancel(cancel);
  window.addEventListener("blur", cancel);
  options
    .load()
    .then((create) => {
      if (disposed) return;
      const viewer = create();
      slot.viewer = viewer;
      options.onResetReady(viewer.resetPose);
      const interaction = createPhoneInteraction({
        screenPoint: (point, captured) => viewer.screenPoint(point.x, point.y, captured),
        touch: options.touch,
        orbit: viewer.orbit,
        zoomBy: () => {},
        onInteractionActive: viewer.setInteractionActive,
      });
      slot.interaction = interaction;
      resize();
      mounted = options.ready(viewer, () => trackpad?.cancel());
      options.onFrameListener(mounted.frame);
      mounted.frame();
      trackpad = phoneTrackpad(canvas, interaction, mounted.pinch);
    })
    .catch(() => {
      if (!disposed) options.onUnavailable();
    });
  return () => {
    disposed = true;
    trackpad?.dispose();
    mounted?.dispose?.();
    slot.interaction?.end();
    slot.interaction = null;
    options.onInputCancel(null);
    options.onResetReady(null);
    options.onFrameListener(null);
    observer.disconnect();
    window.removeEventListener("blur", cancel);
    slot.viewer?.dispose();
    slot.viewer = null;
  };
}
