// Follows the MCP gateway and agentMcpServers queries in packages/client-runtime/src/state/server.ts,
// mcpServerFailures and removeMcpServer in packages/client-runtime/src/toolsSettings.ts,
// saveServerDraft in packages/client-runtime/src/mcpServerForm.ts, and mcpSignInStart and
// mcpSignInComplete in packages/client-runtime/src/state/threadCommands.ts.
import {
  draftConfig,
  type McpServerDraft,
  type McpServerFormMode,
} from "@t3tools/client-runtime/mcp-server-form";
import {
  type McpServerFailure,
  type McpServerSource,
  offersMcpSignIn,
  projectMcpServerConfigs,
} from "@t3tools/client-runtime/tools-settings";
import {
  clientRpcRequiredScopes,
  type McpGatewayServer,
  ProjectId,
  type ServerProvider,
  type ServerSettings,
  sessionGrantsScope,
  WS_METHODS,
} from "@t3tools/contracts";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import {
  action,
  type ActionGenerator,
  attempt,
  entity,
  type Entity,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IEnvironment } from "./Environment";
import { type IAnswer, ServerError } from "./Infrastructure/serverError";
import {
  type IWireSettingsPatch,
  saveSecretSettingsEffect,
  updateServerSettingsEffect,
} from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";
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
} from "./Infrastructure/toolsSettings";

/** The environment's MCP servers, or one project's own, as the server last checked them. */
export interface IServerList extends Entity<IServerList> {
  EnvironmentId: string;
  /** Null for the environment's. */
  ProjectId: string | null;
  Data: IWireGatewayServers | null;
  /** Why the last check failed. */
  Error: string | null;
  /** The settings that decide the list, as they are now and as they were when it was last read. */
  Wanted: string;
  Read: string | null;
}

/**
 * What reads the servers in the agents' own configs. The servers themselves never enter state:
 * their addresses and arguments come as written, and can hold a key.
 */
export interface IAgentServers extends Entity<IAgentServers> {
  EnvironmentId: string;
}

/** The Tools page's reads, which `showView` makes as the page opens and removes as it closes. */
export interface IToolsPage extends Entity<IToolsPage> {
  EnvironmentId: string;
  Servers: IServerList | null;
  /** The projects with servers of their own. */
  Projects: Record<string, IServerList>;
}

export function getDefaultToolsPage(environmentId: string): Omit<IToolsPage, "$Id"> {
  return { EnvironmentId: environmentId, Servers: null, Projects: {} };
}

/** Changing servers and reading the agents' configs both need the providers permission. */
export const managesServers = ({ Session }: IEnvironment): boolean =>
  clientRpcRequiredScopes(WS_METHODS.mcpGatewaySignInStart, undefined).every((scope) =>
    sessionGrantsScope(Session, scope),
  );

export const readAgentServers = action(function* readAgentServers(
  draft: IAgentServers,
): OpenGenerator<IAnswer<readonly IWireAgentServer[]>> {
  return yield* open(listAgentMcpServersEffect({ EnvironmentId: draft.EnvironmentId }));
});

export const AgentServers = createProvider<IAgentServers>("AgentServers", { component: true });

export const loadServers = action(
  function* loadServers(draft: IServerList): OpenGenerator {
    const wanted = draft.Wanted;
    const [failure, data] = yield* attempt(
      open(
        listMcpServersEffect({ EnvironmentId: draft.EnvironmentId, ProjectId: draft.ProjectId }),
      ),
      ServerError,
    );
    if (!failure) draft.Data = data;
    draft.Error = failure ? failure.message : null;
    draft.Read = wanted;
  },
  { whileRunning: "restart" },
);

const newList = (draft: IToolsPage, projectId: string | null) =>
  entity<IServerList>({
    EnvironmentId: draft.EnvironmentId,
    ProjectId: projectId,
    Data: null,
    Error: null,
    Wanted: "",
    Read: null,
  });

function* followList(list: IServerList, wanted: string): ActionGenerator {
  if (list.Read === wanted) return;
  if (list.Wanted === wanted && (yield* inFlight(loadServers, list))) return;
  list.Wanted = wanted;
  yield* handOff(loadServers(list));
}

/** Checks the servers whose settings changed since they were last read. */
export const followServers = action(function* followServers(
  draft: IToolsPage,
  settings: ServerSettings,
): ActionGenerator {
  const { mcpGatewayEnabled, mcpServers, secretProviders, projectSettingsOverrides } = settings;
  const wanted = JSON.stringify([mcpGatewayEnabled, mcpServers, secretProviders]);
  draft.Servers ??= yield* newList(draft, null);
  yield* followList(draft.Servers, wanted);
  const own = new Map(
    Object.keys(projectSettingsOverrides).flatMap((id) => {
      const configs = projectMcpServerConfigs(settings, ProjectId.make(id));
      return Object.keys(configs).length === 0 ? [] : [[id, JSON.stringify(configs)] as const];
    }),
  );
  for (const id of Object.keys(draft.Projects)) if (!own.has(id)) delete draft.Projects[id];
  for (const [id, configs] of own) {
    draft.Projects[id] ??= yield* newList(draft, id);
    yield* followList(draft.Projects[id], `${wanted}\n${configs}`);
  }
});

