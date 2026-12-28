// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes the sign-out
import { request, requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import {
  AgentMcpServers,
  McpGatewayServers,
  McpServerName,
  ProjectId,
  ProviderThreadId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { implementation } from "treflex";

import { inEnvironment, onceConnected } from "./commandsImpl";
import { answerOf, refusalOf } from "./serverError";
import {
  completeMcpSignInEffect,
  completeSessionMcpSignInEffect,
  type IWireAgentServer,
  type IWireGatewayServers,
  listAgentMcpServersEffect,
  listMcpServersEffect,
  signOutMcpServerEffect,
  startMcpSignInEffect,
  startSessionMcpSignInEffect,
} from "./toolsSettings";
import { wireCodec } from "./wire";

const allowAll = { authorize: () => Effect.void };

const encodeServersJson = Schema.encodeSync(wireCodec(McpGatewayServers));
const encodeServers = (value: McpGatewayServers) =>
  encodeServersJson(value) as unknown as IWireGatewayServers;
const encodeAgentServers = Schema.encodeSync(wireCodec(AgentMcpServers));

const inProject = (projectId: string | null) =>
  projectId === null ? {} : { projectId: ProjectId.make(projectId) };

const inSession = (input: { ThreadId: string; ProviderThreadId: string; Server: string }) => ({
  threadId: ThreadId.make(input.ThreadId),
  providerThreadId: ProviderThreadId.make(input.ProviderThreadId),
  server: input.Server,
});

export const toolsSettingsImplementations = [
  implementation(listMcpServersEffect, async (input, action) =>
    encodeServers(
      await onceConnected(
        input.EnvironmentId,
        request(WS_METHODS.mcpGatewayServers, inProject(input.ProjectId)),
        action?.signal,
      ),
    ),
  ),
  implementation(listAgentMcpServersEffect, (input, action) =>
    answerOf(
      onceConnected(
        input.EnvironmentId,
        request(WS_METHODS.toolsAgentMcpServers, {}),
        action?.signal,
      ).then(
        (found) =>
          (encodeAgentServers(found) as unknown as { servers: IWireAgentServer[] }).servers,
      ),
    ),
  ),
  implementation(startSessionMcpSignInEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.providerMcpSignInStart, inSession(input)).pipe(
          Effect.map(({ authorizationUrl, signedInAt }) => ({
            Url: authorizationUrl,
            SignedInAt: signedInAt,
          })),
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(completeSessionMcpSignInEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.providerMcpSignInComplete, {
          ...inSession(input),
          callbackUrl: input.CallbackUrl,
        }).pipe(
          Effect.map(({ signedInAt }) => signedInAt),
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(startMcpSignInEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.mcpGatewaySignInStart, {
          server: McpServerName.make(input.Server),
          ...inProject(input.ProjectId),
        }).pipe(
          Effect.map(({ authorizationUrl }) => authorizationUrl),
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(completeMcpSignInEffect, (input) =>
    refusalOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.mcpGatewaySignInComplete, {
          server: McpServerName.make(input.Server),
          ...inProject(input.ProjectId),
          callbackUrl: input.CallbackUrl,
        }).pipe(Effect.asVoid, Effect.provideService(RpcPermissionGuard, allowAll)),
      ),
    ),
  ),
  implementation(signOutMcpServerEffect, async (input) => {
    const project = input.ProjectId === null ? null : ProjectId.make(input.ProjectId);
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.mcpGatewaySignOut, {
        server: McpServerName.make(input.Server),
        ...(input.Removing ? { removingFrom: project } : inProject(input.ProjectId)),
      }).pipe(Effect.asVoid, Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
];
