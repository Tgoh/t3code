import {
  PREVIEW_VIEWPORT_MAX_DIMENSION,
  PREVIEW_VIEWPORT_MIN_DIMENSION,
  type PreviewViewportSetting,
} from "@t3tools/contracts";
import { PREVIEW_VIEWPORT_PRESETS, resolvePreviewViewport } from "@t3tools/shared/previewViewport";
import { createSignal, For, Show } from "solid-js";

import {
  DEVICE_TOOLBAR_HEIGHT,
  type ITypedSize,
  typedViewport,
  typeDimension,
} from "./browserViewport";
import { Link2, Unlink2, X } from "./icons";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

// Follows apps/web/src/browser/BrowserDeviceToolbar.tsx.

const RESPONSIVE = "responsive";

type ISizedViewport = Exclude<PreviewViewportSetting, { readonly _tag: "fill" }>;

function RotateIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="7.25" y="7.25" width="9.5" height="9.5" rx="1.4" transform="rotate(-45 12 12)" />
      <path d="M12.5 2a10 10 0 0 1 8.4 5.4" />
      <path d="M20.8 3.5v4h-4" />
      <path d="M11.5 22a10 10 0 0 1-8.4-5.4" />
      <path d="M3.2 20.5v-4h4" />
    </svg>
  );
}

function Dimension(props: {
  label: string;
  value: string;
  valid: boolean;
  disabled: boolean;
  onType: (value: string) => void;
}) {
  return (
    <Input
      type="number"
      inputmode="numeric"
      size="compact"
      font="mono"
      min={PREVIEW_VIEWPORT_MIN_DIMENSION}
      max={PREVIEW_VIEWPORT_MAX_DIMENSION}
      value={props.value}
      disabled={props.disabled}
      onInput={(event) => props.onType(event.currentTarget.value)}
      aria-label={props.label}
      aria-invalid={props.valid ? "false" : "true"}
      class="w-13 @min-[360px]:w-14"
    />
  );
}

