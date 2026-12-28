// Follows ThemeEditorHost.tsx and themeEditorStore.ts in apps/web/src/components/settings.
import type { ThemeColorRole } from "@t3tools/shared/themePalettes";
import { action, type ActionGenerator, select } from "treflex";

import type { IColorScheme } from "./colorScheme";
import type { IEnvironment } from "./Environment";
import { storedLibraryEffect } from "./Infrastructure/themeStorage";
import { applyColorScheme, colorScheme } from "./Preferences";
import {
  advanceDraft,
  colorDraft,
  draftSave,
  type IDraftColors,
  type IThemeDraft,
  nameDraft,
  newThemeDraft,
} from "./themeDraft";
import { chooseTheme, keepLibrary } from "./ThemeLibrary";
import { addTheme, dropThemes, replaceTheme, themeForScheme, themesById } from "./themes";

const plain = <T>(held: T): T => JSON.parse(JSON.stringify(held)) as T;

/** Edits the open draft, if there is one, and paints it. */
function* change(
  draft: IEnvironment,
  edit: (held: IThemeDraft, themes: IEnvironment["Local"]["Themes"]) => IThemeDraft,
): ActionGenerator {
  const themes = plain(draft.Local.Themes);
  if (themes.Draft === null) return;
  draft.Local.Themes.Draft = edit(themes.Draft, themes);
  yield* applyColorScheme(draft);
}

/** What the editor opens on: a saved theme to edit, or a new one that starts as a copy. */
export interface IThemeEditorStart {
  EditingId?: string;
  SeedId?: string | null;
  Name?: string;
}

export const openThemeEditor = action(function* openThemeEditor(
  draft: IEnvironment,
  start: IThemeEditorStart,
): ActionGenerator {
  const themes = plain(draft.Local.Themes);
  const byId = themesById(themes);
  draft.Local.Themes.Draft = newThemeDraft({
    Session: (themes.Draft?.Session ?? 0) + 1,
    Editing: byId.get(start.EditingId ?? "") ?? null,
    Seed: byId.get(start.SeedId ?? "") ?? null,
    Name: start.Name ?? "",
    Scheme: yield* select(colorScheme, draft),
  });
  yield* applyColorScheme(draft);
});

/** Opens the editor on a copy of the theme in use. */
export const createTheme = action(function* createTheme(draft: IEnvironment): ActionGenerator {
  const themes = plain(draft.Local.Themes);
  const scheme = yield* select(colorScheme, draft);
  const used = themeForScheme(themes, themesById(themes), scheme);
  yield* openThemeEditor(draft, { SeedId: used?.id ?? null });
});

export const closeThemeEditor = action(function* closeThemeEditor(
  draft: IEnvironment,
): ActionGenerator {
  if (draft.Local.Themes.Draft === null) return;
  draft.Local.Themes.Draft = null;
  yield* applyColorScheme(draft);
});

export const toggleThemeEditor = action(function* toggleThemeEditor(
  draft: IEnvironment,
): ActionGenerator {
  yield* draft.Local.Themes.Draft === null ? createTheme(draft) : closeThemeEditor(draft);
});

export const nameThemeDraft = action(function* nameThemeDraft(
  draft: IEnvironment,
  name: string,
): ActionGenerator {
  yield* change(draft, (held, themes) => nameDraft(held, themes.Saved, name));
});

export const setThemeDraftScheme = action(function* setThemeDraftScheme(
  draft: IEnvironment,
  scheme: IColorScheme,
): ActionGenerator {
  yield* change(draft, (held) => ({ ...held, Scheme: scheme }));
});

export const colorThemeDraft = action(function* colorThemeDraft(
  draft: IEnvironment,
  role: ThemeColorRole,
  value: string,
): ActionGenerator {
  yield* change(draft, (held) => colorDraft(held, role, value));
});

/** Puts back the colors held from before an edit, with those that followed from it. */
export const restoreThemeDraft = action(function* restoreThemeDraft(
  draft: IEnvironment,
  colors: IDraftColors,
): ActionGenerator {
  yield* change(draft, (held) => ({ ...held, ...colors }));
});

export const advanceThemeDraft = action(function* advanceThemeDraft(
  draft: IEnvironment,
  advanced: boolean,
): ActionGenerator {
  yield* change(draft, (held) => advanceDraft(held, advanced));
});

export const setThemeDraftCss = action(function* setThemeDraftCss(
  draft: IEnvironment,
  css: string,
): ActionGenerator {
  yield* change(draft, (held) => ({ ...held, Css: css }));
});

const NOT_CHOSEN = "Theme saved, but it could not be made active. Try again.";

/** Saves the draft and closes the editor, or leaves it open with the reason. */
export const saveThemeDraft = action(function* saveThemeDraft(
  draft: IEnvironment,
): ActionGenerator {
  const themes = plain(draft.Local.Themes);
  if (themes.Draft === null) return;
  const failed = (error: string) => {
    draft.Local.Themes.Draft!.Error = error;
  };
  const save = draftSave(themes.Draft, themes.Saved);
  if ("Refused" in save) return failed(save.Refused);
  const before = yield* storedLibraryEffect();
  const edit =
    save.Kind === "added" ? addTheme(before, save.Theme) : replaceTheme(before, save.Theme);
  const failure = yield* keepLibrary(
    draft,
    edit.Stored === null || save.Retires === null
      ? edit
      : dropThemes(edit.Stored, new Set([save.Retires])),
  );
  if (failure !== null) return failed(failure);
  if (save.Kind !== "edited" && !(yield* chooseTheme(draft, save.Theme.id))) {
    yield* keepLibrary(draft, { Stored: before!, Error: null });
    return failed(NOT_CHOSEN);
  }
  yield* closeThemeEditor(draft);
});