/** Settings don't record a sign-in, so a change to one checks every list that may show it. */
function* recheck(draft: IToolsPage): ActionGenerator {
  if (draft.Servers !== null) yield* handOff(loadServers(draft.Servers));
  for (const list of Object.values(draft.Projects)) yield* handOff(loadServers(list));
}

export const signOutServer = action(function* signOutServer(
  draft: IToolsPage,
  server: string,
  projectId: string | null,
): OpenGenerator {
  const [failure] = yield* attempt(
    open(
      signOutMcpServerEffect({
        EnvironmentId: draft.EnvironmentId,
        Server: server,
        ProjectId: projectId,
        Removing: false,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toastFailure(`Couldn't sign out of ${server}`, failure);
    return;
  }
  yield* recheck(draft);
  yield* toast({ Kind: "success", Title: `Signed out of ${server}` });
});

/** Answers with the sign-in page, whose address belongs to one sign-in, so it must never enter state. */
export const startSignIn = action(function* startSignIn(
  draft: IToolsPage,
  server: string,
  projectId: string | null,
): OpenGenerator<IAnswer<string>> {
  return yield* open(
    startMcpSignInEffect({
      EnvironmentId: draft.EnvironmentId,
      Server: server,
      ProjectId: projectId,
    }),
  );
});

/** Answers with why the server refused the address, or null once signed in. */
export const completeSignIn = action(
  function* completeSignIn(
    draft: IToolsPage,
    server: string,
    projectId: string | null,
    callbackUrl: string,
  ): OpenGenerator<string | null> {
    const refusal = yield* open(
      completeMcpSignInEffect({
        EnvironmentId: draft.EnvironmentId,
        Server: server,
        ProjectId: projectId,
        CallbackUrl: callbackUrl,
      }),
    );
    if (refusal !== null) return refusal;
    yield* recheck(draft);
    yield* toast({ Kind: "success", Title: `Signed in to ${server}` });
    return null;
  },
  { redactArgs: true },
);

/** The session whose agent asked for one of its servers to be signed in to. */
export interface ISignInSession {
  ThreadId: string;
  ProviderThreadId: string;
}

export const sessionSignInKey = (threadId: string, server: string) =>
  JSON.stringify([threadId, server]);

function markSignedIn(
  draft: IEnvironment,
  { ThreadId }: ISignInSession,
  server: string,
  at: string,
): void {
  const key = sessionSignInKey(ThreadId, server);
  draft.Local.McpSignIns[key] = Math.max(draft.Local.McpSignIns[key] ?? 0, Date.parse(at));
}

/**
 * Signs in to an agent's server through the session that asked. Answers with the sign-in page,
 * which must never enter state, or with null once no sign-in is needed.
 */
export const startSessionSignIn = action(function* startSessionSignIn(
  draft: IEnvironment,
  session: ISignInSession,
  server: string,
): OpenGenerator<IAnswer<string | null>> {
  const answer = yield* open(
    startSessionMcpSignInEffect({ EnvironmentId: draft.EnvironmentId, ...session, Server: server }),
  );
  if (answer.Error !== null) return answer;
  if (answer.Data.SignedInAt !== null) {
    markSignedIn(draft, session, server, answer.Data.SignedInAt);
  }
  if (answer.Data.Url === null) yield* toast({ Kind: "success", Title: `Signed in to ${server}` });
  return { Data: answer.Data.Url, Error: null };
});

/** Answers with why the server refused the address, or null once signed in. */
export const completeSessionSignIn = action(
  function* completeSessionSignIn(
    draft: IEnvironment,
    session: ISignInSession,
    server: string,
    callbackUrl: string,
  ): OpenGenerator<string | null> {
    const answer = yield* open(
      completeSessionMcpSignInEffect({
        EnvironmentId: draft.EnvironmentId,
        ...session,
        Server: server,
        CallbackUrl: callbackUrl,
      }),
    );
    if (answer.Error !== null) return answer.Error;
    markSignedIn(draft, session, server, answer.Data);
    if (draft.Local.ToolsPage !== null) yield* recheck(draft.Local.ToolsPage);
    yield* toast({ Kind: "success", Title: `Signed in to ${server}` });
    return null;
  },
  { redactArgs: true },
);

/** Whether a server just added is waiting for a sign-in. */
export const needsSignIn = action(function* needsSignIn(
  draft: IToolsPage,
  server: string,
): OpenGenerator<boolean> {
  const [, data] = yield* attempt(
    open(listMcpServersEffect({ EnvironmentId: draft.EnvironmentId, ProjectId: null })),
    ServerError,
  );
  const row = data?.servers.find(({ name }) => name === server);
  return row !== undefined && offersMcpSignIn(row as unknown as McpGatewayServer);
});

export type ISaveServerAnswer =
  | { Kind: "saved"; Name: string; Http: boolean }
  /** The server was removed meanwhile, and nothing was saved. */
  | { Kind: "removed" }
  | { Kind: "failed"; Message: string };

/**
 * Saves a form that `draftProblem` accepts. A sign-in belongs to a server's address, so leaving an
 * address signs out of it first: the old sign-in would be out of reach afterwards.
 */
export const saveServer = action(
  function* saveServer(
    draft: IEnvironment,
    mode: McpServerFormMode,
    form: McpServerDraft,
  ): OpenGenerator<ISaveServerAnswer> {
    const name = form.name.trim();
    // An import is off only when every agent that names it has it switched off.
    const config = draftConfig(
      form,
      mode.kind === "edit"
        ? mode.config
        : mode.kind === "import"
          ? { enabled: mode.server.sources.some((source) => source.disabled !== true) }
          : undefined,
    );
    const previous = mode.kind === "edit" ? mode.config.transport : undefined;
    if (
      previous?.type === "http" &&
      (config.transport.type !== "http" || config.transport.url !== previous.url)
    ) {
      const [failure] = yield* attempt(
        open(
          signOutMcpServerEffect({
            EnvironmentId: draft.EnvironmentId,
            Server: name,
            ProjectId: null,
            Removing: false,
          }),
        ),
        ServerError,
      );
      if (failure) return { Kind: "failed", Message: failure.message };
      if (draft.Local.ToolsPage !== null) yield* recheck(draft.Local.ToolsPage);
      if (!Object.hasOwn(draft.Replica.Config?.settings.mcpServers ?? {}, name)) {
        return { Kind: "removed" };
      }
    }
    const refusal = yield* open(
      saveSecretSettingsEffect({
        EnvironmentId: draft.EnvironmentId,
        Patch: { mcpServers: { [name]: config } } as unknown as IWireSettingsPatch,
      }),
    );
    if (refusal !== null) return { Kind: "failed", Message: refusal };
    yield* toast({
      Kind: "success",
      Title: mode.kind === "edit" ? `Saved ${name}` : `Added ${name}`,
    });
    return { Kind: "saved", Name: name, Http: config.transport.type === "http" };
  },
  { redactArgs: true },
);

function* removeSteps(
  draft: IToolsPage,
  name: string,
  source: McpServerSource,
): OpenGenerator<void> {
  const save = (patch: object) =>
    open(
      updateServerSettingsEffect({
        EnvironmentId: draft.EnvironmentId,
        Patch: patch as IWireSettingsPatch,
        InstanceMutation: null,
      }),
    );
  if (source === "agent") {
    yield* save({ setAgentMcpServerOff: { name, off: true } });
    return;
  }
  const projectId = source.projectId ?? null;
  if (source.transport.type === "http") {
    yield* open(
      signOutMcpServerEffect({
        EnvironmentId: draft.EnvironmentId,
        Server: name,
        ProjectId: projectId,
        Removing: true,
      }),
    );
    yield* recheck(draft);
  }
  yield* save(
    projectId === null
      ? { mcpServers: { [name]: null } }
      : { removeProjectMcpServer: { projectId, name } },
  );
}

/** Signs out of a server at an address, then removes it; a failed sign-out keeps the server. */
export const removeServer = action(function* removeServer(
  draft: IToolsPage,
  name: string,
  source: McpServerSource,
): OpenGenerator {
  const [failure] = yield* attempt(removeSteps(draft, name, source), ServerError);
  if (failure) yield* toastFailure(`Couldn't remove ${name}`, failure);
  else yield* toast({ Kind: "success", Title: `Removed ${name}` });
});

/** The servers the enabled agents couldn't start, without the ones turned off since. */
export const serverFailures = (
  settings: ServerSettings,
  providers: readonly ServerProvider[],
): McpServerFailure[] =>
  providers.flatMap((provider) =>
    provider.enabled
      ? (provider.mcpStartupFailures ?? [])
          .filter(({ name }) => !isAgentMcpServerOff(settings, name))
          .map((failure) => ({
            ...failure,
            instanceId: provider.instanceId,
            provider: provider.displayName ?? provider.driver,
          }))
      : [],
  );

export default createProvider<IToolsPage>("ToolsPage");
