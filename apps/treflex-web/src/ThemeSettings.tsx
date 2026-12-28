// Follows ThemeLibrary in apps/web/src/components/settings/ThemeSettings.tsx.
import { BUILT_IN_THEMES, type ThemeDefinition } from "@t3tools/shared/themePalettes";
import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import type { IAppearanceMode, IColorScheme } from "./colorScheme";
import Environment from "./Environment";
import { saveBlob } from "./fileDownload";
import { Paintbrush, Plus } from "./icons";
import { setAppearanceMode } from "./Preferences";
import { ThemeCard } from "./ThemeCard";
import { createTheme, openThemeEditor } from "./ThemeEditor";
import {
  applyTheme,
  chooseTheme,
  chooseThemeHalf,
  chooseThemePair,
  removeThemes,
} from "./ThemeLibrary";
import {
  type IWireframePane,
  previewColors,
  previewsOf,
  ThemeCircle,
  ThemeWireframe,
} from "./ThemePreview";
import { groupThemes, type IThemeGroup, themeFileText, themeForScheme, themesById } from "./themes";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import { CheckboxMark } from "./ui/Checkbox";
import { Presence } from "./ui/Presence";
import { stackedThreadToast, toastManager } from "./ui/toastStore";

const ThemeImportDialog = lazy(async () => ({
  default: (await import("./ThemeImportDialog")).ThemeImportDialog,
}));

const OWN_LABEL = "T3 Code";

const MODES: readonly { Mode: IAppearanceMode; Label: string; Hint: string }[] = [
  { Mode: "system", Label: "System", Hint: "Follow the system appearance" },
  { Mode: "light", Label: "Light", Hint: "Use light mode" },
  { Mode: "dark", Label: "Dark", Hint: "Use dark mode" },
];

const HEADING = "m-0 text-[16px] font-semibold";

const refused = (title: string) =>
  toastManager.add(stackedThreadToast({ type: "error", title, description: "Try again." }));

export const checkThemeSaved = async (saving: Promise<boolean | undefined>) => {
  if ((await saving) === false) refused("Couldn’t save theme selection");
};

interface IRemoval {
  Theme: ThemeDefinition;
  Group: IThemeGroup;
}

