// Follows apps/web/src/themePalette.ts, and how apps/web/src/hooks/useTheme.ts picks an appearance.
import type { EnvironmentTheme } from "@t3tools/contracts";
import {
  canonicalizeThemeDefinition,
  createVividThemeColors,
  getDefaultThemeColors,
  mixThemeRgbColors,
  parseThemeColor,
  solveOklchLightness,
  THEME_BLACK_FOREGROUND,
  THEME_WHITE_FOREGROUND,
  themeColorToHex,
  themeContrastRatio,
  themeOklchToRgb,
  themeRelativeLuminance,
  themeRgbToHexColor,
  toCanonicalThemeColor,
} from "@t3tools/shared/themeColors";
import {
  getThemeColorsForMode,
  getThemeModes,
  isRecord,
  isReservedThemeId,
  isThemeAppearance,
  isThemeCss,
  isThemeId,
  isThemeLabel,
  parseThemeCollection,
  parseThemeSyntax,
  THEME_FILE_VERSION,
} from "@t3tools/shared/themeFile";
import {
  APP_THEME_VARIABLES,
  BUILT_IN_THEMES,
  RESERVED_THEME_IDS,
  THEME_COLOR_ROLES,
  type ThemeColorRole,
  type ThemeColors,
  type ThemeDefinition,
  type ThemeSyntax,
} from "@t3tools/shared/themePalettes";

import {
  type IAppearanceMode,
  type IColorScheme,
  resolveScheme,
  SCHEME_BACKGROUND,
} from "./colorScheme";
import { CONTEXT_CHIP_ACCENTS } from "./stockFiles";
import { draftTheme, type IThemeDraft } from "./themeDraft";

/** A theme for light and one for dark, where they differ from the chosen theme. */
export interface IThemeHalves {
  light?: string;
  dark?: string;
}

export interface IThemes {
  /** A theme's id, or null for this client's own colors. */
  Chosen: string | null;
  Halves: IThemeHalves;
  /** The themes saved in this browser. */
  Saved: readonly ThemeDefinition[];
  /** The themes the server publishes, or the last it did until it answers. */
  Published: readonly ThemeDefinition[];
  /** What the open theme editor holds, which the page shows in place of the chosen theme. */
  Draft: IThemeDraft | null;
}

/** What the page's boot script paints for each scheme it could want. */
export type IBootTheme = Record<IColorScheme, { Scheme: IColorScheme; Color: string }>;

export interface IAppliedTheme {
  Id: string | null;
  Scheme: IColorScheme;
  Colors: ThemeColors | null;
  Css: string | null;
  Syntax: ThemeSyntax | null;
}

export const NO_THEMES: IThemes = {
  Chosen: null,
  Halves: {},
  Saved: [],
  Published: [],
  Draft: null,
};

const OLD_IDS: Readonly<Record<string, string>> = {
  "t3-chat-dark": "t3-chat",
  "t3-grove": "grove",
  "t3-ocean": "ocean",
  "t3-ember": "ember",
  "t3-iris": "iris",
};

const currentId = (id: string): string => (Object.hasOwn(OLD_IDS, id) ? OLD_IDS[id]! : id);

/** A theme's id from what's stored, where stock also keeps its own three schemes. */
export const storedChoice = (held: string | null): string | null =>
  held === null || held === "system" || held === "light" || held === "dark"
    ? null
    : currentId(held);

export function storedHalves(held: unknown): IThemeHalves {
  if (!isRecord(held)) return {};
  return Object.fromEntries(
    (["light", "dark"] as const).flatMap((scheme) => {
      const id = held[scheme];
      return typeof id === "string" ? [[scheme, currentId(id)]] : [];
    }),
  );
}

const COLOR_ROLES: ReadonlySet<string> = new Set(THEME_COLOR_ROLES);

function knownColors(
  value: Readonly<Record<string, unknown>>,
): Partial<Record<ThemeColorRole, string>> {
  const colors: Partial<Record<ThemeColorRole, string>> = {};
  for (const [role, color] of Object.entries(value)) {
    const canonical = toCanonicalThemeColor(color);
    if (COLOR_ROLES.has(role) && canonical) colors[role as ThemeColorRole] = canonical;
  }
  return colors;
}

