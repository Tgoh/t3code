// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes the move
import { requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import { ProjectId, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { moveThreadEffect } from "./threadWorkspace";

const allowAll = { authorize: () => Effect.void };

export const moveThreadImpl = implementation(moveThreadEffect, async (input) => {
  const { ProjectId: projectId } = input.Destination;
  await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.threadsMoveWorkspace, {
      threadId: ThreadId.make(input.ThreadId),
      target:
        projectId === null
          ? { type: "scratch" }
          : { type: "project", projectId: ProjectId.make(projectId) },
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
});
