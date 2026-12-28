// Follows apps/web/src/components/device/DevicePhoneViewport.tsx and DeviceDuoViewport.tsx.
import { createDuoPinch } from "@t3tools/client-runtime/device/duo-control";
import type { DuoViewer } from "@t3tools/client-runtime/device/duo-viewer";
import { createCanvasFrameSink } from "@t3tools/client-runtime/device/frame";
import type {
  DeviceAccessorySource,
  DeviceModelSource,
} from "@t3tools/client-runtime/device/model";
import type { PhoneViewer } from "@t3tools/client-runtime/device/phone-viewer";
import type { DeviceShapeProfile } from "@t3tools/client-runtime/device/shape-profile";
import { createEffect, untrack } from "solid-js";

import type { IDeviceStream } from "./deviceStream";
import { type IViewerHooks, type IViewerSlot, mountDeviceViewer } from "./mountDeviceViewer";
import { isPressMove } from "./pressPointer";
import { cleanupRef } from "./ui/cleanupRef";

type ICanvasPointer = PointerEvent & { currentTarget: HTMLCanvasElement };

interface IViewportProps {
  stream: IDeviceStream;
  /** Gives the caller the view's own ways to let go of a touch and to turn the device back. */
  onInputCancel: IViewerHooks["onInputCancel"];
  onResetReady: IViewerHooks["onResetReady"];
}

const modelFailed = (cause: unknown) => console.warn("Device 3D asset could not load", cause);

const hooksOf = (props: IViewportProps): IViewerHooks => ({
  onInputCancel: props.onInputCancel,
  onResetReady: props.onResetReady,
  onFrameListener: props.stream.setFrameListener,
  onUnavailable: props.stream.markPhoneUnavailable,
});

/** Any device but the iPhone Duo in 3D, which takes touches on its screen and turns when dragged. */
export function DevicePhoneViewport(
  props: IViewportProps & {
    profile: DeviceShapeProfile;
    model: DeviceModelSource | null;
    accessory: DeviceAccessorySource | null;
    foldAngle: number | null;
  },
) {
  const slot: IViewerSlot<PhoneViewer> = { viewer: null, interaction: null };
  const screen = () => props.stream.state().Screen;
  createEffect(
    () => props.foldAngle,
    (angle) => slot.viewer?.setFoldAngle(angle),
  );
  createEffect(
    () => [screen(), props.profile, props.model, props.accessory] as const,
    ([next, profile, model, accessory]) => {
      slot.interaction?.end();
      slot.viewer?.setModel(model);
      slot.viewer?.setAccessory(accessory);
      slot.viewer?.setScreen(next, profile);
    },
  );
  return (
    <ViewerCanvas
      label="Interactive 3D device. Drag the screen to interact. Drag outside it or swipe with two fingers to turn."
      slot={slot}
      mount={(canvas, host) => {
        const { stream } = props;
        const hooks = hooksOf(props);
        return mountDeviceViewer(canvas, host, slot, {
          ...hooks,
          load: async () => {
            const { createPhoneViewer } =
              await import("@t3tools/client-runtime/device/phone-viewer");
            return () =>
              untrack(() =>
                createPhoneViewer({
                  canvas,
                  source: stream.canvas,
                  onUnavailable: hooks.onUnavailable,
                  onModelError: modelFailed,
                  profile: props.profile,
                  model: props.model,
                  accessory: props.accessory,
                  foldAngle: props.foldAngle,
                }),
              );
          },
          touch: (phase, point) => stream.remote.sendTouch(phase, point.x, point.y),
          ready: (viewer) => {
            viewer.setScreen(untrack(screen));
            return { frame: viewer.frameUpdated };
          },
        });
      }}
    />
  );
}

type IDuoViewer = DuoViewer & { readonly sources: Record<1 | 3, HTMLCanvasElement> };

