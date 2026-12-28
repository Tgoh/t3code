import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { action, type ActionGenerator, handOff } from "treflex";

import type { IColorScheme } from "./colorScheme";
import type { IEnvironment } from "./Environment";
import {
  adoptedDefaultsEffect,
  storeAdoptedDefaultsEffect,
  storedLibraryEffect,
  storeLibraryEffect,
  storePublishedThemesEffect,
  storeThemeChoiceEffect,
  takeThemeResetEffect,
} from "./Infrastructure/themeStorage";
import { applyColorScheme, followThemeBackground, setAppearanceMode } from "./Preferences";
import {
  addTheme,
  choiceWithout,
  chooseHalf,
  dropThemes,
  type ILibraryEdit,
  type IThemeChoice,
  type IThemeHalves,
  onlyScheme,
  publishedThemes,
  replaceCollection,
  replaceTheme,
  savedThemes,
  themesById,
} from "./themes";

const NOT_SAVED = "This browser couldn’t save the theme. Try again.";

function* keepChoice(draft: IEnvironment, choice: IThemeChoice): ActionGenerator<boolean> {
  if (!(yield* storeThemeChoiceEffect({ Choice: choice }))) return false;
  Object.assign(draft.Local.Themes, choice);
  return true;
}

/** Uses a theme for both schemes, or this client's own colors for null. False if not saved. */
export const chooseTheme = action(function* chooseTheme(
  draft: IEnvironment,
  id: string | null,
): ActionGenerator<boolean> {
  const kept = yield* keepChoice(draft, { Chosen: id, Halves: {} });
  if (kept) yield* applyColorScheme(draft);
  return kept;
});

/** Uses a theme for each scheme named, and leaves the other as it is. False if not saved. */
export const chooseThemePair = action(function* chooseThemePair(
  draft: IEnvironment,
  pair: IThemeHalves,
): ActionGenerator<boolean> {
  const { Chosen, Halves } = draft.Local.Themes;
  const kept = yield* keepChoice(draft, { Chosen, Halves: { ...Halves, ...pair } });
  if (kept) yield* applyColorScheme(draft);
  return kept;
});

/** Uses a theme for one scheme only. False if not saved. */
export const chooseThemeHalf = action(function* chooseThemeHalf(
  draft: IEnvironment,
  scheme: IColorScheme,
  id: string | null,
): ActionGenerator<boolean> {
  const { Chosen, Halves } = draft.Local.Themes;
  const kept = yield* keepChoice(draft, chooseHalf({ Chosen, Halves: { ...Halves } }, scheme, id));
  if (kept) yield* applyColorScheme(draft);
  return kept;
});

/** Uses a theme wherever it can be: a theme with one appearance takes only that scheme. */
export const applyTheme = action(function* applyTheme(
  draft: IEnvironment,
  theme: ThemeDefinition,
): ActionGenerator<boolean> {
  const scheme = onlyScheme(theme);
  return yield* scheme === null
    ? chooseTheme(draft, theme.id)
    : chooseThemeHalf(draft, scheme, theme.id);
});

/** Saves an edited library, and answers with why it couldn't. */
export function* keepLibrary(
  draft: IEnvironment,
  edit: ILibraryEdit,
): ActionGenerator<string | null> {
  if (edit.Stored === null) return edit.Error;
  if (!(yield* storeLibraryEffect({ Stored: edit.Stored }))) return NOT_SAVED;
  draft.Local.Themes.Saved = savedThemes(edit.Stored);
  return null;
}

/** Adds a theme to the library, or answers with why it couldn't. */
export const installTheme = action(function* installTheme(
  draft: IEnvironment,
  theme: ThemeDefinition,
): ActionGenerator<string | null> {
  return yield* keepLibrary(draft, addTheme(yield* storedLibraryEffect(), theme));
});

/** Puts a theme in place of the saved one with its id, or answers with why it couldn't. */
export const updateTheme = action(function* updateTheme(
  draft: IEnvironment,
  theme: ThemeDefinition,
): ActionGenerator<string | null> {
  const failure = yield* keepLibrary(draft, replaceTheme(yield* storedLibraryEffect(), theme));
  if (failure === null) yield* applyColorScheme(draft);
  return failure;
});

/**
 * Puts a collection's themes in place of those it had, or answers with why it couldn't. It must
 * still hold `expected`, so a slow download can't undo an edit made meanwhile.
 */
