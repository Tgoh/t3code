// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes the refresh
import { requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import {
  isProviderWorkspaceSnapshotPending,
  ProviderInstanceId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { scanFolderEffect } from "./folderCatalog";

const allowAll = { authorize: () => Effect.void };

export const scanFolderImpl = implementation(scanFolderEffect, async (input, action) => {
  const { providers } = await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.serverRefreshProviders, {
      instanceId: ProviderInstanceId.make(input.InstanceId),
      cwd: input.Cwd,
      workspaceSnapshotsOnDemand: true,
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    action?.signal,
  );
  const snapshot = providers
    .find((provider) => provider.instanceId === input.InstanceId)
    ?.workspaceSnapshots?.find((candidate) => candidate.cwd === input.Cwd);
  return snapshot === undefined
    ? null
    : {
        Commands: [...snapshot.slashCommands],
        Skills: [...snapshot.skills],
        Pending: isProviderWorkspaceSnapshotPending(snapshot),
      };
});
