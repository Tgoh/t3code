// Follows apps/web/src/components/settings/ThemeEditorPanel.tsx.
import type { ThemeColorRole } from "@t3tools/shared/themePalettes";
import { THEME_COLOR_ROLES } from "@t3tools/shared/themePalettes";
import { Portal } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import type { IColorScheme } from "./colorScheme";
import Environment from "./Environment";
import { ChevronDown, ChevronRight, ChevronUp, MousePointer2, Paintbrush, Plus, X } from "./icons";
import { ThemeColorField } from "./ThemeColorField";
import { ThemeCssEditor } from "./ThemeCssEditor";
import {
  GUIDED_ROLES,
  type IDraftColors,
  type IThemeDraft,
  mergeTarget,
  schemeLock,
} from "./themeDraft";
import {
  advanceThemeDraft,
  closeThemeEditor,
  colorThemeDraft,
  nameThemeDraft,
  restoreThemeDraft,
  saveThemeDraft,
  setThemeDraftCss,
  setThemeDraftScheme,
} from "./ThemeEditor";
import { createInspector, createSpotlight } from "./themeEditorPointing";
import { familyLabel, familyOf, type IColorFamily, roleLabel, searchColors } from "./themeRoles";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Switch } from "./ui/Switch";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const MARGIN = 8;
const MIN_WIDTH = 280;
const MIN_HEIGHT = 220;
const HEADER_HEIGHT = 48;

const FIELD_ROW = "grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3";

const between = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), Math.max(least, most));

interface IPoint {
  X: number;
  Y: number;
}

/** Keeps the panel in view sideways, and at least its header in view below. */
const fitPosition = (viewport: IPanelSize, at: IPoint, width: number): IPoint => ({
  X: between(at.X, MARGIN, viewport.Width - width - MARGIN),
  Y: between(at.Y, MARGIN, viewport.Height - HEADER_HEIGHT),
});

interface IPanelSize {
  Width: number;
  Height: number;
}

const readViewport = (): IPanelSize => ({ Width: window.innerWidth, Height: window.innerHeight });

