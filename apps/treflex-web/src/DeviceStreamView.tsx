// Follows apps/web/src/components/device/DeviceStreamView.tsx.
import type { JSX } from "@solidjs/web";
import type { DevicePlatform } from "@t3tools/contracts";
import { createEffect, createSignal, Show } from "solid-js";

import { DeviceLoadingView } from "./DeviceParts";
import { type IDeviceStream, screenAspect, screenRotation } from "./deviceStream";
import { isPressMove } from "./pressPointer";
import { fitDeviceFrame } from "./stockDevices";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";

const CONTROLS_RAIL_WIDTH = 56;
const NOTE = "pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-2";
const NOTE_TEXT = "rounded-md bg-background/85 px-2 py-1 text-xs text-muted-foreground";

interface IPress {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly x: number;
  readonly y: number;
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** A device's live screen, which takes touches, keys and pasted text. */
export function DeviceStreamView(props: {
  stream: IDeviceStream;
  platform: DevicePlatform;
  name: string;
  description: string;
  /** The controls down the right side, which the screen leaves room for. */
  children?: JSX.Element;
}) {
  const state = () => props.stream.state();
  const remote = () => props.stream.remote;
  // Reading `props.children` builds the controls again, so it's read once, where they're shown.
  const railWidth = "children" in props ? CONTROLS_RAIL_WIDTH : 0;
  const [host, setHost] = createSignal({ Width: 0, Height: 0 });
  let screenHost: HTMLDivElement | undefined;
  let press: IPress | null = null;
  createEffect(
    () => state().InputConnected,
    (connected) => {
      if (!connected) press = null;
    },
  );

  const frame = () =>
    fitDeviceFrame(
      screenAspect(props.platform, state().Screen),
      host().Width,
      host().Height,
      railWidth,
    );
  const mediaStyle = (): JSX.CSSProperties => {
    const { width, height } = frame();
    const rotation = screenRotation(props.platform, state().Screen);
    if (rotation !== 90 && rotation !== -90) {
      return {
        width: `${width}px`,
        height: `${height}px`,
        left: "0px",
        top: "0px",
        transform: rotation === 0 ? undefined : `rotate(${rotation}deg)`,
      };
    }
    return {
      width: `${height}px`,
      height: `${width}px`,
      left: `${(width - height) / 2}px`,
      top: `${(height - width) / 2}px`,
      transform: `rotate(${rotation}deg)`,
    };
  };
  // The image goes blank while it reconnects, so only the canvas keeps its last frame.
  const keepsFrame = () =>
    state().Status === "connecting" &&
    state().HasFrame &&
    state().InputConnected &&
    state().Screen !== null &&
    state().MjpegUrl === null;
  const failed = () => state().Status === "error";

  const pointOf = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width),
      y: clamp((event.clientY - rect.top) / rect.height),
    };
  };
  const endPress = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (press?.pointerId !== event.pointerId) return;
    const { x, y } = event.type === "lostpointercapture" ? press : pointOf(event);
    press = null;
    remote().sendTouch("end", x, y);
  };

  return (
    <div class="relative flex size-full min-h-0 min-w-0 rounded-[inherit] bg-background">
      {props.children}
      <div
        ref={[
          (element: HTMLDivElement) => {
            screenHost = element;
          },
          cleanupRef<HTMLDivElement>((element) => {
            const observer = new ResizeObserver(() => {
              const rect = element.getBoundingClientRect();
              setHost((held) =>
                held.Width === rect.width && held.Height === rect.height
                  ? held
                  : { Width: rect.width, Height: rect.height },
              );
            });
            observer.observe(element);
            return () => observer.disconnect();
          }),
        ]}
        class={`relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-[inherit] outline-none after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring ${railWidth === 0 ? "" : "pr-14"}`}
        tabindex={0}
        role="application"
        aria-label={props.platform === "ios" ? "iOS Simulator screen" : "Android Emulator screen"}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || !state().InputConnected) return;
          if (event.metaKey && event.key.toLowerCase() !== "r") return;
          // Taking these would stop the browser's own paste event.
          if (event.ctrlKey && event.key.toLowerCase() === "v") return;
          if (event.shiftKey && event.key === "Insert") return;
          event.preventDefault();
          remote().sendKey(event, "down");
        }}
        onKeyUp={(event) => {
          if (event.target === event.currentTarget) remote().sendKey(event, "up");
        }}
        onPaste={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          remote().sendText(event.clipboardData?.getData("text/plain") ?? "");
        }}
      >
        <div
          class="relative touch-none select-none"
          style={{ width: `${frame().width}px`, height: `${frame().height}px` }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !state().InputConnected || press !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            screenHost?.focus();
            const point = pointOf(event);
            press = { pointerId: event.pointerId, pointerType: event.pointerType, ...point };
            remote().sendTouch("begin", point.x, point.y);
          }}
          onPointerMove={(event) => {
            if (press === null || !isPressMove(press, event)) return;
            const point = pointOf(event);
            press = { ...press, ...point };
            remote().sendTouch("move", point.x, point.y);
          }}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onLostPointerCapture={endPress}
        >
          <div
            ref={cleanupRef<HTMLDivElement>((element) => {
              const { canvas } = props.stream;
              element.append(canvas);
              return () => canvas.remove();
            })}
            class={["absolute", { hidden: state().MjpegUrl !== null }]}
            style={mediaStyle()}
          />
          <Show when={state().MjpegUrl !== null && state().MjpegGeneration} keyed>
            <img
              ref={cleanupRef<HTMLImageElement>((image) => {
                const held = remote();
                held.setMjpegImage(image);
                return () => held.setMjpegImage(null);
              })}
              alt=""
              draggable={false}
              class="absolute object-contain"
              style={mediaStyle()}
            />
          </Show>
        </div>
        <Show when={state().Status === "streaming" && !state().InputConnected}>
          <div class={NOTE}>
            <span class={NOTE_TEXT}>
              {state().InputDetail === null
                ? "Input disconnected, reconnecting…"
                : `Input disconnected (${state().InputDetail}), reconnecting…`}
            </span>
          </div>
        </Show>
        <Show when={keepsFrame()}>
          <div class={`${NOTE} transition-opacity delay-2000 duration-0 starting:opacity-0`}>
            <span class={NOTE_TEXT}>Waiting for device video…</span>
          </div>
        </Show>
        <Show when={state().Status !== "streaming" && !keepsFrame()}>
          <div class="absolute inset-0">
            <DeviceLoadingView
              name={props.name}
              description={props.description}
              stage="stream"
              message={failed() ? (state().Detail ?? "Stream failed.") : "Connecting video…"}
              error={failed()}
            >
              <Show when={failed()}>
                <Button size="sm" variant="outline" onClick={() => props.stream.reconnect()}>
                  Reconnect
                </Button>
              </Show>
            </DeviceLoadingView>
          </div>
        </Show>
      </div>
    </div>
  );
}
