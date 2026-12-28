import type { DiscoveredLocalServer } from "@t3tools/contracts";
import { isLocalLoopbackHost, isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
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

import { stopLocalServerEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "Details/Servers": { type: "localServers" };
  }
}

/** Local servers, which are looked for only while the details card or an empty browser tab lists them. */
export interface ILocalServers extends Entity<ILocalServers> {
  EnvironmentId: string;
  /** Addresses the project's scripts name, looked for besides the ones the server finds itself. */
  ConfiguredUrls: readonly string[];
  /** `serverKey` of the server being stopped. */
  Stopping: string | null;
}

export const serverKey = (server: Pick<DiscoveredLocalServer, "pid" | "port">) =>
  `${server.pid}:${server.port}`;

// Follows useThreadDiscoveredPorts in apps/web/src/portDiscoveryState.ts.
export const threadServers = (
  servers: ReadonlyArray<DiscoveredLocalServer>,
  threadId: string,
): DiscoveredLocalServer[] =>
  servers.filter(
    (server) => server.terminal?.threadId === threadId || server.agent?.threadId === threadId,
  );

/**
 * Follows resolveExternalServerUrl in apps/web/src/browser/browserTargetResolver.ts: a server on
 * the machine's loopback is reached at the address this page reached the machine by.
 */
export function serverUrl(url: string, pageHost: string): string {
  const parsed = new URL(url);
  const local = isLocalLoopbackHost(parsed.hostname) || parsed.hostname === "0.0.0.0";
  if (!local || isLocalLoopbackHost(pageHost) || !isPrivateNetworkHost(pageHost)) return url;
  parsed.hostname = pageHost;
  return parsed.toString();
}

export const followServers = action(function* followServers(draft: ILocalServers): ActionGenerator {
  yield* openResource(draft, "Details/Servers", {
    type: "localServers",
    params: { EnvironmentId: draft.EnvironmentId, ConfiguredUrls: draft.ConfiguredUrls },
  });
});

export const stopServer = action(
  function* stopServer(draft: ILocalServers, pid: number, port: number): OpenGenerator {
    draft.Stopping = serverKey({ pid, port });
    const [failure] = yield* attempt(
      open(stopLocalServerEffect({ EnvironmentId: draft.EnvironmentId, Pid: pid, Port: port })),
      ServerError,
    );
    draft.Stopping = null;
    if (failure) yield* toastFailure("Could not stop server", failure);
  },
  { whileRunning: "ignore" },
);

export default createProvider<ILocalServers>("LocalServers", { component: true });
