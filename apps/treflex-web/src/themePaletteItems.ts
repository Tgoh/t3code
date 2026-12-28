// Follows apps/web/src/components/CommandPaletteThemeItems.tsx.
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { createMemo } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import type { IAppearanceMode } from "./colorScheme";
import Environment from "./Environment";
import type { IPaletteGroup, IPaletteIcon, IPaletteItem } from "./paletteRanking";
import { colorScheme, setAppearanceMode } from "./Preferences";
import { toggleThemeEditor } from "./ThemeEditor";
import { applyTheme, chooseTheme } from "./ThemeLibrary";
import { previewsOf } from "./ThemePreview";
import { onlyScheme, themeForScheme, themesById } from "./themes";
import { checkThemeSaved } from "./themeToasts";

export const CHANGE_THEME = "action:change-theme";

export const APPEARANCE_MODES: readonly { Mode: IAppearanceMode; Label: string }[] = [
  { Mode: "system", Label: "System" },
  { Mode: "light", Label: "Light" },
  { Mode: "dark", Label: "Dark" },
];

const MODE_ICONS: Record<IAppearanceMode, IPaletteIcon> = {
  system: "appearance",
  light: "light",
  dark: "dark",
};

/** The palette's theme rows; `run` says what each does once chosen. */
export function useThemePaletteItems(run: (value: string, action: () => void) => void) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const scheme = useSelect(colorScheme, environment);
  const dispatch = useDispatch();
  const themes = () => environmentState().Local.Themes;

  const themeGroups = createMemo((): IPaletteGroup[] => {
    const byId = themesById(themes());
    const used = themeForScheme(themes(), byId, scheme())?.id ?? null;
    const item = (theme: ThemeDefinition | null): IPaletteItem => {
      const value = theme === null ? "theme:standard" : `theme:palette:${theme.id}`;
      const title = theme?.label ?? "T3 Code";
      const only = theme === null ? null : onlyScheme(theme);
      run(
        value,
        () =>
          void checkThemeSaved(
            theme === null
              ? dispatch(chooseTheme, environment, null)
              : dispatch(applyTheme, environment, theme),
          ),
      );
      return {
        Value: value,
        Title: title,
        SearchTerms: [title, "theme", "appearance"],
        Icon: "theme",
        Current: (theme?.id ?? null) === used,
        Swatches: previewsOf(theme),
        ...(only === null ? {} : { Aside: `For ${only} mode` }),
      };
    };
    return [{ Value: "themes", Label: "Change theme", Items: [null, ...byId.values()].map(item) }];
  });

  const appearanceGroups = createMemo((): IPaletteGroup[] => [
    {
      Value: "appearance",
      Label: "Change appearance",
      Items: APPEARANCE_MODES.map(({ Mode, Label }) => {
        const value = `appearance:${Mode}`;
        run(value, () => void dispatch(setAppearanceMode, environment, Mode));
        return {
          Value: value,
          Title: Label,
          SearchTerms: [Label, "appearance", "mode"],
          Icon: MODE_ICONS[Mode],
          Current: environmentState().Local.Preferences.AppearanceMode === Mode,
        };
      }),
    },
  ]);

  const actions = createMemo((): IPaletteItem[] => {
    run("action:theme-editor", () => void dispatch(toggleThemeEditor, environment));
    return [
      {
        Value: CHANGE_THEME,
        Title: "Change theme",
        SearchTerms: ["change theme", "appearance", "colors", "palette"],
        Icon: "theme",
        Shortcut: "theme.select",
        Submenu: themeGroups(),
      },
      {
        Value: "action:change-appearance",
        Title: "Change appearance",
        SearchTerms: ["change appearance", "light", "dark", "system", "mode", "toggle"],
        Icon: "appearance",
        Shortcut: "appearance.cycle",
        Submenu: appearanceGroups(),
      },
      {
        Value: "action:theme-editor",
        Title: "Toggle theme editor",
        SearchTerms: ["theme", "appearance", "colors", "palette", "customize"],
        Icon: "theme",
        Shortcut: "themeEditor.toggle",
      },
    ];
  });
  return { actions, themeGroups };
}
