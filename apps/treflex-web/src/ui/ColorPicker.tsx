// Follows apps/web/src/components/ui/color-picker.tsx.
import { createSignal, createUniqueId, For } from "solid-js";

import type { IHsv } from "../color";
import { isPressMove } from "../pressPointer";

const clamp = (value: number) => Math.min(1, Math.max(0, value));

interface IControl<T> {
  label: string;
  value: T;
  /** `dragging` while a press is held, which ends with `onRelease`. */
  onChange: (value: T, dragging: boolean) => void;
  onRelease: () => void;
}

const GLIDE = "left 80ms linear, top 80ms linear, background-color 80ms linear";
const THUMB =
  "absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]";

function createColorDrag(options: {
  update: (x: number, y: number) => void;
  release: () => void;
  focus?: () => HTMLElement | undefined;
}) {
  const [dragging, setDragging] = createSignal(false);
  let thumb: HTMLSpanElement | undefined;
  let grip: {
    pointerId: number;
    pointerType: string;
    X: number;
    Y: number;
    Width: number;
    Height: number;
  } | null = null;
  const move = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (grip === null || !isPressMove(grip, event)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const width = bounds.width - grip.Width;
    const height = bounds.height - grip.Height;
    if (width <= 0 || height <= 0) return;
    options.update(
      clamp((event.clientX - bounds.left - grip.X) / width),
      clamp((event.clientY - bounds.top - grip.Y) / height),
    );
  };
  const stop = (event: PointerEvent) => {
    if (grip?.pointerId !== event.pointerId) return;
    grip = null;
    setDragging(false);
    options.release();
  };
  return {
    setThumb: (element: HTMLSpanElement) => {
      thumb = element;
    },
    transition: () => (dragging() ? undefined : GLIDE),
    handlers: {
      onPointerDown: (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
        if (grip !== null || event.button !== 0) return;
        event.preventDefault();
        // Grabbing the thumb keeps the grab point and uses its travel, not the full gradient.
        const held = event.target === thumb ? thumb?.getBoundingClientRect() : undefined;
        grip = {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          X: held ? event.clientX - held.left : 0,
          Y: held ? event.clientY - held.top : 0,
          Width: held?.width ?? 0,
          Height: held?.height ?? 0,
        };
        (options.focus?.() ?? event.currentTarget).focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        if (held === undefined) move(event);
      },
      onPointerMove: move,
      onPointerUp: stop,
      onPointerCancel: stop,
      onLostPointerCapture: stop,
    },
  };
}

export function ColorPlane(props: IControl<IHsv>) {
  const instructions = createUniqueId();
  let saturation: HTMLInputElement | undefined;
  const drag = createColorDrag({
    update: (x, y) => props.onChange({ ...props.value, S: x, V: 1 - y }, true),
    release: () => props.onRelease(),
    focus: () => saturation,
  });
  const step = (event: KeyboardEvent, axis: "S" | "V") => {
    const by = event.shiftKey ? 0.1 : 0.02;
    const held = props.value[axis];
    const next = {
      ArrowRight: held + by,
      ArrowUp: held + by,
      ArrowLeft: held - by,
      ArrowDown: held - by,
      Home: 0,
      End: 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    props.onChange({ ...props.value, [axis]: clamp(next) }, false);
  };
  const percent = (axis: "S" | "V") => Math.round(props.value[axis] * 100);
  return (
    <div
      role="group"
      aria-label={`${props.label} saturation and brightness`}
      class="relative h-36 cursor-crosshair touch-none overflow-hidden rounded-none forced-color-adjust-none bg-[linear-gradient(to_top,#000,transparent),linear-gradient(to_right,#fff,transparent)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-popover"
      style={{ "background-color": `hsl(${props.value.H} 100% 50%)` }}
      {...drag.handlers}
    >
      <span id={instructions} class="sr-only">
        Use arrow keys to adjust the focused value. Hold Shift for larger steps. Use Home and End
        for the minimum and maximum. Press Tab to move between saturation and brightness.
      </span>
      <For
        each={
          [
            { Axis: "S", Name: "saturation", Title: "Saturation" },
            { Axis: "V", Name: "brightness", Title: "Brightness" },
          ] as const
        }
      >
        {(entry) => (
          <label class="contents">
            <input
              ref={(element) => {
                if (entry.Axis === "S") saturation = element;
              }}
              type="range"
              min={0}
              max={100}
              step="any"
              value={props.value[entry.Axis] * 100}
              aria-label={`${props.label} ${entry.Name}`}
              aria-describedby={instructions}
              aria-valuetext={`${percent(entry.Axis)}%`}
              class="peer sr-only"
              onKeyDown={(event) => step(event, entry.Axis)}
              onInput={(event) =>
                props.onChange(
                  { ...props.value, [entry.Axis]: event.currentTarget.valueAsNumber / 100 },
                  false,
                )
              }
            />
            <span
              aria-hidden="true"
              class="pointer-events-none invisible absolute bottom-2 left-2 z-10 rounded bg-popover px-1.5 py-0.5 text-xs text-popover-foreground forced-color-adjust-auto peer-focus-visible:visible"
            >
              {entry.Title} {percent(entry.Axis)}%
            </span>
          </label>
        )}
      </For>
      <span
        ref={drag.setThumb}
        class={`${THUMB} size-3`}
        style={{
          left: `calc(${props.value.S} * (100% - 0.75rem) + 0.375rem)`,
          top: `calc(${1 - props.value.V} * (100% - 0.75rem) + 0.375rem)`,
          transition: drag.transition(),
        }}
      />
    </div>
  );
}

export function HueSlider(props: IControl<number>) {
  const drag = createColorDrag({
    update: (x) => props.onChange(x * 360, true),
    release: () => props.onRelease(),
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.shiftKey ? 10 : 1;
    const next = {
      Home: 0,
      End: 360,
      ArrowRight: (props.value + by) % 360,
      ArrowUp: (props.value + by) % 360,
      ArrowLeft: (props.value - by + 360) % 360,
      ArrowDown: (props.value - by + 360) % 360,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    props.onChange(next, false);
  };
  return (
    <div
      role="slider"
      tabindex={0}
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(props.value)}
      class="relative flex h-6 cursor-pointer touch-none items-center rounded-full outline-none forced-color-adjust-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover"
      onKeyDown={onKeyDown}
      {...drag.handlers}
    >
      <span
        aria-hidden="true"
        class="h-2.5 w-full rounded-full bg-[linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)] shadow-[inset_0_0_0_1px_rgb(0_0_0_/_12%)]"
      />
      <span
        ref={drag.setThumb}
        class={`${THUMB} top-1/2 size-4`}
        style={{
          left: `calc(${props.value / 360} * (100% - 1rem) + 0.5rem)`,
          "background-color": `hsl(${props.value} 100% 50%)`,
          transition: drag.transition(),
        }}
      />
    </div>
  );
}