export const installCollection = action(function* installCollection(
  draft: IEnvironment,
  collectionId: string,
  themes: readonly ThemeDefinition[],
  expected: readonly ThemeDefinition[],
): ActionGenerator<string | null> {
  const stored = yield* storedLibraryEffect();
  const edit = replaceCollection(stored, collectionId, themes, expected);
  const failure = yield* keepLibrary(draft, edit);
  if (failure === null) yield* applyColorScheme(draft);
  return failure;
});

/** Deletes saved themes and stops using them, or answers with why it couldn't. */
export const removeThemes = action(function* removeThemes(
  draft: IEnvironment,
  ids: readonly string[],
): ActionGenerator<string | null> {
  const gone = new Set(ids);
  const failure = yield* keepLibrary(draft, dropThemes(yield* storedLibraryEffect(), gone));
  if (failure !== null) return failure;
  const { Chosen, Halves } = draft.Local.Themes;
  const kept = yield* keepChoice(draft, choiceWithout({ Chosen, Halves: { ...Halves } }, gone));
  yield* applyColorScheme(draft);
  return kept ? null : NOT_SAVED;
});

/** Takes the themes the server now publishes. */
export function* followPublishedThemes(draft: IEnvironment): ActionGenerator {
  const config = draft.Replica.Config;
  if (config === null) return;
  const published =
    config.environmentThemes ??
    (config.environment?.capabilities?.environmentThemes === true ? null : []);
  if (published === null) return;
  const themes = publishedThemes(JSON.parse(JSON.stringify(published)));
  if (JSON.stringify(themes) === JSON.stringify(draft.Local.Themes.Published)) {
    yield* followThemeBackground(draft);
    return;
  }
  draft.Local.Themes.Published = themes;
  yield* storePublishedThemesEffect({ Themes: themes });
  yield* handOff(applyColorScheme(draft));
}

// Follows adoptDefaults in apps/web/src/hooks/useDefaultTheme.ts.
/**
 * Takes what `t3 theme set` or an agent set, once per set: a choice made here afterwards stands, and
 * so does a reset from the address, over a theme set before it.
 */
export const followDefaultTheme = action(function* followDefaultTheme(
  draft: IEnvironment,
): ActionGenerator {
  const config = draft.Replica.Config;
  if (config === null) return;
  const { defaultTheme, defaultThemeSetAt, defaultAppearance, defaultAppearanceSetAt } =
    config.settings;
  const theme = setGeneration(defaultTheme, defaultThemeSetAt);
  const mode = defaultAppearance ? setGeneration(defaultAppearance, defaultAppearanceSetAt) : null;
  const reset = yield* takeThemeResetEffect();
  if (theme === null && mode === null) return;
  const { EnvironmentId } = draft;
  if (reset && theme !== null)
    yield* storeAdoptedDefaultsEffect({ EnvironmentId, Adopted: { Theme: theme } });
  const adopted = yield* adoptedDefaultsEffect({ EnvironmentId });
  if (defaultAppearance && mode !== null && mode !== adopted.Appearance) {
    yield* setAppearanceMode(draft, defaultAppearance);
    yield* storeAdoptedDefaultsEffect({ EnvironmentId, Adopted: { Appearance: mode } });
  }
  if (theme === null || theme === adopted.Theme) return;
  // An empty default with a set time is this client's own colors.
  const definition = defaultTheme ? themesById(draft.Local.Themes).get(defaultTheme) : null;
  // The theme it names may arrive later, in its own event.
  if (definition === undefined) return;
  if (!(yield* chooseTheme(draft, definition?.id ?? null))) return;
  const half = definition === null ? null : onlyScheme(definition);
  // Both are ISO times from one server, so they compare as text.
  if (half !== null && (!defaultAppearance || defaultAppearanceSetAt < defaultThemeSetAt))
    yield* setAppearanceMode(draft, half);
  yield* storeAdoptedDefaultsEffect({ EnvironmentId, Adopted: { Theme: theme } });
});

/**
 * Names one setting of a default, so setting the same value again counts; null if never set. An
 * older server leaves both out.
 */
const setGeneration = (value: string | undefined, setAt: string | undefined): string | null =>
  setAt ? `${value ?? ""}@${setAt}` : value || null;
