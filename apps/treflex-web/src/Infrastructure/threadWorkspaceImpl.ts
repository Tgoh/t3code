// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes the move
import { requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import {
  ProjectId,
  ThreadId,
  type ThreadWorkspaceDestination,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { type IMoveDestination, moveThreadEffect } from "./threadWorkspace";

const allowAll = { authorize: () => Effect.void };

function wireDestination(destination: IMoveDestination): ThreadWorkspaceDestination {
  if ("Folder" in destination)
    return {
      type: destination.Of === "project" ? "project-directory" : "directory",
      path: destination.Folder,
    };
  return destination.ProjectId === null
    ? { type: "scratch" }
    : { type: "project", projectId: ProjectId.make(destination.ProjectId) };
}

export const moveThreadImpl = implementation(moveThreadEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.threadsMoveWorkspace, {
      threadId: ThreadId.make(input.ThreadId),
      target: wireDestination(input.Destination),
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
});
