// Follows apps/web/src/components/settings/ProviderAccentColorPicker.tsx.
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { createSignal, Show } from "solid-js";

import { hexToHsv, hsvToHex, type IHsv } from "./color";
import { Plus, X } from "./icons";
import { Button } from "./ui/Button";
import { ColorPlane, HueSlider } from "./ui/ColorPicker";
import { Input } from "./ui/Input";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

const FALLBACK = "#2563eb";

interface IAccentDraft {
  Color: string;
  /** The saved color it was picked over; once that changes, the draft is out of date. */
  Base: string;
  /** Still being dragged, and so not saved. */
  Previewing: boolean;
}

export function AccentPicker(props: {
  name: string;
  value: string | undefined;
  /** Saves a color, or with an empty string clears it, and says whether that worked. */
  onCommit: (color: string) => Promise<boolean>;
}) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [picked, setPicked] = createSignal<IAccentDraft | null>(null);
  const saved = () => props.value ?? "";
  const draft = () => (picked()?.Base === saved() ? picked() : null);
  const shown = () => normalizeProviderAccentColor(draft()?.Color ?? saved());
  const commit = (color: string) => {
    const next: IAccentDraft = {
      Color: normalizeProviderAccentColor(color) ?? "",
      Base: saved(),
      Previewing: false,
    };
    setPicked(next);
    void props.onCommit(next.Color).then((taken) => {
      if (!taken) setPicked((held) => (held === next ? null : held));
    });
  };
  const close = () => {
    const held = draft();
    setAnchor(null);
    if (held?.Previewing === true) commit(held.Color);
  };
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        style={{ "background-color": shown() }}
        aria-haspopup="dialog"
        aria-expanded={anchor() === null ? "false" : "true"}
        aria-label={`${shown() === undefined ? "Add" : "Change"} accent color for ${props.name}`}
        onClick={(event) => {
          if (anchor() === null) setAnchor(event.currentTarget);
          else close();
        }}
      >
        <Show when={shown()} fallback={<Plus aria-hidden="true" />}>
          {(color) => (
            <span
              aria-hidden="true"
              class="absolute inset-1 hidden rounded-sm forced-color-adjust-none forced-colors:block"
              style={{ "background-color": color() }}
            />
          )}
        </Show>
      </Button>
      <Presence when={anchor()} keyed>
        {(trigger) => (
          <PopoverPopup
            anchor={trigger()}
            label={`Accent color for ${props.name}`}
            align="start"
            sideOffset={6}
            padding="none"
            onClose={close}
          >
            <ColorPanel
              value={shown() ?? FALLBACK}
              onPreview={(color) => setPicked({ Color: color, Base: saved(), Previewing: true })}
              onCommit={commit}
              onAdd={
                shown() === undefined
                  ? (color) => {
                      commit(color);
                      setAnchor(null);
                    }
                  : undefined
              }
            />
            <Show when={shown()}>
              <div class="border-t border-border/60 p-1">
                <Button
                  size="compact"
                  variant="ghost-muted"
                  class="w-full justify-start"
                  onClick={() => {
                    commit("");
                    setAnchor(null);
                  }}
                >
                  <X class="size-3.5" aria-hidden="true" />
                  Clear color
                </Button>
              </div>
            </Show>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

function ColorPanel(props: {
  value: string;
  onPreview: (color: string) => void;
  onCommit: (color: string) => void;
  onAdd: ((color: string) => void) | undefined;
}) {
  // A gray has no hue and black no saturation, so the picked values outlive the color they make.
  const [hsv, setHsv] = createSignal<IHsv>((held) =>
    held !== undefined && hsvToHex(held) === props.value.toLowerCase()
      ? held
      : hexToHsv(props.value),
  );
  const [typed, setTyped] = createSignal<string | null>(null);
  const change = (next: IHsv, dragging: boolean) => {
    setHsv(next);
    if (dragging) props.onPreview(hsvToHex(next));
    else props.onCommit(hsvToHex(next));
  };
  const release = () => props.onCommit(hsvToHex(hsv()));
  return (
    <div class="w-56 bg-popover">
      <ColorPlane label="Accent color" value={hsv()} onChange={change} onRelease={release} />
      <div class="grid gap-3 p-3">
        <HueSlider
          label="Accent color hue"
          value={hsv().H}
          onChange={(hue, dragging) => change({ ...hsv(), H: hue }, dragging)}
          onRelease={release}
        />
        <Input
          size="compact"
          font="mono"
          value={typed() ?? hsvToHex(hsv())}
          aria-label="Custom hex accent color"
          spellcheck="false"
          onInput={(event) => {
            const next = event.currentTarget.value;
            setTyped(next);
            if (!/^#[\da-f]{6}$/i.test(next)) return;
            setHsv(hexToHsv(next));
            props.onCommit(next);
          }}
          onBlur={() => setTyped(null)}
        />
        <Show when={props.onAdd}>
          {(add) => (
            <Button size="compact" onClick={() => add()(hsvToHex(hsv()))}>
              Add color
            </Button>
          )}
        </Show>
      </div>
    </div>
  );
}
