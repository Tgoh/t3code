import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { action, type ActionGenerator, handOff } from "treflex";

import type { IColorScheme } from "./colorScheme";
import type { IEnvironment } from "./Environment";
import {
  storedLibraryEffect,
  storeLibraryEffect,
  storePublishedThemesEffect,
  storeThemeChoiceEffect,
} from "./Infrastructure/themeStorage";
import { applyColorScheme } from "./Preferences";
import {
  addTheme,
  choiceWithout,
  chooseHalf,
  dropThemes,
  type ILibraryEdit,
  type IThemeChoice,
  publishedThemes,
  replaceCollection,
  replaceTheme,
  savedThemes,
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

/** Saves an edited library, and answers with why it couldn't. */
function* keepLibrary(draft: IEnvironment, edit: ILibraryEdit): ActionGenerator<string | null> {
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

/** Puts a collection's themes in place of those it had, or answers with why it couldn't. */
export const installCollection = action(function* installCollection(
  draft: IEnvironment,
  collectionId: string,
  themes: readonly ThemeDefinition[],
): ActionGenerator<string | null> {
  const edit = replaceCollection(yield* storedLibraryEffect(), collectionId, themes);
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
  if (JSON.stringify(themes) === JSON.stringify(draft.Local.Themes.Published)) return;
  draft.Local.Themes.Published = themes;
  yield* storePublishedThemesEffect({ Themes: themes });
  yield* handOff(applyColorScheme(draft));
}
