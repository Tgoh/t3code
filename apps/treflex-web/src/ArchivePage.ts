import { type IEntity, type IOpenGenerator, latest, open } from "treflex";
import { createEntityFeature } from "treflex-solid";

import { archivedShellEffect, type IWireArchivedShell } from "./Infrastructure/settings";
import { serverError } from "./Infrastructure/serverError";

/** The Archive page's read, which `showView` makes as the page opens and removes as it closes. */
export interface IArchivePage extends IEntity {
  EnvironmentId: string;
  Archived: IWireArchivedShell | null;
  /** The last read failed. */
  Failed: boolean;
}

export function getDefaultArchivePage(environmentId: string): Omit<IArchivePage, "$Id"> {
  return { EnvironmentId: environmentId, Archived: null, Failed: false };
}

// Follows ArchivedThreadsPanel in apps/web/src/components/settings/ArchivedThreadsPanel.tsx and
// createArchivedThreadSnapshotsAtomFamily in packages/client-runtime/src/state/archivedThreads.ts.
export function* loadArchived(draft: IArchivePage): IOpenGenerator {
  try {
    draft.Archived = yield* open(archivedShellEffect({ EnvironmentId: draft.EnvironmentId }));
    draft.Failed = false;
  } catch (error) {
    serverError(error);
    draft.Failed = true;
  }
}
latest(loadArchived);

export default createEntityFeature<IArchivePage>("ArchivePage")({}, {});