const storedColors = (value: unknown, scheme: IColorScheme): ThemeColors | null =>
  isRecord(value) ? { ...getDefaultThemeColors(scheme), ...knownColors(value) } : null;

function parseStoredTheme(value: unknown): ThemeDefinition | null {
  if (!isRecord(value)) return null;
  if (!isThemeId(value.id) || RESERVED_THEME_IDS.has(value.id)) return null;
  if (!isThemeLabel(value.label) || !isThemeAppearance(value.appearance)) return null;
  const colors = storedColors(value.colors, value.appearance);
  if (!colors) return null;
  const variants: Partial<Record<IColorScheme, ThemeColors>> = {};
  if (value.variants !== undefined) {
    if (!isRecord(value.variants)) return null;
    for (const [scheme, held] of Object.entries(value.variants)) {
      if (!isThemeAppearance(scheme)) return null;
      if (scheme === value.appearance) continue;
      const parsed = storedColors(held, scheme);
      if (!parsed) return null;
      variants[scheme] = parsed;
    }
  }
  const collection = parseThemeCollection(value.collection);
  const syntax = parseThemeSyntax(value.syntax);
  return {
    id: value.id,
    label: value.label.trim(),
    appearance: value.appearance,
    colors,
    ...(Object.keys(variants).length > 0 ? { variants } : {}),
    ...(syntax ? { syntax } : {}),
    ...(collection ? { collection } : {}),
    ...(value.managed === true ? { managed: true } : {}),
    ...(isThemeCss(value.css) && value.css.length > 0 ? { css: value.css } : {}),
  };
}

/** The themes in a saved library this client can draw. */
export function savedThemes(stored: readonly unknown[] | null): ThemeDefinition[] {
  const themes = new Map<string, ThemeDefinition>();
  for (const value of stored ?? []) {
    const theme = parseStoredTheme(value);
    if (theme && !themes.has(theme.id)) themes.set(theme.id, theme);
  }
  return [...themes.values()];
}

function publishedColors(
  theme: EnvironmentTheme,
  scheme: IColorScheme,
  colors: Readonly<Record<string, string>> | undefined,
): ThemeColors {
  // The generator follows its seed canvas, so a dark theme's seeds would make an unreadable
  // light variant.
  const base =
    scheme === theme.appearance && theme.canvas !== undefined && theme.accent !== undefined
      ? createVividThemeColors(scheme, theme.canvas, theme.accent)
      : getDefaultThemeColors(scheme);
  return { ...base, ...knownColors(colors ?? {}) };
}

function publishedTheme(theme: EnvironmentTheme): ThemeDefinition {
  const other = theme.appearance === "dark" ? "light" : "dark";
  const variant = theme.variants?.[other];
  const seeded = theme.canvas !== undefined && theme.accent !== undefined;
  return {
    id: theme.id,
    label: theme.name,
    appearance: theme.appearance,
    colors: publishedColors(theme, theme.appearance, theme.colors),
    ...(variant === undefined
      ? {}
      : { variants: { [other]: publishedColors(theme, other, variant) } }),
    ...(seeded && theme.colors === undefined && theme.variants === undefined
      ? { managed: true }
      : {}),
    ...(theme.css ? { css: theme.css } : {}),
  };
}

/** The server's themes this client can draw, without those that would take a built-in's id. */
export const publishedThemes = (themes: readonly EnvironmentTheme[]): ThemeDefinition[] =>
  themes
    .filter((theme) => {
      if (isReservedThemeId(theme.id)) return false;
      if (theme.canvas !== undefined && theme.accent !== undefined) return true;
      const other = theme.appearance === "dark" ? "light" : "dark";
      return [theme.colors, theme.variants?.[other]].some(
        (colors) => colors !== undefined && Object.keys(knownColors(colors)).length > 0,
      );
    })
    .map(publishedTheme);