/** Where the panel was dragged to and its size, fitted to the window as it is now. */
function createPlacement(panel: () => HTMLElement | undefined) {
  const [viewport, setViewport] = createSignal(readViewport());
  const [position, setPosition] = createSignal<(IPoint & { Width: number }) | null>(null);
  const [size, setSize] = createSignal<IPanelSize | null>(null);
  const onResize = () => setViewport(readViewport());
  window.addEventListener("resize", onResize);
  onCleanup(() => window.removeEventListener("resize", onResize));

  const shownSize = () => {
    const held = size();
    return (
      held && {
        Width: between(held.Width, MIN_WIDTH, viewport().Width - MARGIN * 2),
        Height: between(held.Height, MIN_HEIGHT, viewport().Height - MARGIN * 2),
      }
    );
  };
  const shownPosition = () => {
    const held = position();
    return held && fitPosition(viewport(), held, shownSize()?.Width ?? held.Width);
  };

  let grip: { X: number; Y: number; Bounds: DOMRect } | null = null;
  const grab = (event: PointerEvent & { currentTarget: HTMLElement }): DOMRect | null => {
    const bounds = panel()?.getBoundingClientRect();
    if (bounds === undefined || event.button !== 0) return null;
    grip = { X: event.clientX, Y: event.clientY, Bounds: bounds };
    event.currentTarget.setPointerCapture(event.pointerId);
    return bounds;
  };
  const release = () => {
    grip = null;
  };
  const moveTo = (bounds: DOMRect, at: IPoint) =>
    setPosition({ ...fitPosition(readViewport(), at, bounds.width), Width: bounds.width });
  return {
    moved: () => position() !== null,
    size: shownSize,
    position: shownPosition,
    move: {
      onPointerDown: (event: PointerEvent & { currentTarget: HTMLElement }) => {
        if (event.target instanceof Element && event.target.closest("button, input, a")) return;
        grab(event);
      },
      onPointerMove: (event: PointerEvent) => {
        if (grip === null) return;
        const { left, top } = grip.Bounds;
        moveTo(grip.Bounds, {
          X: left + event.clientX - grip.X,
          Y: top + event.clientY - grip.Y,
        });
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
    resize: {
      onPointerDown: (event: PointerEvent & { currentTarget: HTMLElement }) => {
        const bounds = grab(event);
        if (bounds === null) return;
        event.preventDefault();
        // Held where it's drawn, or a panel still parked in the corner would grow the other way.
        moveTo(bounds, { X: bounds.left, Y: bounds.top });
      },
      onPointerMove: (event: PointerEvent) => {
        if (grip === null) return;
        const { left, top, width, height } = grip.Bounds;
        const window = readViewport();
        setSize({
          Width: between(width + event.clientX - grip.X, MIN_WIDTH, window.Width - MARGIN - left),
          Height: between(
            height + event.clientY - grip.Y,
            MIN_HEIGHT,
            window.Height - MARGIN - top,
          ),
        });
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
  };
}

/** The open theme editor, floating over the app, which shows the theme as it's edited. */
export function ThemeEditorPanel() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const saved = () => environmentState().Local.Themes.Saved;
  // Keeps the last draft while the panel that shows it goes.
  const draft = createMemo<IThemeDraft>((held) => environmentState().Local.Themes.Draft ?? held!);
  const colors = () => draft().Colors[draft().Scheme];
  const target = createMemo(() => mergeTarget(draft(), saved()));
  const lock = (scheme: IColorScheme) => schemeLock(draft(), saved(), scheme);

  const [panel, setPanel] = createSignal<HTMLElement>();
  const placement = createPlacement(panel);
  const [minimized, setMinimized] = createSignal(false);
  const [filter, setFilter] = createSignal("");
  const [cssOpen, setCssOpen] = createSignal(untrack(() => draft().Css !== ""));
  const [selected, setSelected] = createSignal<ThemeColorRole | null>(null);
  const [uses, setUses] = createSignal(0);
  const [inspecting, setInspecting] = createSignal(false);
  let nameField: HTMLInputElement | undefined;
  onSettled(() => nameField?.focus());

  const close = () => void dispatch(closeThemeEditor, environment);
  const select = (role: ThemeColorRole) => {
    const shown = familyOf(role)?.Role ?? role;
    setSelected(shown);
    if (GUIDED_ROLES.includes(shown)) return shown;
    setFilter("");
    if (!draft().Advanced) void dispatch(advanceThemeDraft, environment, true);
    return shown;
  };
  createSpotlight({
    roles: () => {
      const role = selected();
      if (role === null || inspecting()) return null;
      if (draft().Advanced) return familyOf(role)?.Roles ?? [role];
      const color = colors()[role].trim().toLowerCase();
      return THEME_COLOR_ROLES.filter((other) => colors()[other].trim().toLowerCase() === color);
    },
    onCount: setUses,
  });
  const stopInspecting = () => {
    setInspecting(false);
    setSelected(null);
  };
  createInspector({
    on: inspecting,
    onPick: (role) => {
      const shown = select(role);
      flush();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      panel()
        ?.querySelector(`[data-theme-color-role="${shown}"]`)
        ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    },
    onDone: () => setInspecting(false),
    onCancel: stopInspecting,
  });

  const hint = () => {
    const role = selected();
    if (inspecting()) return "Select an element · Esc to cancel";
    if (role === null) return "Select a color below";
    const label = draft().Advanced ? familyLabel(role) : roleLabel(role);
    return `${label} · ${uses()} ${uses() === 1 ? "use" : "uses"}`;
  };
  const title = () => (draft().Editing === null ? "Create theme" : "Edit theme");

  let before: IDraftColors | null = null;
  const field = (role: ThemeColorRole, label: string) => (
    <ThemeColorField
      role={role}
      label={label}
      color={colors()[role]}
      invalid={draft().Invalid[draft().Scheme][role]}
      selected={selected() === role}
      onSelect={() => select(role)}
      onToggle={() => setSelected((held) => (held === role ? null : role))}
      onChange={(value) => void dispatch(colorThemeDraft, environment, role, value)}
      onEditStart={() => {
        const { Colors, Invalid, Retouched, Regenerates } = draft();
        before = { Colors, Invalid, Retouched, Regenerates };
      }}
      onEditCancel={() => {
        if (before !== null) void dispatch(restoreThemeDraft, environment, before);
      }}
    />
  );
  const families = (held: readonly IColorFamily[]) => (
    <div class="grid gap-1">
      <For each={held}>{(entry) => field(entry.Role, entry.Label)}</For>
    </div>
  );
  const groups = createMemo(() => searchColors(filter()));

  return (
    <Portal>
      <div
        ref={setPanel}
        role="dialog"
        aria-label={title()}
        data-theme-editor-panel=""
        class={`dialog-glass fixed z-[110] flex w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border text-popover-foreground ${minimized() ? "max-h-none" : "max-h-[min(42rem,calc(100dvh-6rem))]"} ${placement.moved() ? "" : "right-4 bottom-4"}`}
        style={{
          left: placement.position() ? `${placement.position()!.X}px` : undefined,
          top: placement.position() ? `${placement.position()!.Y}px` : undefined,
          width: placement.size() ? `${placement.size()!.Width}px` : undefined,
          height: placement.size() && !minimized() ? `${placement.size()!.Height}px` : undefined,
          "max-height": placement.size() && !minimized() ? "calc(100dvh - 1rem)" : undefined,
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          // A popover opened from here bubbles through, and closes itself.
          if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target))
            return;
          event.stopPropagation();
          if (event.repeat || event.isComposing || event.keyCode === 229) return;
          close();
        }}
      >
        <div
          class="flex cursor-grab touch-none items-center gap-1 border-b border-border/70 px-3 py-2 select-none active:cursor-grabbing"
          {...placement.move}
        >
          <div class="flex min-w-0 flex-1 items-baseline gap-2">
            <h2 class="shrink-0 truncate text-sm font-medium">{title()}</h2>
            <Show when={!minimized()}>
              <p class="truncate text-xs text-muted-foreground">{hint()}</p>
            </Show>
          </div>
          <Button
            size="xs"
            variant={inspecting() ? "secondary" : "ghost"}
            aria-label={inspecting() ? "Cancel inspecting app colors" : "Inspect app colors"}
            aria-pressed={inspecting() ? "true" : "false"}
            data-tip={inspecting() ? "Cancel and clear the selection" : "Pick a color from the app"}
            onClick={() => (inspecting() ? stopInspecting() : setInspecting(true))}
          >
            <MousePointer2 />
            {inspecting() ? "Cancel" : "Inspect"}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={minimized() ? "Expand the theme editor" : "Minimize the theme editor"}
            onClick={() => setMinimized((held) => !held)}
          >
            <Show when={minimized()} fallback={<ChevronDown />}>
              <ChevronUp />
            </Show>
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Close the theme editor"
            onClick={close}
          >
            <X />
          </Button>
        </div>
        <Show when={!minimized()}>
          <div class="min-h-0 flex-1 space-y-3 overflow-y-auto py-3 pr-1.5 pl-3">
            <label class={`${FIELD_ROW} items-center`}>
              <span class="text-sm font-medium">Theme name</span>
              <Input
                ref={(element) => {
                  nameField = element;
                }}
                size="sm"
                placeholder={draft().Editing === null ? "e.g. Rosewood" : "Theme name"}
                value={draft().Name}
                onInput={(event) =>
                  void dispatch(nameThemeDraft, environment, event.currentTarget.value)
                }
              />
            </label>
            <Show when={draft().Error}>
              {(error) => (
                <p aria-live="polite" class="text-sm text-destructive">
                  {error()}
                </p>
              )}
            </Show>
            <div class={`${FIELD_ROW} items-center`}>
              <span class="text-sm font-medium">Appearance</span>
              <ToggleGroup
                aria-label="Theme appearance"
                variant="segmented"
                value={[draft().Scheme]}
                onValueChange={([next]) => {
                  if ((next === "light" || next === "dark") && lock(next) === null)
                    void dispatch(setThemeDraftScheme, environment, next);
                }}
              >
                <For each={["light", "dark"] as const}>
                  {(scheme) => (
                    <Toggle
                      value={scheme}
                      aria-disabled={lock(scheme) === null ? undefined : "true"}
                      data-tip={lock(scheme) ?? undefined}
                    >
                      {scheme === "light" ? "Light" : "Dark"}
                    </Toggle>
                  )}
                </For>
              </ToggleGroup>
            </div>
            <div class="space-y-3">
              <div class={`${FIELD_ROW} items-start`}>
                <div>
                  <h3 class="text-sm font-medium">Colors</h3>
                  <Show when={!draft().Advanced}>
                    <p class="text-xs text-muted-foreground">Two colors, rest derived</p>
                  </Show>
                </div>
                <div class="flex min-w-0 items-start gap-3">
                  <Show when={draft().Advanced}>
                    <Input
                      class="min-w-0 flex-1"
                      size="sm"
                      aria-label="Filter colors"
                      placeholder="Filter colors"
                      value={filter()}
                      onInput={(event) => setFilter(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || filter() === "") return;
                        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
                          return;
                        if (event.isComposing || event.keyCode === 229) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setFilter("");
                      }}
                    />
                  </Show>
                  <label class="ml-auto flex shrink-0 cursor-pointer items-center gap-2 pt-0.5 text-sm font-medium">
                    <span>Advanced</span>
                    <Switch
                      aria-label="Use advanced theme colors"
                      checked={draft().Advanced}
                      onCheckedChange={(advanced) => {
                        const role = selected();
                        if (!advanced && role !== null && !GUIDED_ROLES.includes(role))
                          setSelected(null);
                        void dispatch(advanceThemeDraft, environment, advanced);
                      }}
                    />
                  </label>
                </div>
              </div>
              <Show
                when={draft().Advanced}
                fallback={
                  <div class="grid gap-1">
                    <For each={GUIDED_ROLES}>{(role) => field(role, familyLabel(role))}</For>
                  </div>
                }
              >
                <div class="space-y-5">
                  <For
                    each={groups()}
                    keyed={(group) => group.Title}
                    fallback={<p class="text-xs text-muted-foreground">No matches.</p>}
                  >
                    {(group) => (
                      <section class="space-y-2">
                        <h4 class="text-sm font-medium text-foreground">{group().Title}</h4>
                        {families(group().Families)}
                      </section>
                    )}
                  </For>
                </div>
              </Show>
            </div>
            <div class="space-y-2">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={cssOpen() ? "true" : "false"}
                onClick={() => setCssOpen((held) => !held)}
              >
                <Show when={cssOpen()} fallback={<ChevronRight />}>
                  <ChevronDown />
                </Show>
                Custom CSS
              </Button>
              <Show when={cssOpen()}>
                <p class="text-xs text-muted-foreground">
                  Saved with this theme and included when you export it. Web and desktop only. Rules
                  that load remote files are ignored.
                </p>
                <ThemeCssEditor
                  value={draft().Css}
                  onChange={(css) => void dispatch(setThemeDraftCss, environment, css)}
                />
              </Show>
            </div>
          </div>
          <div class="flex items-center justify-end gap-2 border-t border-border/70 px-3 py-2">
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={draft().Name.trim() === ""}
              onClick={() => void dispatch(saveThemeDraft, environment)}
            >
              <Show
                when={draft().Editing === null}
                fallback={target() ? `Merge into “${target()!.label}”` : "Save changes"}
              >
                <Show when={target()} fallback={<Paintbrush />}>
                  <Plus />
                </Show>
                {target() ? `Add ${draft().Scheme} palette` : "Create theme"}
              </Show>
            </Button>
          </div>
          <div
            aria-hidden="true"
            class="absolute right-0 bottom-0 z-10 flex size-5 cursor-se-resize touch-none items-end justify-end p-1 text-muted-foreground/70 select-none"
            {...placement.resize}
          >
            <svg
              class="size-2.5"
              fill="none"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-width="1.2"
              viewBox="0 0 8 8"
            >
              <path d="M7 1 1 7M7 4.5 4.5 7" />
            </svg>
          </div>
        </Show>
      </div>
    </Portal>
  );
}
