// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each request
import { request, requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import {
  ACP_REGISTRY_MAX_AGENTS,
  AcpRegistryOperationError,
  ProjectId,
  ProviderInstanceId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { implementation } from "treflex";

import {
  acpProvidersEffect,
  acpSessionsEffect,
  configureAcpProviderEffect,
  deleteAcpSessionEffect,
  disableAcpProviderEffect,
  type IAcpAgentTarget,
  type IAcpProvider,
  type IAcpSession,
  importAcpSessionEffect,
  type IRegistryAgent,
  logOutAcpAgentEffect,
  prepareAcpAgentEffect,
  searchAcpRegistryEffect,
  uninstallAcpAgentEffect,
} from "./acpRegistry";
import { inEnvironment } from "./commandsImpl";
import { isServerError, refusalOf } from "./serverError";

const allowAll = { authorize: () => Effect.void };

const targetOf = (input: IAcpAgentTarget) => ({
  instanceId: ProviderInstanceId.make(input.InstanceId),
  projectId: ProjectId.make(input.ProjectId),
});

const isOperationError = Schema.is(AcpRegistryOperationError);

const filled = (text: string | null) => text?.trim() || null;

export const acpRegistryImplementations = [
  implementation(searchAcpRegistryEffect, async (input, action) => {
    const { agents } = await inEnvironment(
      input.EnvironmentId,
      request(
        WS_METHODS.serverSearchAcpRegistry,
        input.Query === "" ? { query: "", limit: ACP_REGISTRY_MAX_AGENTS } : { query: input.Query },
      ),
      action?.signal,
    );
    return agents as unknown as IRegistryAgent[];
  }),
  implementation(prepareAcpAgentEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverPrepareAcpRegistryAgent, { agentId: input.AgentId }),
    ),
  ),
  implementation(uninstallAcpAgentEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverUninstallAcpRegistryManagedBinary, { agentId: input.AgentId }),
    ),
  ),
  implementation(acpSessionsEffect, async (input, action) => {
    const page = await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverListAcpRegistrySessions, {
        ...targetOf(input),
        ...(input.Cursor === null ? {} : { cursor: input.Cursor }),
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      action?.signal,
    );
    return {
      Sessions: page.sessions as unknown as IAcpSession[],
      NextCursor: page.nextCursor ?? page.longNextCursor ?? null,
    };
  }),
  implementation(importAcpSessionEffect, async (input) => {
    try {
      const { threadId, imported } = await inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.serverImportAcpRegistrySession, {
          ...targetOf(input),
          sessionId: input.SessionId,
          title: filled(input.Title),
          updatedAt: filled(input.UpdatedAt),
        }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      );
      return { ThreadId: threadId, Imported: imported, Error: null };
    } catch (error) {
      if (!isServerError(error)) throw error;
      const threadId = isOperationError(error.cause) ? error.cause.threadId : undefined;
      return { ThreadId: threadId ?? null, Imported: false, Error: error.message };
    }
  }),
  implementation(deleteAcpSessionEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverDeleteAcpRegistrySession, {
        ...targetOf(input),
        sessionId: input.SessionId,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
  implementation(acpProvidersEffect, async (input, action) => {
    const { providers } = await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverListAcpRegistryProviders, targetOf(input)).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
      action?.signal,
    );
    return providers as unknown as IAcpProvider[];
  }),
  implementation(configureAcpProviderEffect, (input) =>
    refusalOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.serverSetAcpRegistryProvider, {
          ...targetOf(input),
          providerId: input.ProviderId,
          apiType: input.Routing.ApiType,
          baseUrl: input.Routing.BaseUrl,
          ...(input.Routing.Headers === null ? {} : { headers: input.Routing.Headers }),
        }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      ),
    ),
  ),
  implementation(disableAcpProviderEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverDisableAcpRegistryProvider, {
        ...targetOf(input),
        providerId: input.ProviderId,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
  implementation(logOutAcpAgentEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverLogoutAcpRegistry, {
        instanceId: ProviderInstanceId.make(input.InstanceId),
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
];
