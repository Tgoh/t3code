import type { ResourceImplementation } from "treflex";

import { type IAppearanceMode, SYSTEM_DARK_QUERY } from "../colorScheme";
import { applyThemeCss } from "../stockFiles";
import {
  chromeColor,
  type IAppliedTheme,
  type IBootTheme,
  type IThemes,
  themeVariables,
} from "../themes";
import { APPEARANCE_MODE_KEY, storedAppearanceMode } from "./preferences";
import { isThemeKey, readThemes, writeBootTheme } from "./themeStorage";

declare module "treflex" {
  interface ResourceTypeRegistry {
    appearance: {
      params: {};
      message: {
        SystemDark: boolean;
        Mode: IAppearanceMode | null;
        /** The themes another tab stored, without the server's. */
        Themes: Omit<IThemes, "Published" | "Draft"> | null;
      };
      methods: { apply(theme: IAppliedTheme, boot: IBootTheme | null): void };
    };
  }
}

export function paintTheme(theme: IAppliedTheme) {
  const root = document.documentElement;
  const chrome = chromeColor(theme);
  root.dataset.theme = theme.Scheme;
  // Only a theme's own CSS reads this: stock's theme guide tells authors to use it.
  root.classList.toggle("dark", theme.Scheme === "dark");
  if (theme.Id === null) delete root.dataset.themeId;
  else root.dataset.themeId = theme.Id;
  root.style.backgroundColor = theme.Id === null ? "" : chrome;
  for (const [variable, value] of Object.entries(themeVariables(theme.Colors))) {
    if (value === null) root.style.removeProperty(variable);
    else root.style.setProperty(variable, value);
  }
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    meta.content = chrome;
  try {
    applyThemeCss(theme.Css ?? undefined);
  } catch (error) {
    console.error("The theme's CSS couldn't be applied.", error);
  }
}

/** Reports the system scheme, and appearance changes made in another tab, and paints a theme. */
export const appearance: ResourceImplementation<"appearance"> = (_params, r) => {
  const system = matchMedia(SYSTEM_DARK_QUERY);
  const onSystem = () => void r.emit({ SystemDark: system.matches, Mode: null, Themes: null });
  const onStorage = (event: StorageEvent) => {
    const ofThemes = isThemeKey(event.key);
    if (event.key !== APPEARANCE_MODE_KEY && !ofThemes) return;
    const { Chosen, Halves, Saved } = readThemes();
    void r.emit({
      SystemDark: system.matches,
      Mode: storedAppearanceMode(),
      Themes: ofThemes ? { Chosen, Halves, Saved } : null,
    });
  };
  system.addEventListener("change", onSystem);
  window.addEventListener("storage", onStorage);
  r.signal.addEventListener("abort", () => {
    system.removeEventListener("change", onSystem);
    window.removeEventListener("storage", onStorage);
  });
  r.methods({
    apply: (_ctx, theme, boot) => {
      paintTheme(theme);
      writeBootTheme(boot);
    },
  });
  onSystem();
};