export function ThemeSettings() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [importing, setImporting] = createSignal(false);
  const [removing, setRemoving] = createSignal<IRemoval | null>(null);
  const themes = () => environmentState().Local.Themes;
  const byId = createMemo(() => themesById(themes()));
  const used = (scheme: IColorScheme) => themeForScheme(themes(), byId(), scheme);
  const groups = createMemo(() => groupThemes(themes().Saved));
  const published = createMemo(() =>
    themes().Published.filter((theme) => !themes().Saved.some((saved) => saved.id === theme.id)),
  );
  const panes = (mode: IAppearanceMode): IWireframePane[] => {
    const colors = (scheme: IColorScheme) => previewColors(used(scheme), scheme);
    return mode === "system"
      ? [
          { Half: "left", Colors: colors("light") },
          { Half: "right", Colors: colors("dark") },
        ]
      : [{ Colors: colors(mode) }];
  };
  const actions = {
    usedFor: (theme: ThemeDefinition | null) =>
      (["light", "dark"] as const).filter(
        (scheme) => (used(scheme)?.id ?? null) === (theme?.id ?? null),
      ),
    onUse: (theme: ThemeDefinition | null) =>
      void checkThemeSaved(
        theme === null
          ? dispatch(chooseTheme, environment, null)
          : dispatch(applyTheme, environment, theme),
      ),
    onUseFor: (theme: ThemeDefinition | null, scheme: IColorScheme) =>
      void checkThemeSaved(dispatch(chooseThemeHalf, environment, scheme, theme?.id ?? null)),
    onUsePair: (pair: { light?: string; dark?: string }) =>
      void checkThemeSaved(dispatch(chooseThemePair, environment, pair)),
    onDuplicate: (theme: ThemeDefinition | null) =>
      void dispatch(openThemeEditor, environment, {
        SeedId: theme?.id ?? null,
        Name: `${theme?.label ?? OWN_LABEL} copy`,
      }),
  };
  const remove = async (ids: readonly string[]) => {
    if ((await dispatch(removeThemes, environment, ids)) !== null) {
      refused("Couldn’t remove theme");
      return;
    }
    setRemoving(null);
  };
  return (
    <section class="flex flex-col gap-3">
      <h2 class={`${HEADING} flex min-h-7 items-center px-4`} data-setting-id="colorScheme">
        Color scheme
      </h2>
      <div class="grid w-full grid-cols-3 gap-3" role="group" aria-label="Appearance mode">
        <For each={MODES}>
          {(entry) => {
            const active = () => environmentState().Local.Preferences.AppearanceMode === entry.Mode;
            return (
              <button
                type="button"
                aria-label={entry.Hint}
                aria-pressed={active() ? "true" : "false"}
                class={`flex cursor-pointer flex-col items-stretch gap-1.5 rounded-xl border p-2 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-7 focus-visible:outline-foreground/60 ${active() ? "border-transparent bg-accent/30 ring-2 ring-ring ring-inset forced-colors:bg-[Highlight]" : "border-border/70 bg-card/60 hover:bg-accent/10"}`}
                onClick={() => void dispatch(setAppearanceMode, environment, entry.Mode)}
              >
                <ThemeWireframe panes={panes(entry.Mode)} />
                <span
                  class={`flex items-center justify-center text-xs font-medium ${active() ? "text-foreground" : "text-muted-foreground"}`}
                >
                  {entry.Label}
                </span>
              </button>
            );
          }}
        </For>
      </div>
      <div class="flex min-h-8 flex-wrap items-center justify-between gap-3 px-4 pt-5">
        <h2 class={HEADING} data-setting-id="theme">
          Themes
        </h2>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="xs"
            variant="outline"
            onClick={() => void dispatch(createTheme, environment)}
          >
            <Paintbrush />
            Create theme
          </Button>
          <Button size="xs" variant="outline" onClick={() => setImporting(true)}>
            <Plus />
            Add theme
          </Button>
        </div>
      </div>
      <div class="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2">
        <ThemeCard {...actions} themes={null} label={OWN_LABEL} />
        <For each={BUILT_IN_THEMES}>{(theme) => <ThemeCard {...actions} themes={[theme]} />}</For>
        <For each={published()} keyed={(theme) => theme.id}>
          {(theme) => <ThemeCard {...actions} themes={[theme()]} />}
        </For>
        <For each={groups()} keyed={(group) => group.Id}>
          {(group) => (
            <ThemeCard
              {...actions}
              themes={group().Themes}
              onEdit={(theme) =>
                void dispatch(openThemeEditor, environment, { EditingId: theme.id })
              }
              onExport={(theme) =>
                saveBlob(
                  new Blob([themeFileText(theme)], { type: "application/json" }),
                  `${theme.id}.json`,
                )
              }
              onRemove={(theme) => setRemoving({ Theme: theme, Group: group() })}
            />
          )}
        </For>
      </div>
      <Presence when={importing()}>
        {() => (
          <Loading>
            <ThemeImportDialog onClose={() => setImporting(false)} />
          </Loading>
        )}
      </Presence>
      <Presence when={removing()} keyed>
        {(target) => (
          <RemoveThemes
            removal={target()}
            onRemove={(ids) => void remove(ids)}
            onClose={() => setRemoving(null)}
          />
        )}
      </Presence>
    </section>
  );
}

function RemoveThemes(props: {
  removal: IRemoval;
  onRemove: (ids: readonly string[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = createSignal<readonly string[]>([]);
  const several = () => props.removal.Group.Themes.length > 1;
  const chosen = () => (several() ? picked() : [props.removal.Theme.id]);
  const toggle = (id: string) =>
    setPicked((held) => (held.includes(id) ? held.filter((one) => one !== id) : [...held, id]));
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {several()
              ? `Remove themes from “${props.removal.Theme.collection?.label ?? props.removal.Theme.label}”?`
              : `Remove “${props.removal.Theme.label}”?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {several()
              ? "Select the variants you want to remove. You can restore them by importing the extension again."
              : "You can bring it back anytime by importing its JSON file."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Show when={several()}>
          <div class="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto px-6 pb-6 sm:grid-cols-2">
            <For each={props.removal.Group.Themes}>
              {(theme) => {
                const checked = () => picked().includes(theme.id);
                return (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked() ? "true" : "false"}
                    class={`relative flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${checked() ? "border-ring bg-accent/20" : "border-border/70 bg-muted/25 hover:bg-muted/40"}`}
                    onClick={() => toggle(theme.id)}
                  >
                    <span class="absolute top-2 right-2 flex">
                      <CheckboxMark checked={checked()} />
                    </span>
                    <span class="flex min-h-12 items-center justify-center gap-1">
                      <For each={previewsOf(theme)}>
                        {(preview) => (
                          <span class="flex size-11 shrink-0 items-center justify-center">
                            <span class="flex scale-75">
                              <ThemeCircle preview={preview} />
                            </span>
                          </span>
                        )}
                      </For>
                    </span>
                    <span
                      dir="auto"
                      class="max-w-full truncate text-center text-base font-medium text-foreground sm:text-sm"
                    >
                      {theme.label}
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button
            variant="destructive"
            disabled={chosen().length === 0}
            onClick={() => props.onRemove(chosen())}
          >
            {several()
              ? `Remove selected${picked().length > 0 ? ` (${picked().length})` : ""}`
              : "Remove theme"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