/** Every theme that can be chosen, by id. A saved one wins over the server's of the same id. */
export function themesById(
  themes: Pick<IThemes, "Saved" | "Published">,
): Map<string, ThemeDefinition> {
  const byId = new Map<string, ThemeDefinition>();
  for (const theme of [...BUILT_IN_THEMES, ...themes.Saved, ...themes.Published])
    if (!byId.has(theme.id)) byId.set(theme.id, theme);
  return byId;
}

/** The theme each scheme uses, or null for this client's own colors. */
export function themeForScheme(
  themes: IThemes,
  byId: ReadonlyMap<string, ThemeDefinition>,
  scheme: IColorScheme,
): ThemeDefinition | null {
  const half = byId.get(themes.Halves[scheme] ?? "");
  if (half && getThemeColorsForMode(half, scheme) !== null) return half;
  return byId.get(themes.Chosen ?? "") ?? null;
}

/** What to paint. A theme with one appearance keeps it, whatever the mode asks for. */
export const appliedTheme = (
  themes: IThemes,
  mode: IAppearanceMode,
  systemIsDark: boolean,
): IAppliedTheme =>
  themes.Draft === null
    ? chosenTheme(themes, mode, systemIsDark)
    : draftTheme(themes.Draft, themes.Saved);

function chosenTheme(themes: IThemes, mode: IAppearanceMode, systemIsDark: boolean): IAppliedTheme {
  const wanted = resolveScheme(mode, systemIsDark);
  const theme = themeForScheme(themes, themesById(themes), wanted);
  if (theme === null) return { Id: null, Scheme: wanted, Colors: null, Css: null, Syntax: null };
  const colors = getThemeColorsForMode(theme, wanted);
  const scheme = colors === null ? theme.appearance : wanted;
  return {
    Id: theme.id,
    Scheme: scheme,
    Colors: colors ?? theme.colors,
    Css: theme.css ?? null,
    Syntax: theme.syntax?.[scheme] ?? null,
  };
}

/** The browser bar's color, as hex because `theme-color` doesn't take oklch everywhere. */
export const chromeColor = (theme: IAppliedTheme): string =>
  (theme.Colors && themeColorToHex(theme.Colors.chrome)) ?? SCHEME_BACKGROUND[theme.Scheme];

/** What the next load paints before the app runs, or null when no theme is in use. */
export function bootTheme(themes: IThemes): IBootTheme | null {
  const light = chosenTheme(themes, "light", false);
  const dark = chosenTheme(themes, "dark", true);
  if (light.Id === null && dark.Id === null) return null;
  return {
    light: { Scheme: light.Scheme, Color: chromeColor(light) },
    dark: { Scheme: dark.Scheme, Color: chromeColor(dark) },
  };
}

const LINK_VARIABLES = {
  "--thread-link": "thread",
  "--file-link": "mention",
  "--comment-link": "review-comment",
  "--terminal-link": "terminal",
  "--element-link": "element",
  "--machine-link": "environment",
  "--pr-closed-link": "pr-closed",
  "--skill-link": "skill",
  "--model-link": "model",
} as const satisfies Record<string, keyof typeof CONTEXT_CHIP_ACCENTS>;

const LINK_CONTRAST = 5;

// Follows contextChipVariables, for the link colors this client has.
function linkVariables(colors: ThemeColors): Record<keyof typeof LINK_VARIABLES, string | null> {
  const parsedCanvas = parseThemeColor(colors.canvas);
  const canvas = parsedCanvas ? themeOklchToRgb(parsedCanvas.color, false) : THEME_WHITE_FOREGROUND;
  const onCanvas = (value: string) => {
    const parsed = parseThemeColor(value);
    return parsed
      ? mixThemeRgbColors(canvas, themeOklchToRgb(parsed.color, false), parsed.alpha)
      : canvas;
  };
  const isDark = (value: string) => themeRelativeLuminance(onCanvas(value)) < 0.179;
  const surfaces = [canvas, onCanvas(colors.surface), onCanvas(colors.surfaceRaised)];
  if (isDark(colors.messageSurface) === isDark(colors.canvas))
    surfaces.push(onCanvas(colors.messageSurface));
  const least = (color: typeof canvas) =>
    Math.min(...surfaces.map((surface) => themeContrastRatio(color, surface)));
  const black = least(THEME_BLACK_FOREGROUND);
  const white = least(THEME_WHITE_FOREGROUND);
  const contrast = Math.min(LINK_CONTRAST, Math.max(black, white));
  return Object.fromEntries(
    Object.entries(LINK_VARIABLES).map(([variable, kind]) => {
      const accent = parseThemeColor(CONTEXT_CHIP_ACCENTS[kind]);
      if (!accent) return [variable, null];
      const solved = solveOklchLightness(
        accent.color,
        surfaces,
        contrast,
        black >= white ? "darker" : "lighter",
      );
      return [variable, themeRgbToHexColor(themeOklchToRgb(solved))];
    }),
  ) as Record<keyof typeof LINK_VARIABLES, string | null>;
}

