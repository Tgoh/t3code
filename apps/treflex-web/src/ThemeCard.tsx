// Follows ThemeLibraryCard and CustomThemeCollectionCard in
// apps/web/src/components/settings/ThemeSettings.tsx.
import { getThemeColorsForMode } from "@t3tools/shared/themeFile";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { createSignal, For, Show } from "solid-js";

import type { IColorScheme } from "./colorScheme";
import { Copy, Moon, PenLine, Sun, Trash2, Upload } from "./icons";
import { type IThemePreview, previewsOf, ThemeCircle } from "./ThemePreview";
import { type IThemeHalves, onlyScheme, variantLabels } from "./themes";
import { Button } from "./ui/Button";

const SCHEMES = ["light", "dark"] as const;

interface IThemeCardActions {
  /** The schemes a theme is used for; null is this client's own colors. */
  usedFor: (theme: ThemeDefinition | null) => readonly IColorScheme[];
  onUse: (theme: ThemeDefinition | null) => void;
  onUseFor: (theme: ThemeDefinition | null, scheme: IColorScheme) => void;
  onUsePair: (pair: IThemeHalves) => void;
  onDuplicate: (theme: ThemeDefinition | null) => void;
  /** Only for a saved theme. */
  onEdit?: (theme: ThemeDefinition) => void;
  onExport?: (theme: ThemeDefinition) => void;
  onRemove?: (theme: ThemeDefinition) => void;
}

function SchemeBadge(props: { scheme: IColorScheme; small?: boolean }) {
  const icon = () => (props.small === true ? "size-2.5" : "size-3");
  return (
    <span
      aria-hidden="true"
      class={`pointer-events-none absolute flex items-center justify-center rounded-full border border-border/70 bg-background text-foreground shadow-sm ${props.small === true ? "-right-0.5 -bottom-0.5 size-4" : "right-0.5 bottom-0.5 size-5"}`}
    >
      <Show when={props.scheme === "light"} fallback={<Moon class={icon()} />}>
        <Sun class={icon()} />
      </Show>
    </span>
  );
}

const UsedRing = () => (
  <span
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 rounded-full ring-2 ring-ring ring-inset"
  />
);

const CIRCLE_FOCUS =
  "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-5 focus-visible:outline-foreground/60";

