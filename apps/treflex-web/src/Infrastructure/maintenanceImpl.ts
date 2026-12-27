// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes both commands
import { requestGuarded, RpcPermissionGuard, subscribe } from "@t3tools/client-runtime/rpc";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation, type ResourceImplementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { followLive } from "./followItems";
import {
  databaseNoticeDismissedEffect,
  dismissDatabaseNoticeEffect,
  reclaimDatabaseEffect,
  runCleanupEffect,
} from "./maintenance";

export const lastCleanup: ResourceImplementation<"lastCleanup"> = (params, r) =>
  followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.serverGetStorageCleanupReport,
      {},
      { onExpectedFailure: () => Effect.sync(() => r.expose({ Report: null, Failed: true })) },
    ),
    (report) => Effect.sync(() => r.expose({ Report: report, Failed: false })),
  );

export const databaseStorage: ResourceImplementation<"databaseStorage"> = (params, r) =>
  followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.serverGetDatabaseStorage,
      {},
      { onExpectedFailure: () => Effect.sync(() => r.expose(null)) },
    ),
    (status) => Effect.sync(() => r.expose(status)),
  );

const allowAll = { authorize: () => Effect.void };

// Stock's key (DatabaseStorageNotice.tsx), which holds a list of environment ids.
const DISMISSED_KEY = "database-storage-notice-dismissed";

function dismissed(): string[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(held) ? held.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export const maintenanceImplementations = [
  implementation(runCleanupEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverRunStorageCleanup, {}).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    ),
  ),
  implementation(reclaimDatabaseEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverReclaimDatabaseSpace, {}).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(databaseNoticeDismissedEffect, (input) =>
    dismissed().includes(input.EnvironmentId),
  ),
  implementation(dismissDatabaseNoticeEffect, (input) => {
    localStorage.setItem(
      DISMISSED_KEY,
      JSON.stringify([...new Set([...dismissed(), input.EnvironmentId])]),
    );
  }),
];