/** The CSS variables a theme sets, each null where this client's own colors apply. */
export function themeVariables(colors: ThemeColors | null): Record<string, string | null> {
  const palette = Object.fromEntries(
    THEME_COLOR_ROLES.map((role) => [APP_THEME_VARIABLES[role], colors?.[role] ?? null]),
  );
  const links = colors
    ? linkVariables(colors)
    : Object.fromEntries(Object.keys(LINK_VARIABLES).map((variable) => [variable, null]));
  return { ...palette, ...links };
}

/** The scheme a theme is limited to, or null when it has both. */
export function onlyScheme(theme: ThemeDefinition): IColorScheme | null {
  const modes = getThemeModes(theme);
  return modes.length === 1 ? modes[0]! : null;
}

export interface IThemeGroup {
  Id: string;
  Themes: ThemeDefinition[];
}

/** The library a card at a time: a theme on its own, or the themes one extension brought. */
export function groupThemes(themes: readonly ThemeDefinition[]): IThemeGroup[] {
  const groups = new Map<string, IThemeGroup>();
  for (const theme of themes) {
    const id = theme.collection ? `collection:${theme.collection.id}` : `theme:${theme.id}`;
    const group = groups.get(id);
    if (group) group.Themes.push(theme);
    else groups.set(id, { Id: id, Themes: [theme] });
  }
  return [...groups.values()];
}

// Follows collectionVariantLabels in apps/web/src/components/settings/ThemeSettings.tsx.
/** Each theme's name without the words the whole group starts with. */
export function variantLabels(themes: readonly ThemeDefinition[]): string[] {
  const words = themes.map((theme) => theme.label.trim().split(/\s+/));
  const first = words[0] ?? [];
  const shared = first.findIndex((word, index) =>
    words.some((label) => label[index]?.toLocaleLowerCase() !== word.toLocaleLowerCase()),
  );
  const prefix = Math.max(0, shared === -1 ? first.length - 1 : shared);
  return themes.map((theme, index) => words[index]!.slice(prefix).join(" ").trim() || theme.label);
}

export type ILibraryEdit =
  | { Stored: readonly unknown[]; Error: null }
  | { Stored: null; Error: string };

const refused = (error: string): ILibraryEdit => ({ Stored: null, Error: error });
export const UNREADABLE_LIBRARY = "Your saved themes couldn’t be read, so nothing was changed.";

const hasId = (value: unknown, id: string): boolean => isRecord(value) && value.id === id;
const inCollection = (value: unknown, id: string): boolean =>
  isRecord(value) && isRecord(value.collection) && value.collection.id === id;

const isTaken = (stored: readonly unknown[], id: string): boolean =>
  RESERVED_THEME_IDS.has(id) ||
  BUILT_IN_THEMES.some((theme) => theme.id === id) ||
  stored.some((value) => hasId(value, id));

export function addTheme(stored: readonly unknown[] | null, theme: ThemeDefinition): ILibraryEdit {
  if (stored === null) return refused(UNREADABLE_LIBRARY);
  if (isTaken(stored, theme.id))
    return refused(`A theme named “${theme.label}” is already installed.`);
  return { Stored: [...stored, canonicalizeThemeDefinition(theme)], Error: null };
}

