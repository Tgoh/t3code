import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider } from "treflex-solid";

import { browseFoldersEffect, type IFolderListing } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";

/** The folder a picker is listing. */
export interface IFolderPicker extends Entity<IFolderPicker> {
  Path: string | null;
  Listing: IFolderListing | null;
  Error: string | null;
}

export const emptyFolderPicker = (): Omit<IFolderPicker, "$Id"> => ({
  Path: null,
  Listing: null,
  Error: null,
});

const FolderPicker = createProvider<IFolderPicker>("FolderPicker", { component: true });
export default FolderPicker;

export const browse = action(
  function* browse(
    draft: IFolderPicker,
    environmentId: string,
    path: string,
    cwd: string | null,
  ): ActionGenerator {
    draft.Path = path;
    draft.Listing = null;
    draft.Error = null;
    const [failure, listing] = yield* attempt(
      browseFoldersEffect({ EnvironmentId: environmentId, PartialPath: path, Cwd: cwd }),
      ServerError,
    );
    if (failure) draft.Error = failure.message;
    else draft.Listing = listing;
  },
  { whileRunning: "restart" },
);