function Circles(props: {
  label: string;
  previews: readonly IThemePreview[];
  used: readonly IColorScheme[];
  onUseFor: (scheme: IColorScheme) => void;
}) {
  return (
    <div class="flex min-h-16 items-center justify-center gap-2.5 px-3 pt-3">
      <For each={props.previews}>
        {(preview) => {
          const used = () => props.used.includes(preview.Scheme);
          return (
            <button
              type="button"
              aria-label={`Use ${props.label} ${preview.Scheme} mode`}
              aria-pressed={used() ? "true" : "false"}
              data-tip={`Use for ${preview.Scheme} mode only`}
              class={`relative flex size-[68px] shrink-0 transform-gpu cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-1.5 transition-transform ${CIRCLE_FOCUS} ${used() ? "" : "hover:scale-105"}`}
              onClick={(event) => {
                event.stopPropagation();
                props.onUseFor(preview.Scheme);
              }}
            >
              <ThemeCircle preview={preview} />
              <Show when={used()}>
                <UsedRing />
                <SchemeBadge scheme={preview.Scheme} />
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}

interface IVariant {
  Theme: ThemeDefinition;
  Label: string;
  Preview: IThemePreview;
}

const SIDE_OFFSET: Record<IColorScheme, number> = { light: -52, dark: 52 };
const FAN_WIDTH = 68;

/** A collection's light and dark themes, each fanning out from the one in use on hover or focus. */
function VariantPicker(props: {
  themes: readonly ThemeDefinition[];
  usedFor: IThemeCardActions["usedFor"];
  onUseFor: (theme: ThemeDefinition, scheme: IColorScheme) => void;
}) {
  const [fanned, setFanned] = createSignal<IColorScheme | null>(null);
  const variants = (scheme: IColorScheme): IVariant[] => {
    const labels = variantLabels(props.themes);
    return props.themes.flatMap((theme, index) =>
      previewsOf(theme)
        .filter((preview) => preview.Scheme === scheme)
        .map((preview) => ({ Theme: theme, Label: labels[index]!, Preview: preview })),
    );
  };
  const isUsed = (variant: IVariant) =>
    props.usedFor(variant.Theme).includes(variant.Preview.Scheme);
  return (
    <div
      class="relative h-20"
      role="group"
      aria-label="Light and dark theme variants"
      onFocusOut={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFanned(null);
      }}
      onKeyDown={(event) => {
        const open = fanned();
        if (event.key !== "Escape" || open === null || variants(open).length < 2) return;
        event.preventDefault();
        event.stopPropagation();
        // Focus first: the trigger fans out on focus, and this closes it again.
        event.currentTarget.querySelector<HTMLElement>(`[data-fan="${open}"]`)?.focus();
        setFanned(null);
      }}
      onMouseLeave={() => setFanned(null)}
    >
      <For each={SCHEMES}>
        {(scheme) => {
          const options = () => variants(scheme);
          const shown = () => options().find(isUsed) ?? options()[0];
          const open = () => fanned() === scheme;
          return (
            <Show when={shown()}>
              {(variant) => (
                <>
                  <button
                    type="button"
                    data-fan={scheme}
                    data-tip={`${scheme === "light" ? "Light" : "Dark"}: ${variant().Label}`}
                    aria-label={
                      options().length > 1
                        ? `Choose ${scheme} variant, ${options().length} options, currently ${variant().Label}`
                        : `Use ${scheme} variant, currently ${variant().Label}`
                    }
                    aria-pressed={isUsed(variant()) ? "true" : "false"}
                    class={`absolute top-2 left-1/2 z-20 flex size-14 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 ${CIRCLE_FOCUS}`}
                    style={{ transform: `translateX(calc(-50% + ${SIDE_OFFSET[scheme]}px))` }}
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onUseFor(variant().Theme, scheme);
                    }}
                    onFocus={() => setFanned(scheme)}
                    onMouseEnter={() => setFanned(scheme)}
                  >
                    <ThemeCircle preview={variant().Preview} />
                    <Show when={isUsed(variant())}>
                      <UsedRing />
                      <SchemeBadge scheme={scheme} small />
                    </Show>
                  </button>
                  <span
                    class="pointer-events-none absolute bottom-0 left-1/2 inline-flex max-w-24 -translate-x-1/2 items-center gap-1 text-2xs font-medium text-foreground"
                    style={{ "margin-left": `${SIDE_OFFSET[scheme]}px` }}
                  >
                    <span dir="auto" class="truncate">
                      {variant().Label}
                    </span>
                    <Show when={options().length > 1}>
                      <span class="shrink-0 rounded-full bg-muted px-1 text-3xs text-muted-foreground">
                        +{options().length - 1}
                      </span>
                    </Show>
                  </span>
                  <Show when={options().length > 1}>
                    <For each={options()} keyed={(option) => option.Theme.id}>
                      {(option, index) => {
                        const progress = () => index() / (options().length - 1) - 0.5;
                        const x = () => SIDE_OFFSET[scheme] + (open() ? progress() * FAN_WIDTH : 0);
                        const y = () => (open() ? Math.abs(progress()) * 10 : 28);
                        return (
                          <button
                            type="button"
                            data-tip={`Use ${option().Label} for ${scheme} mode`}
                            aria-label={`Use ${option().Label} for ${scheme} mode`}
                            aria-pressed={isUsed(option()) ? "true" : "false"}
                            class={`absolute top-1 left-1/2 z-30 flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-background p-0 shadow-sm outline-none transition-[opacity,transform] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none ${isUsed(option()) ? "ring-2 ring-ring ring-inset" : "ring-1 ring-border/70"}`}
                            style={{
                              opacity: open() ? "1" : "0",
                              "pointer-events": open() ? "auto" : "none",
                              transform: `translate(calc(-50% + ${x()}px), ${y()}px) scale(${open() ? 1 : 0.55})`,
                              "transition-delay": open() ? `${index() * 35}ms` : "0ms",
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              props.onUseFor(option().Theme, scheme);
                            }}
                            onFocus={() => setFanned(scheme)}
                            onMouseEnter={() => setFanned(scheme)}
                          >
                            <span class="pointer-events-none scale-[0.43]">
                              <ThemeCircle preview={option().Preview} />
                            </span>
                          </button>
                        );
                      }}
                    </For>
                  </Show>
                </>
              )}
            </Show>
          );
        }}
      </For>
    </div>
  );
}

/** One theme, or a saved collection of several. `themes` is null for this client's own colors. */
export function ThemeCard(
  props: IThemeCardActions & { themes: readonly ThemeDefinition[] | null; label?: string },
) {
  const [picked, setPicked] = createSignal<string | null>(null);
  const isCollection = () => (props.themes?.length ?? 0) > 1;
  /** The theme the buttons act on. */
  const theme = () => {
    const themes = props.themes;
    if (themes === null) return null;
    return (
      themes.find((held) => held.id === picked()) ??
      themes.find((held) => props.usedFor(held).length > 0) ??
      themes[0]!
    );
  };
  const name = () => props.label ?? theme()?.label ?? "";
  const label = () => (isCollection() ? (theme()?.collection?.label ?? name()) : name());
  const useAll = () => {
    if (!isCollection()) return props.onUse(theme());
    setPicked(props.themes![0]!.id);
    const pair: IThemeHalves = {};
    for (const scheme of SCHEMES) {
      const first = props.themes!.find((held) => getThemeColorsForMode(held, scheme) !== null);
      if (first) pair[scheme] = first.id;
    }
    props.onUsePair(pair);
  };
  const tip = () => {
    if (isCollection()) return "Use the first variants for light and dark";
    const held = theme();
    const scheme = held === null ? null : onlyScheme(held);
    return scheme === null ? "Use for both light and dark" : `Use for ${scheme} mode only`;
  };
  const usedForAll = () => {
    const shown = theme();
    return !isCollection() && previewsOf(shown).length === props.usedFor(shown).length;
  };
  return (
    <div
      class="cursor-pointer overflow-hidden rounded-xl border border-border/70 bg-card/60 transition-colors hover:bg-accent/10"
      data-theme-card={theme()?.id ?? "default"}
      data-tip={tip()}
      onClick={useAll}
    >
      <Show
        when={isCollection()}
        fallback={
          <Circles
            label={name()}
            previews={previewsOf(theme())}
            used={props.usedFor(theme())}
            onUseFor={(scheme) => props.onUseFor(theme(), scheme)}
          />
        }
      >
        <VariantPicker
          themes={props.themes!}
          usedFor={props.usedFor}
          onUseFor={(held, scheme) => {
            setPicked(held.id);
            props.onUseFor(held, scheme);
          }}
        />
      </Show>
      <div class="flex items-center gap-2 px-3 pt-2 pb-3">
        <div class="flex min-w-0 flex-1 items-center">
          <button
            type="button"
            dir="auto"
            class="min-w-0 cursor-pointer truncate rounded-sm border-0 bg-transparent p-0 text-left text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            aria-label={
              isCollection() ? `Use ${label()}, ${name()} variant` : `Use ${name()} theme`
            }
            aria-pressed={usedForAll() ? "true" : "false"}
            onClick={(event) => {
              event.stopPropagation();
              useAll();
            }}
          >
            {label()}
          </button>
        </div>
        <div
          class="flex shrink-0 cursor-default items-center gap-1"
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Duplicate ${name()}`}
            data-tip="Duplicate theme"
            onClick={() => props.onDuplicate(theme())}
          >
            <Copy />
          </Button>
          <Show when={props.onEdit !== undefined && theme()}>
            {(saved) => (
              <>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Edit ${name()}`}
                  data-tip="Edit theme"
                  onClick={() => props.onEdit?.(saved())}
                >
                  <PenLine />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Export ${name()}`}
                  data-tip="Export theme file"
                  onClick={() => props.onExport?.(saved())}
                >
                  <Upload />
                </Button>
                <Button
                  variant="ghost-destructive"
                  size="icon-xs"
                  aria-label={isCollection() ? `Remove themes from ${label()}` : `Remove ${name()}`}
                  data-tip={isCollection() ? "Remove themes" : "Remove theme"}
                  onClick={() => props.onRemove?.(saved())}
                >
                  <Trash2 />
                </Button>
              </>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