export function replaceTheme(
  stored: readonly unknown[] | null,
  theme: ThemeDefinition,
): ILibraryEdit {
  if (stored === null) return refused(UNREADABLE_LIBRARY);
  if (!stored.some((value) => hasId(value, theme.id)))
    return refused(`The theme “${theme.label}” is not installed.`);
  const canonical = canonicalizeThemeDefinition(theme);
  return { Stored: stored.map((v) => (hasId(v, theme.id) ? canonical : v)), Error: null };
}

/** Puts a collection's themes in place of the ones it had. */
export function replaceCollection(
  stored: readonly unknown[] | null,
  collectionId: string,
  themes: readonly ThemeDefinition[],
  expected: readonly ThemeDefinition[],
): ILibraryEdit {
  if (stored === null) return refused(UNREADABLE_LIBRARY);
  if (themes.length === 0) return refused("A theme collection cannot be empty.");
  const current = savedThemes(stored).filter((theme) => theme.collection?.id === collectionId);
  if (JSON.stringify(current) !== JSON.stringify(expected))
    return refused("Your installed themes changed while this package was downloading. Try again.");
  const parsed = themes.map(parseStoredTheme);
  const valid = parsed.filter((theme) => theme?.collection?.id === collectionId);
  if (
    valid.length !== themes.length ||
    new Set(themes.map((theme) => theme.id)).size !== themes.length
  )
    return refused("That theme collection is invalid.");
  const others = stored.filter((value) => !inCollection(value, collectionId));
  const taken = themes.find((theme) => isTaken(others, theme.id));
  if (taken) return refused(`A theme named “${taken.label}” is already installed.`);
  const first = stored.findIndex((value) => inCollection(value, collectionId));
  const at =
    first === -1
      ? others.length
      : stored.slice(0, first).filter((value) => !inCollection(value, collectionId)).length;
  return { Stored: [...others.slice(0, at), ...valid, ...others.slice(at)], Error: null };
}

export function dropThemes(
  stored: readonly unknown[] | null,
  ids: ReadonlySet<string>,
): ILibraryEdit {
  if (stored === null) return refused(UNREADABLE_LIBRARY);
  return {
    Stored: stored.filter((v) => !(isRecord(v) && typeof v.id === "string" && ids.has(v.id))),
    Error: null,
  };
}

/** A theme as the JSON file stock and this client both import. */
export function themeFileText(theme: ThemeDefinition): string {
  const held = canonicalizeThemeDefinition(theme);
  const file = {
    version: THEME_FILE_VERSION,
    id: held.id,
    name: held.label,
    appearance: held.appearance,
    colors: held.colors,
    ...(held.variants ? { variants: held.variants } : {}),
    ...(held.collection ? { collection: held.collection } : {}),
    ...(held.managed ? { managed: true } : {}),
    ...(held.css ? { css: held.css } : {}),
    ...(held.syntax ? { syntax: held.syntax } : {}),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export type IThemeChoice = Pick<IThemes, "Chosen" | "Halves">;

/** Uses one theme's half for a scheme, or this client's own colors when `id` is null. */
export function chooseHalf(
  themes: IThemeChoice,
  scheme: IColorScheme,
  id: string | null,
): IThemeChoice {
  const other = scheme === "light" ? "dark" : "light";
  // With a theme behind both halves, freeing one means keeping it as the other's own choice.
  if (id === null && themes.Chosen !== null)
    return { Chosen: null, Halves: { [other]: themes.Halves[other] ?? themes.Chosen } };
  const { [scheme]: _held, ...rest } = themes.Halves;
  return { Chosen: themes.Chosen, Halves: id === null ? rest : { ...rest, [scheme]: id } };
}

/** What stays chosen once some themes are gone. */
export function choiceWithout(themes: IThemeChoice, ids: ReadonlySet<string>): IThemeChoice {
  const kept = Object.fromEntries(
    Object.entries(themes.Halves).filter(([, id]) => id !== undefined && !ids.has(id)),
  );
  return {
    Chosen: themes.Chosen !== null && ids.has(themes.Chosen) ? null : themes.Chosen,
    Halves: kept,
  };
}
