import type { OpenVsxThemeExtension, OpenVsxThemeSort } from "@t3tools/shared/openVsxThemes";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { defineEffect, type Effect, implementation } from "treflex";

import { errorText } from "../errorText";
import { serverFailure } from "./serverError";

interface ISearchThemesEffect extends Effect {
  $Type: "searchThemes";
  Query: string;
  Sort: OpenVsxThemeSort;
}

interface IDownloadThemesEffect extends Effect {
  $Type: "downloadThemes";
  Extension: OpenVsxThemeExtension;
}

/** Asks Open VSX, a public registry of editor extensions, for color themes. */
export const searchThemesEffect = defineEffect<ISearchThemesEffect, OpenVsxThemeExtension[]>(
  "searchThemes",
);

/** Downloads an extension from Open VSX and reads its color themes. */
export const downloadThemesEffect = defineEffect<IDownloadThemesEffect, readonly ThemeDefinition[]>(
  "downloadThemes",
);

/** The registry client, whose failures all carry text a user can read. */
async function askRegistry<T>(
  ask: (client: typeof import("@t3tools/shared/openVsxThemes")) => Promise<T>,
): Promise<T> {
  // Loaded on demand, because it brings the unzipping code.
  const client = await import("@t3tools/shared/openVsxThemes");
  try {
    return await ask(client);
  } catch (error) {
    throw serverFailure(errorText(error), { cause: error });
  }
}

const cancellable = (signal: AbortSignal | undefined) => (signal ? { signal } : {});

export const searchThemesImpl = implementation(searchThemesEffect, (effect, action) =>
  askRegistry((client) =>
    client.searchOpenVsxThemes(effect.Query, {
      sortBy: effect.Sort,
      ...cancellable(action?.signal),
    }),
  ),
);

export const downloadThemesImpl = implementation(downloadThemesEffect, (effect, action) =>
  askRegistry((client) => client.importOpenVsxThemeExtension(effect.Extension, action?.signal)),
);