/** The iPhone Duo in 3D, with both its screens and a hinge that a pinch opens and closes. */
export function DeviceDuoViewport(props: IViewportProps & { model: DeviceModelSource }) {
  const slot: IViewerSlot<IDuoViewer> = { viewer: null, interaction: null };
  const screen = () => props.stream.state().Screen;
  // Newer than the stream's state while a fold hands over between the two screens.
  let shown = untrack(screen);
  let pinch: ReturnType<typeof createDuoPinch> | null = null;
  /** Where the hinge has been asked to go, before the device says it's there. */
  const preview = () => {
    const { Requested: requested } = props.stream.state().DuoControl;
    return requested?.control === "angle" ? requested.value : null;
  };
  createEffect(screen, (next) => {
    shown = next;
    slot.interaction?.end();
    slot.viewer?.setScreen(next);
  });
  createEffect(preview, (angle) => {
    if (pinch?.active !== true) slot.viewer?.setHingePreview(angle);
  });
  return (
    <ViewerCanvas
      label="Interactive 3D iPhone Duo. Drag the screen to interact. Drag outside it or swipe with two fingers to turn. Pinch over the device to open or close its hinge."
      slot={slot}
      mount={(canvas, host) => {
        const { stream } = props;
        const { remote } = stream;
        const hooks = hooksOf(props);
        return mountDeviceViewer(canvas, host, slot, {
          ...hooks,
          load: async () => {
            const { createDuoViewer } = await import("@t3tools/client-runtime/device/duo-viewer");
            return () => {
              const sources = {
                1: document.createElement("canvas"),
                3: document.createElement("canvas"),
              };
              const viewer = createDuoViewer({
                canvas,
                sources,
                onUnavailable: hooks.onUnavailable,
                onPanelRequested: (panel) =>
                  remote.controlDuo({
                    control: "physical",
                    value: panel === 1 ? "facedown" : "faceup",
                  }),
                onOrientationRequested: (value) =>
                  remote.controlDuo({ control: "orientation", value }),
                onModelError: modelFailed,
                model: untrack(() => props.model),
              });
              return { ...viewer, sources };
            };
          },
          touch: (phase, point) => remote.sendRawTouch(phase, point.x, point.y),
          cancelInput: (viewer) => viewer.cancelInput(),
          ready: (viewer, cancelTrackpad) => {
            stream.setControlRejectedListener(() => {
              cancelTrackpad();
              viewer.rejectOrientation();
            });
            viewer.setScreen(shown);
            viewer.setHingePreview(untrack(preview));
            remote.setDuoPanels({
              onScreen: (next) => {
                shown = next;
                slot.interaction?.end();
                viewer.setScreen(next);
              },
              cover: createCanvasFrameSink(viewer.sources[1], () => viewer.frameUpdated(1)),
              inner: createCanvasFrameSink(viewer.sources[3], () => viewer.frameUpdated(3)),
            });
            const held = createDuoPinch({
              angle: () =>
                untrack(preview) ?? shown?.hingeAngle ?? (shown?.screenId === 1 ? 0 : 180),
              contains: (x, y) => shown !== null && viewer.beginHinge(x, y),
              change: (angle) => {
                viewer.setHingePreview(angle ?? untrack(preview), true);
                if (angle !== null) remote.controlDuo({ control: "angle", value: angle });
              },
            });
            pinch = held;
            return {
              frame: () => {
                const panel = shown?.screenId;
                if (panel === 1 || panel === 3) viewer.frameUpdated(panel, stream.canvas);
              },
              pinch: {
                begin: (x, y) => {
                  slot.interaction?.end();
                  return held.begin(x, y);
                },
                move: held.move,
                end: held.end,
              },
              dispose: () => {
                pinch = null;
                stream.setControlRejectedListener(null);
                remote.setDuoPanels(null);
              },
            };
          },
        });
      }}
    />
  );
}

function ViewerCanvas(props: {
  label: string;
  slot: Pick<IViewerSlot<unknown>, "interaction">;
  mount: (canvas: HTMLCanvasElement, host: HTMLElement) => () => void;
}) {
  let press: { pointerId: number; pointerType: string } | null = null;
  const interaction = () => props.slot.interaction;
  const pointOf = (event: ICanvasPointer) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  };
  const end = (event: ICanvasPointer) => interaction()?.end(event.pointerId);
  return (
    <div class="absolute inset-0">
      <div
        aria-hidden="true"
        class="pointer-events-none absolute bottom-[6%] left-1/2 h-5 w-2/5 -translate-x-1/2 rounded-full bg-foreground/10 blur-xl"
      />
      <canvas
        ref={cleanupRef<HTMLCanvasElement>((canvas) => {
          const host = canvas.parentElement;
          return host === null ? undefined : props.mount(canvas, host);
        })}
        aria-label={props.label}
        class="size-full touch-none"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if (interaction()?.begin(event.pointerId, pointOf(event), event.altKey) !== true) return;
          press = { pointerId: event.pointerId, pointerType: event.pointerType };
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.closest<HTMLElement>('[role="application"]')?.focus();
        }}
        onPointerMove={(event) => {
          if (press === null || !isPressMove(press, event)) return;
          interaction()?.move(press.pointerId, pointOf(event));
        }}
        onPointerUp={(event) => {
          interaction()?.move(event.pointerId, pointOf(event));
          end(event);
        }}
        onPointerCancel={end}
        onLostPointerCapture={end}
      />
    </div>
  );
}
