// Follows createThemeSearch in apps/web/src/components/settings/ThemeSearchSection.tsx.
import type { OpenVsxThemeExtension, OpenVsxThemeSort } from "@t3tools/shared/openVsxThemes";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { downloadThemesEffect, searchThemesEffect } from "./Infrastructure/openVsx";
import { ServerError } from "./Infrastructure/serverError";

const DEBOUNCE_MS = 350;

/** The open Add a theme dialog's search, which goes when the dialog closes. */
export interface IThemeSearch extends Entity<IThemeSearch> {
  /** Null until a search answers. */
  Results: OpenVsxThemeExtension[] | null;
  /** The search `Results` answer. */
  Shown: IThemeQuery | null;
  Error: string | null;
  /** The extension being downloaded. */
  Installing: string | null;
}

export interface IThemeQuery {
  Text: string;
  Sort: OpenVsxThemeSort;
}

export const NO_THEME_SEARCH: Omit<IThemeSearch, "$Id"> = {
  Results: null,
  Shown: null,
  Error: null,
  Installing: null,
};

/** `now` for a pressed Enter, which also searches again for what's already shown. */
export const searchThemes = action(
  function* searchThemes(draft: IThemeSearch, query: IThemeQuery, now: boolean): OpenGenerator {
    // A download holds the search back; the dialog searches again if that fails.
    if (draft.Installing !== null) return;
    const text = query.Text.trim();
    if (text === "") {
      draft.Results = null;
      draft.Shown = null;
      draft.Error = null;
      return;
    }
    if (!now) {
      if (draft.Shown?.Text === text && draft.Shown.Sort === query.Sort) return;
      yield* open(delay(DEBOUNCE_MS));
      if (draft.Installing !== null) return;
    }
    draft.Error = null;
    const [failure, results] = yield* attempt(
      open(searchThemesEffect({ Query: text, Sort: query.Sort })),
      ServerError,
    );
    draft.Results = failure ? null : results;
    draft.Shown = failure ? null : { Text: text, Sort: query.Sort };
    if (failure) draft.Error = failure.message;
  },
  { whileRunning: "restart" },
);

/** Downloads an extension and answers with its themes, or null with the reason in `Error`. */
export const downloadThemes = action(
  function* downloadThemes(
    draft: IThemeSearch,
    extension: OpenVsxThemeExtension,
  ): OpenGenerator<readonly ThemeDefinition[] | null> {
    draft.Error = null;
    draft.Installing = extension.id;
    const [failure, themes] = yield* attempt(
      open(downloadThemesEffect({ Extension: extension })),
      ServerError,
    );
    draft.Installing = null;
    if (failure) draft.Error = failure.message;
    return failure ? null : themes;
  },
  { whileRunning: "ignore" },
);

export default createProvider<IThemeSearch>("ThemeSearch", { component: true });