export function BrowserDeviceToolbar(props: {
  viewport: ISizedViewport;
  ratio: number | null;
  onRatio: (ratio: number | null) => void;
  /** Says whether the server took the size. */
  onResize: (viewport: PreviewViewportSetting) => Promise<boolean>;
}) {
  const [pending, setPending] = createSignal(false);
  const [typed, setTyped] = createSignal<ITypedSize | null>(null);
  const size = () => typedViewport(typed(), props.viewport, props.ratio);
  const preset = () => {
    const { viewport } = props;
    return viewport._tag === "preset"
      ? PREVIEW_VIEWPORT_PRESETS.find((held) => held.id === viewport.presetId)
      : undefined;
  };
  /** The typed size, where it's one the server would take and isn't the tab's already. */
  const changed = () => {
    const next = size();
    return next === null ||
      (next.width === props.viewport.width && next.height === props.viewport.height)
      ? null
      : next;
  };

  const apply = async (viewport: PreviewViewportSetting, ratio = props.ratio) => {
    const { onRatio, onResize } = props;
    setPending(true);
    if (await onResize(viewport)) {
      onRatio(ratio);
      setTyped(null);
    }
    setPending(false);
  };
  const applyTyped = () => {
    // Disabling the focused field while a size is applied blurs it, which mustn't apply it twice.
    if (pending()) return;
    const next = changed();
    if (next === null) setTyped(null);
    else void apply({ _tag: "freeform", ...next });
  };
  const type = (axis: "width" | "height") => (value: string) =>
    setTyped((held) => typeDimension(held, props.viewport, axis, value, props.ratio));

  const choose = (id: string) => {
    const { width, height } = props.viewport;
    if (id === RESPONSIVE) {
      if (props.viewport._tag !== "freeform") void apply({ _tag: "freeform", width, height });
      return;
    }
    const next = PREVIEW_VIEWPORT_PRESETS.find((held) => held.id === id);
    if (next === undefined) return;
    void apply(
      resolvePreviewViewport({ mode: "preset", preset: next.id }),
      props.ratio === null ? null : next.width / next.height,
    );
  };
  const rotate = () => {
    const next = changed();
    const source: ISizedViewport = next === null ? props.viewport : { _tag: "freeform", ...next };
    void apply(
      { ...source, width: source.height, height: source.width },
      props.ratio === null ? null : 1 / props.ratio,
    );
  };
  const toggleRatio = () => {
    const next = size();
    if (next === null) return;
    const ratio = next.width / next.height;
    if (props.ratio !== null) props.onRatio(null);
    else if (changed() !== null) void apply({ _tag: "freeform", ...next }, ratio);
    else props.onRatio(ratio);
  };

  return (
    <div class="@container absolute inset-x-0 top-0 z-10">
      <div
        class="flex items-center gap-0.5 overflow-x-auto border-b border-border/70 bg-background/95 px-1.5 shadow-xs backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: `${DEVICE_TOOLBAR_HEIGHT}px` }}
        role="toolbar"
        aria-label="Browser device toolbar"
        onFocusOut={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          if (next instanceof Element && next.closest('[data-slot="select-positioner"]')) return;
          applyTyped();
        }}
      >
        <span class="mr-0.5 hidden shrink-0 text-2xs font-medium text-muted-foreground @min-[560px]:inline">
          Dimensions
        </span>
        <Select value={preset()?.id ?? RESPONSIVE} onValueChange={choose} disabled={pending()}>
          <SelectTrigger
            variant="ghost"
            size="xs"
            class="w-24 shrink-0 @min-[440px]:w-36"
            aria-label="Browser device preset"
          >
            <SelectValue>{preset()?.label ?? "Responsive"}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            <SelectItem value={RESPONSIVE}>Responsive</SelectItem>
            <div role="group" aria-label="Standard">
              <div class="px-2 py-1.5 text-xs font-medium text-muted-foreground">Standard</div>
              <For each={PREVIEW_VIEWPORT_PRESETS}>
                {(held) => (
                  <SelectItem value={held.id}>
                    <span class="flex w-full items-center justify-between gap-5">
                      <span>{held.label}</span>
                      <span class="text-xs text-muted-foreground tabular-nums">{held.detail}</span>
                    </span>
                  </SelectItem>
                )}
              </For>
            </div>
          </SelectPopup>
        </Select>
        <form
          class="m-0 flex min-w-0 shrink-0 items-center gap-0.5 border-0 p-0"
          aria-label="Viewport dimensions"
          onSubmit={(event) => {
            event.preventDefault();
            applyTyped();
          }}
        >
          <Dimension
            label="Viewport width"
            value={typed()?.Width ?? String(props.viewport.width)}
            valid={size() !== null}
            disabled={pending()}
            onType={type("width")}
          />
          <span class="text-xs text-muted-foreground">×</span>
          <Dimension
            label="Viewport height"
            value={typed()?.Height ?? String(props.viewport.height)}
            valid={size() !== null}
            disabled={pending()}
            onType={type("height")}
          />
          <button type="submit" tabindex={-1} aria-hidden="true" class="sr-only" />
        </form>
        <Button
          variant={props.ratio === null ? "ghost" : "secondary"}
          size="icon-xs"
          aria-label={
            props.ratio === null ? "Lock viewport aspect ratio" : "Unlock viewport aspect ratio"
          }
          aria-pressed={props.ratio === null ? "false" : "true"}
          data-tip={props.ratio === null ? "Lock aspect ratio" : "Unlock aspect ratio"}
          disabled={pending() || size() === null}
          onPointerDown={(event) => event.preventDefault()}
          onClick={toggleRatio}
        >
          <Show when={props.ratio !== null} fallback={<Unlink2 />}>
            <Link2 class="text-foreground" />
          </Show>
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Rotate viewport"
          disabled={pending()}
          onClick={rotate}
        >
          <RotateIcon />
        </Button>
        <span class="sticky right-0 ml-auto flex bg-background/95">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Close device toolbar"
            disabled={pending()}
            onClick={() => void apply({ _tag: "fill" }, null)}
          >
            <X />
          </Button>
        </span>
      </div>
    </div>
  );
}
