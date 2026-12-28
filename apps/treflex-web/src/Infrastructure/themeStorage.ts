import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { defineEffect, type Effect, implementation } from "treflex";

import {
  type IBootTheme,
  type IThemeChoice,
  type IThemes,
  savedThemes,
  storedChoice,
  storedHalves,
} from "../themes";

interface IStoredThemesEffect extends Effect {
  $Type: "storedThemes";
}

interface IStoredLibraryEffect extends Effect {
  $Type: "storedLibrary";
}

interface IStoreThemeChoiceEffect extends Effect {
  $Type: "storeThemeChoice";
  Choice: IThemeChoice;
}

interface IStoreLibraryEffect extends Effect {
  $Type: "storeLibrary";
  Stored: readonly unknown[];
}

interface IStorePublishedThemesEffect extends Effect {
  $Type: "storePublishedThemes";
  Themes: readonly ThemeDefinition[];
}

/** The server's default theme and appearance mode last taken here, each with when it was set. */
export interface IAdoptedDefaults {
  Theme: string | null;
  Appearance: string | null;
}

interface IAdoptedDefaultsEffect extends Effect {
  $Type: "adoptedDefaults";
  EnvironmentId: string;
}

interface IStoreAdoptedDefaultsEffect extends Effect {
  $Type: "storeAdoptedDefaults";
  EnvironmentId: string;
  Adopted: Partial<IAdoptedDefaults>;
}

interface ITakeThemeResetEffect extends Effect {
  $Type: "takeThemeReset";
}

export const adoptedDefaultsEffect = defineEffect<IAdoptedDefaultsEffect, IAdoptedDefaults>(
  "adoptedDefaults",
  { settles: "sync" },
);
export const storeAdoptedDefaultsEffect = defineEffect<IStoreAdoptedDefaultsEffect, void>(
  "storeAdoptedDefaults",
);
/** Whether the address reset the theme since the server's default was last looked at. */
export const takeThemeResetEffect = defineEffect<ITakeThemeResetEffect, boolean>("takeThemeReset", {
  settles: "sync",
});
export const storedThemesEffect = defineEffect<IStoredThemesEffect, IThemes>("storedThemes", {
  settles: "sync",
});
/** The saved library as it is now, entries this client can't draw included; null if unreadable. */
export const storedLibraryEffect = defineEffect<IStoredLibraryEffect, readonly unknown[] | null>(
  "storedLibrary",
  { settles: "sync" },
);
/** Whether the choice was saved. */
export const storeThemeChoiceEffect = defineEffect<IStoreThemeChoiceEffect, boolean>(
  "storeThemeChoice",
  { settles: "sync" },
);
/** Whether the library was saved. */
export const storeLibraryEffect = defineEffect<IStoreLibraryEffect, boolean>("storeLibrary", {
  settles: "sync",
});
export const storePublishedThemesEffect = defineEffect<IStorePublishedThemesEffect, void>(
  "storePublishedThemes",
);

// These must match stock's in apps/web/src/themePalette.ts, useTheme.ts and useDefaultTheme.ts,
// except the `treflex-web:` ones.
const ADOPTED_KEYS = {
  Theme: "t3code:default-theme-applied:v2:",
  Appearance: "t3code:default-appearance-applied:v1:",
} as const;
const CHOICE_KEY = "t3code:theme";
const HALVES_KEY = "t3code:theme-halves:v1";
const LIBRARY_KEY = "t3code:themes:v1";
const PUBLISHED_KEY = "t3code:environment-themes:v1";
/** index.html's boot script reads this one. */
export const BOOT_THEME_KEY = "treflex-web:boot-theme";
const RESET_KEY = "treflex-web:theme-reset";

/** Whether a `storage` event's key, null when all were cleared, holds part of the themes. */
export const isThemeKey = (key: string | null): boolean =>
  key === null || key === CHOICE_KEY || key === HALVES_KEY || key === LIBRARY_KEY;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parsed(held: string | null): unknown {
  try {
    return JSON.parse(held ?? "null");
  } catch {
    return null;
  }
}

function put(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}

function saved(write: () => void): boolean {
  try {
    write();
    return true;
  } catch {
    return false;
  }
}

function readLibrary(): readonly unknown[] | null {
  let held: string | null;
  try {
    held = localStorage.getItem(LIBRARY_KEY);
  } catch {
    return null;
  }
  if (!held) return [];
  const library = parsed(held);
  return Array.isArray(library) ? library : null;
}

export function readThemes(): IThemes {
  const published = parsed(read(PUBLISHED_KEY));
  return {
    Chosen: storedChoice(read(CHOICE_KEY)),
    Halves: storedHalves(parsed(read(HALVES_KEY))),
    Saved: savedThemes(readLibrary()),
    Published: savedThemes(Array.isArray(published) ? published : []),
    Draft: null,
  };
}

export function writeThemeChoice({ Chosen, Halves }: IThemeChoice): boolean {
  const before = read(HALVES_KEY);
  const mixed = Halves.light !== undefined || Halves.dark !== undefined;
  if (!saved(() => put(HALVES_KEY, mixed ? JSON.stringify(Halves) : null))) return false;
  if (saved(() => put(CHOICE_KEY, Chosen ?? "system"))) return true;
  saved(() => put(HALVES_KEY, before));
  return false;
}

export function writeBootTheme(theme: IBootTheme | null) {
  saved(() => put(BOOT_THEME_KEY, theme && JSON.stringify(theme)));
}

/**
 * Goes back to this client's own colors when the address has `theme=default`, for a theme whose
 * CSS hides the app. Runs before a theme is first painted.
 */
export function resetThemeFromUrl() {
  const url = new URL(location.href);
  if (url.searchParams.get("theme") !== "default") return;
  url.searchParams.delete("theme");
  history.replaceState(history.state, "", url);
  writeThemeChoice({ Chosen: null, Halves: {} });
  writeBootTheme(null);
  saved(() => put(RESET_KEY, "1"));
}

export const takeThemeResetImpl = implementation(takeThemeResetEffect, () => {
  const reset = read(RESET_KEY) !== null;
  if (reset) saved(() => put(RESET_KEY, null));
  return reset;
});
export const adoptedDefaultsImpl = implementation(adoptedDefaultsEffect, ({ EnvironmentId }) => ({
  Theme: read(ADOPTED_KEYS.Theme + EnvironmentId),
  Appearance: read(ADOPTED_KEYS.Appearance + EnvironmentId),
}));
export const storeAdoptedDefaultsImpl = implementation(storeAdoptedDefaultsEffect, (effect) => {
  const { Theme, Appearance } = effect.Adopted;
  if (Theme) saved(() => put(ADOPTED_KEYS.Theme + effect.EnvironmentId, Theme));
  if (Appearance) saved(() => put(ADOPTED_KEYS.Appearance + effect.EnvironmentId, Appearance));
});
export const storedThemesImpl = implementation(storedThemesEffect, readThemes);
export const storedLibraryImpl = implementation(storedLibraryEffect, readLibrary);
export const storeThemeChoiceImpl = implementation(storeThemeChoiceEffect, (effect) =>
  writeThemeChoice(effect.Choice),
);
export const storeLibraryImpl = implementation(storeLibraryEffect, (effect) =>
  saved(() => put(LIBRARY_KEY, JSON.stringify(effect.Stored))),
);
export const storePublishedThemesImpl = implementation(storePublishedThemesEffect, (effect) => {
  saved(() => put(PUBLISHED_KEY, JSON.stringify(effect.Themes)));
});
