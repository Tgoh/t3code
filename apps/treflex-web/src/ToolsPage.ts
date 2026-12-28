// Follows the MCP gateway queries in packages/client-runtime/src/state/server.ts, and
// mcpServerFailures and removeMcpServer in packages/client-runtime/src/toolsSettings.ts.
import {
  type McpServerFailure,
  type McpServerSource,
  projectMcpServerConfigs,
} from "@t3tools/client-runtime/tools-settings";
import { ProjectId, type ServerProvider, type ServerSettings } from "@t3tools/contracts";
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

import { ServerError } from "./Infrastructure/serverError";
import { type IWireSettingsPatch, updateServerSettingsEffect } from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";
import {
  type IWireGatewayServers,
  listMcpServersEffect,
  signOutMcpServerEffect,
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
