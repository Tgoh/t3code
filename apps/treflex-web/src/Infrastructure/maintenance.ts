import type { DatabaseStorageStatus, StorageCleanupReport } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

export interface ILastCleanup {
  /** Null when this server hasn't run a cleanup yet. */
  Report: StorageCleanupReport | null;
  Failed: boolean;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The server's last cleanup, automatic or not. */
    lastCleanup: { params: { EnvironmentId: string }; value: ILastCleanup };
    databaseStorage: { params: { EnvironmentId: string }; value: DatabaseStorageStatus | null };
  }
}

interface IRunCleanupEffect extends Effect {
  $Type: "runCleanup";
  EnvironmentId: string;
}

/** Deletes what the saved cleanup rules cover, and answers with what it did. */
export const runCleanupEffect = defineEffect<IRunCleanupEffect, StorageCleanupReport>("runCleanup");

interface IReclaimDatabaseEffect extends Effect {
  $Type: "reclaimDatabase";
  EnvironmentId: string;
}

/** Answers once the server has agreed to restart for the repair, not once it's done. */
export const reclaimDatabaseEffect = defineEffect<IReclaimDatabaseEffect, void>("reclaimDatabase");

interface IDatabaseNoticeDismissedEffect extends Effect {
  $Type: "databaseNoticeDismissed";
  EnvironmentId: string;
}

export const databaseNoticeDismissedEffect = defineEffect<IDatabaseNoticeDismissedEffect, boolean>(
  "databaseNoticeDismissed",
  { settles: "sync" },
);

interface IDismissDatabaseNoticeEffect extends Effect {
  $Type: "dismissDatabaseNotice";
  EnvironmentId: string;
}

export const dismissDatabaseNoticeEffect = defineEffect<IDismissDatabaseNoticeEffect, void>(
  "dismissDatabaseNotice",
);
