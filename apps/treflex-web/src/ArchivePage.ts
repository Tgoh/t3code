import { attempt, type Entity, type OpenGenerator, open, action } from "treflex";
import { createProvider } from "treflex-solid";

import { archivedShellEffect, type IWireArchivedShell } from "./Infrastructure/settings";
import { ServerError } from "./Infrastructure/serverError";

/** The Archive page's read, which `showView` makes as the page opens and removes as it closes. */
export interface IArchivePage extends Entity<IArchivePage> {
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
export const loadArchived = action(
  function* loadArchived(draft: IArchivePage): OpenGenerator {
    const [failure, archived] = yield* attempt(
      open(archivedShellEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (!failure) draft.Archived = archived;
    draft.Failed = failure !== null;
  },
  { whileRunning: "restart" },
);

export default createProvider<IArchivePage>("ArchivePage");
