import {
  databaseReclaimMinutes,
  type DatabaseStorageStatus,
  type ServerSettings,
  type StorageCleanupReport,
  type WorktreeCleanupRules,
} from "@t3tools/contracts";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  open,
  openResource,
  type OpenGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IEnvironment } from "./Environment";
import {
  databaseNoticeDismissedEffect,
  dismissDatabaseNoticeEffect,
  type ILastCleanup,
  reclaimDatabaseEffect,
  runCleanupEffect,
} from "./Infrastructure/maintenance";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireServerSettings } from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { formatBytes } from "./MachineLoad";
import { relativeTimeAgo } from "./timestamps";

declare module "treflex" {
  interface ResourceRegistry {
    "Maintenance/Cleanup": { type: "lastCleanup" };
    "Maintenance/Database": { type: "databaseStorage" };
  }
}

/** The Maintenance page's live reads, which close with it. */
export interface IMaintenancePage extends Entity<IMaintenancePage> {
  EnvironmentId: string;
  DatabaseNoticeDismissed: boolean;
  /** The server took a request to restart and reclaim its database's space. */
  Reclaiming: boolean;
}

export function getDefaultMaintenancePage(environmentId: string): Omit<IMaintenancePage, "$Id"> {
  return { EnvironmentId: environmentId, DatabaseNoticeDismissed: false, Reclaiming: false };
}

/** Opens the reads the server has. It runs on every config snapshot, since the first can come after the page. */
export const followStorage = action(function* followStorage(
  draft: IMaintenancePage,
  has: { Cleanup: boolean; Database: boolean },
): ActionGenerator {
  const params = { EnvironmentId: draft.EnvironmentId };
  if (has.Cleanup)
    yield* openResource(draft, "Maintenance/Cleanup", { type: "lastCleanup", params });
  if (!has.Database) return;
  draft.DatabaseNoticeDismissed = yield* databaseNoticeDismissedEffect(params);
  yield* openResource(draft, "Maintenance/Database", { type: "databaseStorage", params });
});

export const machineName = (environment: { Label: string }) => environment.Label || "This machine";

// Follows deleteNow in CleanupSection, apps/web/src/components/settings/StorageSettings.tsx.
/** Runs the saved cleanup rules now. It's the environment's, so leaving the page keeps its result. */
export const runCleanup = action(
  function* runCleanup(draft: IEnvironment): OpenGenerator {
    const name = machineName(draft);
    const [failure, report] = yield* attempt(
      open(runCleanupEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure(`Could not run cleanup on ${name}`, failure);
      return;
    }
    const failed = report.entries.find((entry) => entry.outcome === "failed");
    if (failed !== undefined)
      yield* toast({
        Kind: "error",
        Title: `Cleanup failed on ${name}`,
        Description: failed.reason,
      });
  },
  { whileRunning: "ignore" },
);

// Follows ReclaimRow in apps/web/src/components/settings/DatabaseStorageNotice.tsx.
export const reclaimDatabase = action(
  function* reclaimDatabase(draft: IEnvironment, status: DatabaseStorageStatus): OpenGenerator {
    const name = machineName(draft);
    if (draft.Local.MaintenancePage !== null) draft.Local.MaintenancePage.Reclaiming = true;
    const [failure] = yield* attempt(
      open(reclaimDatabaseEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (failure) {
      if (draft.Local.MaintenancePage !== null) draft.Local.MaintenancePage.Reclaiming = false;
      yield* toastFailure(`Could not reclaim space on ${name}`, failure);
      return;
    }
    yield* toast({
      Kind: "success",
      Title: `Reclaiming ${formatGiB(status.reclaimableBytes)} on ${name}`,
      Description: `T3 Code there restarts and is back in about ${databaseReclaimMinutes(status)} min.`,
    });
  },
  { whileRunning: "ignore" },
);

export const dismissDatabaseNotice = action(function* dismissDatabaseNotice(
  draft: IMaintenancePage,
): ActionGenerator {
  draft.DatabaseNoticeDismissed = true;
  yield* dismissDatabaseNoticeEffect({ EnvironmentId: draft.EnvironmentId });
});

const gib = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: false,
});

export const formatGiB = (bytes: number) => `${gib.format(bytes / 1024 ** 3)} GiB`;

const enabled = (rules: WorktreeCleanupRules) =>
  rules.worktreeAfterDays !== null ||
  rules.worktreeSettledAfterDays !== null ||
  rules.worktreeOnMerge ||
  rules.worktreeOnDelete ||
  rules.worktreeUnchanged;

// Follows hasRules in CleanupSection.
/** Whether a cleanup has any rule to act on, a project's own rules included. */
export function hasCleanupRules(wire: IWireServerSettings): boolean {
  const settings = wire as unknown as ServerSettings;
  return (
    settings.storageCleanup.browserArtifactsAfterDays !== null ||
    settings.storageCleanup.logsAfterDays !== null ||
    enabled(resolveWorktreeCleanup(settings, null)) ||
    Object.values(settings.projectSettingsOverrides).some(
      (override) =>
        override.worktreeCleanup?.mode === "custom" && enabled(override.worktreeCleanup.rules),
    )
  );
}

export function cleanupCounts({ counts }: StorageCleanupReport): string {
  const done = `${counts.removed} removed, ${counts.kept} kept`;
  return counts.failed > 0 ? `${done}, ${counts.failed} failed` : done;
}

/** What the Delete now row says of the last run; `last` is undefined until the server answers. */
export function lastRunText(last: ILastCleanup | undefined, now: number): string {
  if (last === undefined) return "Loading last run…";
  if (last.Failed) return "Could not load the last run.";
  if (last.Report === null) return "Cleanup hasn't run yet.";
  const { bytesFreed, counts, finishedAt } = last.Report;
  const run = `Last run ${relativeTimeAgo(finishedAt, now)}. ${formatBytes(bytesFreed)} recovered.`;
  if (counts.failed === 0) return run;
  return `${run} ${counts.failed} ${counts.failed === 1 ? "item" : "items"} couldn't be removed.`;
}

export default createProvider<IMaintenancePage>("MaintenancePage");
