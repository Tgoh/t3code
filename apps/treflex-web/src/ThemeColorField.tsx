// Follows apps/web/src/components/settings/ThemeColorPicker.tsx.
import { isThemeColor, themeColorToHex } from "@t3tools/shared/themeColors";
import type { ThemeColorRole } from "@t3tools/shared/themePalettes";
import { createSignal } from "solid-js";

import { hexToHsv, hsvToHex, type IHsv } from "./color";
import { ColorPlane, HueSlider } from "./ui/ColorPicker";
import { Input } from "./ui/Input";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

const opaqueHex = (color: string) => (themeColorToHex(color) ?? "#000000").slice(0, 7);

function alphaSuffix(color: string): string {
  const alpha = (themeColorToHex(color) ?? "").slice(7);
  return alpha === "ff" ? "" : alpha;
}

function rgbText(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255].join(", ");
}

function rgbToHex(text: string): string | null {
  const channels = text
    .trim()
    .replace(/^rgb\(\s*/i, "")
    .replace(/\s*\)$/, "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (channels.length !== 3) return null;
  if (channels.some((channel) => !Number.isInteger(channel) || channel < 0 || channel > 255))
    return null;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

const isShortHex = (text: string) => /^#[0-9a-f]{3,4}$/i.test(text.trim());

/** Sends on the newest color once a frame, because one color can derive a whole palette. */
function createFrameSender(send: (color: string) => void) {
  let pending: string | null = null;
  let frame: number | null = null;
  const flush = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    const color = pending;
    pending = null;
    if (color !== null) send(color);
  };
  return {
    flush,
    schedule: (color: string) => {
      pending = color;
      frame ??= requestAnimationFrame(flush);
    },
  };
}

export function ThemeColorField(props: {
  role: ThemeColorRole;
  label: string;
  /** Always a real color. */
  color: string;
  /** What the field was left holding, when that isn't a color. */
  invalid: string | undefined;
  /** Whether the page shows where the color is used. */
  selected: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onChange: (value: string) => void;
  onEditStart: () => void;
  onEditCancel: () => void;
}) {
  const [typed, setTyped] = createSignal<string | null>(null);
  const held = () => props.invalid ?? props.color;
  const editable = () =>
    held().trim().toLowerCase().startsWith("oklch(") ? (themeColorToHex(held()) ?? held()) : held();
  const text = () => typed() ?? editable();
  const usage = (verb: string) =>
    `${props.selected ? "Hide" : "Show"} ${verb.replace("$", props.label)}`;
  return (
    <div
      class={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-[background-color,box-shadow] ${props.selected ? "bg-accent/60 inset-ring inset-ring-ring" : ""}`}
      data-theme-color-role={props.role}
    >
      <button
        type="button"
        aria-label={usage("$ usage")}
        aria-pressed={props.selected ? "true" : "false"}
        data-tip={usage("where $ is used")}
        class="flex min-w-0 flex-1 cursor-pointer items-center rounded-md text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => props.onToggle()}
      >
        <span class="min-w-0 flex-1 truncate">{props.label}</span>
      </button>
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <Swatch
          label={props.label}
          color={props.color}
          onInteract={props.onSelect}
          onChange={props.onChange}
          onEditStart={props.onEditStart}
          onEditCancel={props.onEditCancel}
        />
        <Input
          class="w-28 shrink-0"
          size="compact"
          font="mono"
          aria-label={`${props.label} hex value`}
          aria-invalid={isThemeColor(text()) ? undefined : "true"}
          spellcheck="false"
          value={text()}
          onPointerDown={() => props.onSelect()}
          onFocus={() => {
            // The page may derive another color from the typed one, which would replace the typing.
            setTyped(editable());
            props.onSelect();
          }}
          onInput={(event) => {
            const next = event.currentTarget.value;
            setTyped(next);
            // Usually a longer color being deleted, so it waits for the blur.
            if (!isShortHex(next)) props.onChange(next);
          }}
          onBlur={() => {
            const last = typed();
            setTyped(null);
            if (last !== null && isShortHex(last)) props.onChange(last);
          }}
        />
      </div>
    </div>
  );
}

function Swatch(props: {
  label: string;
  color: string;
  onInteract: () => void;
  onChange: (value: string) => void;
  onEditStart: () => void;
  onEditCancel: () => void;
}) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  // A drag can go on through the exit animation, after Escape put the colors back.
  let cancelled = false;
  const sender = createFrameSender((color) => {
    if (!cancelled) props.onChange(color);
  });
  const close = (reason?: "escape" | "outside") => {
    if (anchor() === null) return;
    cancelled = reason === "escape";
    sender.flush();
    setAnchor(null);
    if (cancelled) props.onEditCancel();
  };
  return (
    <>
      <button
        type="button"
        aria-label={`Choose ${props.label} color`}
        aria-haspopup="dialog"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={`Choose ${props.label} color`}
        class="relative flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-foreground/30 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid focus-visible:-outline-offset-2"
        onFocus={() => props.onInteract()}
        onPointerDown={() => props.onInteract()}
        onClick={(event) => {
          if (anchor() !== null) return close();
          cancelled = false;
          props.onEditStart();
          setAnchor(event.currentTarget);
        }}
      >
        <span
          class="absolute inset-0 rounded-full shadow-sm forced-color-adjust-none"
          style={{ "background-color": props.color }}
        />
      </button>
      <Presence when={anchor()} keyed>
        {(trigger) => (
          <PopoverPopup
            anchor={trigger()}
            label={`${props.label} color`}
            align="end"
            side="bottom"
            sideOffset={10}
            padding="none"
            data-theme-editor-panel=""
            onClose={close}
          >
            <ColorPanel
              label={props.label}
              color={props.color}
              onChange={(color) => {
                if (!cancelled) props.onChange(color);
              }}
              onDrag={sender.schedule}
              onRelease={sender.flush}
            />
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

const FIELD_LABEL = "px-1 text-3xs font-semibold tracking-widest text-muted-foreground uppercase";
const FIELD =
  "flex min-w-0 items-center gap-2 rounded-lg border border-input bg-background px-2 focus-within:border-ring";
const FIELD_INPUT =
  "h-8 w-full min-w-0 flex-1 bg-transparent font-mono text-base text-foreground outline-none sm:text-xs";

function ColorPanel(props: {
  label: string;
  color: string;
  onChange: (color: string) => void;
  onDrag: (color: string) => void;
  onRelease: () => void;
}) {
  const saved = () => opaqueHex(props.color);
  // A gray has no hue and black no saturation, so the picked values outlive the color they make.
  const [hsv, setHsv] = createSignal<IHsv>((held) =>
    held !== undefined && hsvToHex(held) === saved() ? held : hexToHsv(saved()),
  );
  const [typed, setTyped] = createSignal<{ Field: "hex" | "rgb"; Text: string } | null>(null);
  const shown = () => hsvToHex(hsv());
  const drag = (next: IHsv) => {
    setHsv(next);
    props.onDrag(hsvToHex(next) + alphaSuffix(props.color));
  };
  const type = (field: "hex" | "rgb", text: string) => {
    setTyped({ Field: field, Text: text });
    const next = field === "rgb" ? rgbToHex(text) : /^#[0-9a-f]{6}$/i.test(text) ? text : null;
    if (next === null) return;
    setHsv(hexToHsv(next));
    props.onChange(next.toLowerCase() + alphaSuffix(props.color));
  };
  const textOf = (field: "hex" | "rgb") => {
    const held = typed();
    if (held?.Field === field) return held.Text;
    return field === "hex" ? shown() : rgbText(shown());
  };
  return (
    <div class="w-72">
      <div class="flex items-center justify-between border-b border-border/70 px-4 py-3">
        <div class="min-w-0">
          <p class="truncate text-xs font-semibold text-foreground">{props.label}</p>
          <p class="text-2xs text-muted-foreground">Choose a color</p>
        </div>
        <span
          class="size-7 shrink-0 rounded-full shadow-sm forced-color-adjust-none"
          style={{ "background-color": shown() }}
        />
      </div>
      <div class="grid gap-3 px-3 pt-3 pb-3">
        <ColorPlane label={props.label} value={hsv()} onChange={drag} onRelease={props.onRelease} />
        <HueSlider
          label={`${props.label} hue`}
          value={hsv().H}
          onChange={(hue) => drag({ ...hsv(), H: hue })}
          onRelease={props.onRelease}
        />
        <div class="grid grid-cols-[1fr_1.2fr] gap-2">
          <label class="grid min-w-0 gap-1">
            <span class={FIELD_LABEL}>HEX</span>
            <span class={FIELD}>
              <span
                class="size-3.5 shrink-0 rounded-full forced-color-adjust-none"
                style={{ "background-color": shown() }}
              />
              <input
                aria-label={`${props.label} picker hex value`}
                class={FIELD_INPUT}
                spellcheck="false"
                value={textOf("hex")}
                onInput={(event) => type("hex", event.currentTarget.value)}
                onBlur={() => setTyped(null)}
              />
            </span>
          </label>
          <label class="grid min-w-0 gap-1">
            <span class={FIELD_LABEL}>RGB</span>
            <span class={FIELD}>
              <input
                aria-label={`${props.label} picker RGB value`}
                class={FIELD_INPUT}
                spellcheck="false"
                value={textOf("rgb")}
                onInput={(event) => type("rgb", event.currentTarget.value)}
                onBlur={() => setTyped(null)}
              />
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}
