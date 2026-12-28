import { PROVIDER_WORKSPACE_SNAPSHOT_TTL_MS } from "@t3tools/contracts";
import { type ActionGenerator, action, attempt, type Entity } from "treflex";

import { type IFolderCatalog, scanFolderEffect } from "./Infrastructure/folderCatalog";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";

const RETRY_COOLDOWN_MS = 10_000;
const MAX_ATTEMPTS = 3;

export interface IFolderTarget {
  EnvironmentId: string;
  InstanceId: string;
  Cwd: string;
}

/** What the composer's provider offers in the composer's folder, as last scanned. */
export interface IFolderSkills extends Entity<IFolderSkills> {
  Key: string | null;
  Catalog: IFolderCatalog | null;
  /** When a scan may next run, in device time. */
  NextAt: number;
  /** Scans of this folder in a row that found nothing complete. */
  Failures: number;
}

export const getDefaultFolderSkills = (): Omit<IFolderSkills, "$Id"> => ({
  Key: null,
  Catalog: null,
  NextAt: 0,
  Failures: 0,
});

export const folderKey = (target: IFolderTarget): string =>
  JSON.stringify([target.EnvironmentId, target.InstanceId, target.Cwd]);

// Follows planProviderWorkspaceSnapshotRefresh and failProviderWorkspaceSnapshotRefresh in
// packages/client-runtime/src/providerSkills.ts, checked as the person types rather than on a timer.
/** Scans the folder unless its last scan is still current or a failed one is cooling down. */
export const scanFolder = action(
  function* scanFolder(draft: IFolderSkills, target: IFolderTarget): ActionGenerator {
    const key = folderKey(target);
    if (draft.Key !== key) {
      draft.Key = key;
      draft.Catalog = null;
      draft.NextAt = 0;
      draft.Failures = 0;
    }
    if ((yield* clockNowEffect()) < draft.NextAt) return;
    const [failure, found] = yield* attempt(scanFolderEffect(target), ServerError);
    const now = yield* clockNowEffect();
    if (!failure && found !== null) draft.Catalog = found;
    if (!failure && found !== null && !found.Pending) {
      draft.Failures = 0;
      draft.NextAt = now + PROVIDER_WORKSPACE_SNAPSHOT_TTL_MS;
      return;
    }
    const failures = draft.Failures + 1;
    draft.Failures = failures >= MAX_ATTEMPTS ? 0 : failures;
    draft.NextAt =
      now + (failures >= MAX_ATTEMPTS ? PROVIDER_WORKSPACE_SNAPSHOT_TTL_MS : RETRY_COOLDOWN_MS);
  },
  { whileRunning: "ignore" },
);
