// Follows the draft logic in apps/web/src/components/settings/ThemeEditorPanel.tsx.
import {
  createVividThemeColors,
  getStandardThemeColors,
  isThemeColor,
  updateThemeColorFamily,
} from "@t3tools/shared/themeColors";
import {
  getThemeColorsForMode,
  getThemeModes,
  parseThemeFile,
  THEME_FILE_VERSION,
  themeIdFromName,
} from "@t3tools/shared/themeFile";
import type { ThemeColorRole, ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

import type { IColorScheme } from "./colorScheme";
import { errorText } from "./errorText";
import type { IAppliedTheme } from "./themes";

type IByScheme<T> = Record<IColorScheme, T>;

/** What an undone color edit puts back. */
export interface IDraftColors {
  /** Always real colors; what was typed and isn't one is in `Invalid`. */
  Colors: IByScheme<ThemeColors>;
  Invalid: IByScheme<Partial<Record<ThemeColorRole, string>>>;
  /** Whether a scheme's two guided colors were edited, so saving derives the rest again. */
  Retouched: IByScheme<boolean>;
  /** Whether leaving the advanced colors derives them all from the two guided ones. */
  Regenerates: boolean;
}

export interface IThemeDraft extends IDraftColors {
  /** Tells one opening of the editor from the next. */
  Session: number;
  /** The saved theme being edited, or null for a new one. */
  Editing: ThemeDefinition | null;
  /** What a new theme starts as a copy of. */
  Seed: ThemeDefinition | null;
  Name: string;
  Scheme: IColorScheme;
  Advanced: boolean;
  Css: string;
  Error: string | null;
}

/** The colors the guided editor offers; the rest derive from them. */
export const GUIDED_ROLES: readonly ThemeColorRole[] = ["canvas", "accent"];

const PREVIEW_ID = "__preview";

const otherScheme = (scheme: IColorScheme): IColorScheme => (scheme === "light" ? "dark" : "light");

const sourceOf = (draft: IThemeDraft) => draft.Editing ?? draft.Seed;

export function newThemeDraft(options: {
  Session: number;
  Editing: ThemeDefinition | null;
  Seed: ThemeDefinition | null;
  Name: string;
  Scheme: IColorScheme;
}): IThemeDraft {
  const source = options.Editing ?? options.Seed;
  const handTuned = source !== null && source.managed !== true;
  const colorsFor = (scheme: IColorScheme) => ({
    ...((source && getThemeColorsForMode(source, scheme)) ?? getStandardThemeColors(scheme)),
  });
  return {
    ...options,
    Name: options.Editing?.label ?? options.Name,
    Scheme:
      source !== null && getThemeColorsForMode(source, options.Scheme) === null
        ? source.appearance
        : options.Scheme,
    Advanced: handTuned,
    Colors: { light: colorsFor("light"), dark: colorsFor("dark") },
    Invalid: { light: {}, dark: {} },
    Retouched: { light: false, dark: false },
    Regenerates: handTuned,
    Css: source?.css ?? "",
    Error: null,
  };
}

const plainName = (name: string) => name.trim().normalize("NFC").toLowerCase();

/** The other saved theme with the draft's name, which saving adds the draft to. */
export function mergeTarget(
  draft: IThemeDraft,
  saved: readonly ThemeDefinition[],
): ThemeDefinition | null {
  const name = plainName(draft.Name);
  if (name === "") return null;
  const id = themeIdFromName(draft.Name);
  return (
    saved.find(
      (theme) =>
        theme.id !== draft.Editing?.id && (theme.id === id || plainName(theme.label) === name),
    ) ?? null
  );
}

/** Why the draft can't switch to a scheme, or null when it can. */
export function schemeLock(
  draft: IThemeDraft,
  saved: readonly ThemeDefinition[],
  scheme: IColorScheme,
): string | null {
  if (draft.Editing !== null)
    return getThemeModes(draft.Editing).includes(scheme)
      ? null
      : `“${draft.Editing.label}” has no ${scheme} palette. Create a theme with the same name to add one.`;
  const target = mergeTarget(draft, saved);
  return target !== null && getThemeModes(target).includes(scheme)
    ? `“${target.label}” already has a ${scheme} palette.`
    : null;
}

/** Renames the draft, and moves it to the scheme the theme of that name still lacks. */
export function nameDraft(
  draft: IThemeDraft,
  saved: readonly ThemeDefinition[],
  name: string,
): IThemeDraft {
  const next = { ...draft, Name: name, Error: null };
  const other = otherScheme(draft.Scheme);
  return schemeLock(next, saved, draft.Scheme) !== null && schemeLock(next, saved, other) === null
    ? { ...next, Scheme: other }
    : next;
}

function guidedColors(scheme: IColorScheme, colors: ThemeColors): ThemeColors {
  return createVividThemeColors(scheme, colors.canvas, colors.accent);
}

/** Sets one of the scheme's colors, and those that follow from it. */
export function colorDraft(draft: IThemeDraft, role: ThemeColorRole, value: string): IThemeDraft {
  const scheme = draft.Scheme;
  if (!isThemeColor(value))
    return {
      ...draft,
      Invalid: { ...draft.Invalid, [scheme]: { ...draft.Invalid[scheme], [role]: value } },
      Regenerates: draft.Regenerates || draft.Advanced,
    };
  const { [role]: _fixed, ...invalid } = draft.Invalid[scheme];
  const held = draft.Colors[scheme];
  const colors = draft.Advanced
    ? updateThemeColorFamily(scheme, held, role, value)
    : guidedColors(scheme, { ...held, [role]: value });
  return {
    ...draft,
    Colors: { ...draft.Colors, [scheme]: colors },
    Invalid: { ...draft.Invalid, [scheme]: invalid },
    Retouched: draft.Advanced ? draft.Retouched : { ...draft.Retouched, [scheme]: true },
    Regenerates: draft.Regenerates || draft.Advanced,
  };
}

/** Leaving the advanced colors derives them again, where they were set by hand. */
export function advanceDraft(draft: IThemeDraft, advanced: boolean): IThemeDraft {
  if (advanced || !draft.Regenerates) return { ...draft, Advanced: advanced };
  const schemes =
    draft.Editing !== null && getThemeModes(draft.Editing).length > 1
      ? (["light", "dark"] as const)
      : [draft.Scheme];
  const forSchemes = <T>(value: (scheme: IColorScheme) => T) =>
    Object.fromEntries(schemes.map((scheme) => [scheme, value(scheme)]));
  return {
    ...draft,
    Advanced: false,
    Colors: {
      ...draft.Colors,
      ...forSchemes((scheme) => guidedColors(scheme, draft.Colors[scheme])),
    },
    Invalid: { ...draft.Invalid, ...forSchemes(() => ({})) },
    Retouched: { ...draft.Retouched, ...forSchemes(() => true) },
    Regenerates: false,
  };
}

// A theme the draft joins keeps its own CSS when the draft has none.
const cssOf = (draft: IThemeDraft, saved: readonly ThemeDefinition[]) =>
  draft.Css.trim() ? draft.Css : (mergeTarget(draft, saved)?.css ?? "");

/** What the page paints while the editor is open. */
export function draftTheme(draft: IThemeDraft, saved: readonly ThemeDefinition[]): IAppliedTheme {
  const source = sourceOf(draft);
  return {
    Id: PREVIEW_ID,
    Scheme: draft.Scheme,
    Colors: draft.Colors[draft.Scheme],
    Css: cssOf(draft, saved) || null,
    Syntax:
      (source && getThemeColorsForMode(source, draft.Scheme) && source.syntax?.[draft.Scheme]) ??
      null,
  };
}

export type IDraftSave =
  | { Theme: ThemeDefinition; Kind: "added" | "edited" | "merged"; Retires: string | null }
  | { Refused: string };

/** The theme the draft saves as, or why it can't be saved. */
export function draftSave(draft: IThemeDraft, saved: readonly ThemeDefinition[]): IDraftSave {
  if (!draft.Name.trim()) return { Refused: "Name your theme first." };
  const target = mergeTarget(draft, saved);
  if (target?.css && draft.Css.trim() && target.css !== draft.Css)
    return {
      Refused: `“${target.label}” has different custom CSS. Use the same CSS or pick another name.`,
    };
  const editing = draft.Editing;
  const source = sourceOf(draft);
  const colorsOf = (scheme: IColorScheme) => ({
    ...(!draft.Advanced && draft.Retouched[scheme]
      ? guidedColors(scheme, draft.Colors[scheme])
      : draft.Colors[scheme]),
    ...draft.Invalid[scheme],
  });
  const css = cssOf(draft, saved);
  const file = (fields: Record<string, unknown>) => ({
    ...parseThemeFile({
      version: THEME_FILE_VERSION,
      ...(css ? { css } : {}),
      ...fields,
    }),
  });
  try {
    if (target !== null) {
      const schemes = editing === null ? [draft.Scheme] : getThemeModes(editing);
      const taken = schemes.find((scheme) => getThemeModes(target).includes(scheme));
      if (taken !== undefined)
        return {
          Refused:
            editing === null
              ? `“${target.label}” already has light and dark palettes. Pick another name.`
              : `“${target.label}” already has a ${taken} palette. Pick another name.`,
        };
      const added = <T>(value: (scheme: IColorScheme) => T) =>
        Object.fromEntries(schemes.map((scheme) => [scheme, value(scheme)]));
      const theme = file({
        id: target.id,
        name: target.label,
        appearance: target.appearance,
        colors: target.colors,
        variants: { ...target.variants, ...added(colorsOf) },
        ...(target.managed === true && !draft.Advanced ? { managed: true } : {}),
        syntax: { ...target.syntax, ...added((scheme) => source?.syntax?.[scheme]) },
      });
      return {
        Theme: { ...theme, ...(target.collection ? { collection: target.collection } : {}) },
        Kind: "merged",
        Retires: editing?.id ?? null,
      };
    }
    const base = editing?.appearance ?? draft.Scheme;
    const other = otherScheme(base);
    const theme = file({
      ...(editing === null ? {} : { id: editing.id }),
      name: draft.Name,
      appearance: base,
      colors: colorsOf(base),
      ...(editing !== null && getThemeModes(editing).length > 1
        ? { variants: { [other]: colorsOf(other) } }
        : {}),
      ...(draft.Advanced ? {} : { managed: true }),
      syntax: editing === null ? { [base]: source?.syntax?.[base] } : editing.syntax,
    });
    return {
      Theme: { ...theme, ...(editing?.collection ? { collection: editing.collection } : {}) },
      Kind: editing === null ? "added" : "edited",
      Retires: null,
    };
  } catch (error) {
    return { Refused: errorText(error) };
  }
}
