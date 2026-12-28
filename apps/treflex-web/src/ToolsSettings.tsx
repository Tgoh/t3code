// Follows apps/web/src/components/settings/ToolsSettingsPanel.tsx.
import type { JSX } from "@solidjs/web";
import type { McpServerFormMode } from "@t3tools/client-runtime/mcp-server-form";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import { alwaysAllowedCount, T3_TOOLS_TITLE } from "@t3tools/client-runtime/state/shared-settings";
import {
  agentMcpServerList,
  ALL_AGENTS,
  classifyMcpServerGroup,
  configOf,
  formatAgentSourcesCompact,
  formatAgentSourcesDetail,
  GATEWAY_OFF_MESSAGES,
  gatewayOffImpact,
  groupMcpServers,
  isAgentMcpServerInT3,
  MCP_SERVER_GROUP_LABELS,
  mcpFailureKey,
  mcpFailureSettingPath,
  mcpFailureSource,
  mcpServerNote,
  mcpServerNoteCopy,
  mcpServerStartup,
  type McpServerFailure,
  type McpServerNote,
  type McpServerNoteTone,
  type McpServerSource,
  offersMcpSignIn,
  projectMcpServerConfigs,
  removeMcpServerCopy,
} from "@t3tools/client-runtime/tools-settings";
import {
  type AgentMcpServer,
  type AgentMcpServerSource,
  AuthSettingsWriteScope,
  type CodexMcpToolApproval,
  codexMcpToolApprovalKey,
  EnvironmentId,
  isManagedSettingPath,
  type ManagedPolicySummary,
  type McpGatewayServer,
  type McpServerConfig,
  mcpServerTransportSummary,
  ProjectId,
  type ServerProvider,
  type ServerSettings,
  sessionGrantsScope,
  suggestMcpServerName,
} from "@t3tools/contracts";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { mSource } from "gt-i18n";
import {
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch as SolidSwitch,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { Building, Check, ChevronRight, Globe, Pencil, Plus, Terminal, Trash2 } from "./icons";
import type { IAnswer } from "./Infrastructure/serverError";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import type { IWireAgentServer } from "./Infrastructure/toolsSettings";
import { McpServerDialog } from "./McpServerDialog";
import { type IMcpSignIn, McpSignInDialog } from "./McpSignInDialog";
import { type ISettingPlace, OPEN_SETTING_EVENT, OPEN_THREAD_EVENT } from "./navigation";
import { saveServerSettings } from "./Settings";
import { MCP_SERVERS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import ToolsPage, {
  AgentServers,
  completeSessionSignIn,
  completeSignIn,
  type IServerList,
  type ISignInSession,
  type IToolsPage,
  loadServers,
  managesServers,
  needsSignIn,
  readAgentServers,
  removeServer,
  serverFailures,
  signOutServer,
  startSessionSignIn,
  startSignIn,
} from "./ToolsPage";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, inlineButtonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";
import { Switch } from "./ui/Switch";
import { hoverCard } from "./ui/Tooltip";

const GRID_ACTIONS =
  "@min-[42rem]/tools-table:grid @min-[42rem]/tools-table:grid-cols-[13rem_minmax(0,1fr)_max-content_max-content]";
const GRID_READONLY =
  "@min-[42rem]/tools-table:grid @min-[42rem]/tools-table:grid-cols-[13rem_minmax(0,1fr)_max-content]";
const GRID_AGENTS =
  "@min-[42rem]/tools-table:grid @min-[42rem]/tools-table:grid-cols-[13rem_minmax(0,1fr)_minmax(9rem,11.5rem)_max-content]";
const SUBGRID_ROW =
  "@min-[42rem]/tools-table:col-span-full @min-[42rem]/tools-table:grid-cols-subgrid @min-[42rem]/tools-table:gap-x-4";
const HEADINGS =
  "hidden border-b border-border/50 px-4 py-2 text-xs font-normal text-muted-foreground/75 @min-[42rem]/tools-table:grid @min-[42rem]/tools-table:items-center";
const ROW =
  "grid min-h-10.5 items-center gap-y-0.5 px-4 py-2 transition-colors last:rounded-b-xl hover:bg-muted/25 @min-[42rem]/tools-table:py-1.5";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

interface IRemoval {
  Name: string;
  Source: McpServerSource;
  /** The project's folder, for one of a project's own servers. */
  Folder: string | null;
}

type ISignIn = (server: string, projectId: string | null) => void;

function useTools() {
  const environment = useProvider(Environment);
  const state = useEntity(environment);
  const dispatch = useDispatch();
  const settings = () =>
    (state().Replica.Config?.settings as unknown as ServerSettings | undefined) ?? null;
  const policy = () => state().Replica.Config?.managedPolicy as ManagedPolicySummary | undefined;
  const canWrite = () => sessionGrantsScope(state().Session, AuthSettingsWriteScope);
  const canManage = () => managesServers(state());
  const managed = () => {
    const held = policy();
    return held === undefined ? undefined : `Managed by ${held.organization}.`;
  };
  const save = (patch: object) =>
    dispatch(saveServerSettings, environment, patch as IWireSettingsPatch);
  return {
    settings,
    policy,
    canWrite,
    canManage,
    canEdit: () => canManage() && canWrite() && settings() !== null,
    noEditReason: () =>
      canManage() && !canWrite()
        ? "This connection lacks permission to change settings on the selected environment."
        : undefined,
    /** Why an administrator's policy keeps a setting as it is, if it does. */
    lockedReason: (path: string) => (isManagedSettingPath(policy(), path) ? managed() : undefined),
    /** Set when the policy locks the whole list, so a server can't be added either. */
    addLockedReason: () =>
      policy()?.lockedSettings.includes("mcpServers") === true ? managed() : undefined,
    save: (patch: object) => void save(patch),
    turnOnAgentServer: (name: string) => {
      const capabilities = state().Replica.Config?.environment?.capabilities;
      if (capabilities?.agentMcpServerUpdates === true) {
        void save({ setAgentMcpServerOff: { name, off: false } });
        return;
      }
      void writeAgentMcpServerOff(
        EnvironmentId.make(state().EnvironmentId),
        settings()?.disabledAgentMcpServers ?? [],
        { server: name, off: false },
        (disabledAgentMcpServers) => save({ disabledAgentMcpServers }),
      );
    },
  };
}

export function ToolsSettings(props: { state: IToolsPage }) {
  const tools = useTools();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const shell = useEntity(() => environmentState().Replica.Shell);
  const page = useEntity(() => props.state);
  const dispatch = useDispatch();
  const [removing, setRemoving] = createSignal<IRemoval | null>(null);
  const [editing, setEditing] = createSignal<McpServerFormMode | null>(null);
  const [signingIn, setSigningIn] = createSignal<IMcpSignIn | null>(null);
  const configs = () => tools.settings()?.mcpServers ?? {};
  const names = createMemo(() => new Set(Object.keys(configs())));
  const beginSignIn = (given: Omit<IMcpSignIn, "Started">) =>
    setSigningIn({ ...given, Started: given.Start() });
  const signIn = (server: string, projectId: string | null) =>
    beginSignIn({
      Server: server,
      Start: () => dispatch(startSignIn, props.state, server, projectId).catch(() => null),
      Complete: (address) => dispatch(completeSignIn, props.state, server, projectId, address),
    });
  const signInThrough = (server: string, session: ISignInSession) =>
    beginSignIn({
      Server: server,
      Start: () => dispatch(startSessionSignIn, environment, session, server).catch(() => null),
      Complete: (address) => dispatch(completeSessionSignIn, environment, session, server, address),
    });
  /** A server just added at an address signs in as soon as it offers to. */
  const signInNext = async (server: string) => {
    const wanted = await dispatch(needsSignIn, props.state, server).catch(() => false);
    if (wanted && signingIn() === null && editing() === null && removing() === null) {
      signIn(server, null);
    }
  };
  const failures = createMemo(() => {
    const settings = tools.settings();
    if (settings === null || !tools.canManage()) return [];
    const providers = environmentState().Replica.Config?.providers ?? [];
    return serverFailures(settings, providers as unknown as ServerProvider[]);
  });
  const approvals = () => tools.settings()?.codexMcpToolApprovals ?? [];
  const projectName = (id: string) => shell().Projects[id]?.title ?? id;
  // Two projects can share a name, and then only their folders tell them apart.
  const projectLabel = (id: string) => {
    const project = shell().Projects[id];
    if (project === undefined) return id;
    const shared = Object.values(shell().Projects).some(
      (other) => other.id !== id && other.title === project.title,
    );
    return shared ? (project.workspaceRoot ?? project.title) : project.title;
  };
  const folderOf = (id: string) => shell().Projects[id]?.workspaceRoot ?? id;
  const projectLists = createMemo(() =>
    Object.entries(page().Projects)
      .filter(([id]) => shell().Projects[id] !== undefined)
      .toSorted(([left], [right]) => projectLabel(left).localeCompare(projectLabel(right))),
  );
  return (
    <ToolsPage value={props.state}>
      <Show when={failures().length > 0}>
        <SettingsSection title="Needs attention">
          <For each={failures()} keyed={mcpFailureKey}>
            {(failure) => (
              <FailureRow
                failure={failure()}
                project={failure().projectId === null ? null : projectLabel(failure().projectId!)}
                folder={failure().projectId === null ? null : folderOf(failure().projectId!)}
                onSignIn={signInThrough}
                onRemove={setRemoving}
              />
            )}
          </For>
        </SettingsSection>
      </Show>
      <div data-setting-id={MCP_SERVERS_ID}>
        <Show
          when={page().Servers}
          fallback={
            <SettingsSection title="MCP servers">
              <CheckingRow />
            </SettingsSection>
          }
        >
          {(list) => (
            <ServerRows
              list={list()}
              title="MCP servers"
              configs={configs()}
              action={
                <Show when={tools.canManage()}>
                  <EditControl
                    lockedReason={tools.addLockedReason()}
                    disabledReason={tools.noEditReason()}
                  >
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!tools.canEdit() || tools.addLockedReason() !== undefined}
                      onClick={() => setEditing({ kind: "add" })}
                    >
                      <Plus aria-hidden="true" />
                      Add server
                    </Button>
                  </EditControl>
                </Show>
              }
              onSignIn={signIn}
              onEdit={(name, config) => setEditing({ kind: "edit", name, config })}
              onRemove={setRemoving}
            />
          )}
        </Show>
      </div>
      <For each={projectLists()} keyed={([id]) => id}>
        {(entry) => (
          <ServerRows
            list={entry()[1]}
            title={`Servers in ${projectName(entry()[0])}`}
            folder={folderOf(entry()[0])}
            configs={projectMcpServerConfigs(tools.settings(), ProjectId.make(entry()[0]))}
            onSignIn={signIn}
            onRemove={setRemoving}
          />
        )}
      </For>
      <Show when={tools.canManage()}>
        <AgentServerRows
          onImport={(server) =>
            setEditing({
              kind: "import",
              name: suggestMcpServerName(server.name, names()),
              server,
            })
          }
        />
      </Show>
      <Show when={approvals().length > 0}>
        <ToolApprovals approvals={approvals()} projectLabel={projectLabel} />
      </Show>
      <Presence when={removing()}>
        {(held) => <RemoveDialog removal={held()} onClose={() => setRemoving(null)} />}
      </Presence>
      <Presence when={editing()} keyed>
        {(mode) => (
          <McpServerDialog
            mode={mode()}
            names={names()}
            onAdded={(name, http) => {
              if (http) void signInNext(name);
            }}
            onClose={() => setEditing(null)}
          />
        )}
      </Presence>
      <Presence when={signingIn()} keyed>
        {(held) => <McpSignInDialog signIn={held()} onClose={() => setSigningIn(null)} />}
      </Presence>
    </ToolsPage>
  );
}

const CheckingRow = () => (
  <div role="status" aria-live="polite" aria-busy="true">
    <SettingsRowFrame
      title={
        <span class="inline-flex items-center gap-2">
          <Spinner size="sm" tone="muted" />
          Checking your MCP servers…
        </span>
      }
    />
  </div>
);

function FailureRow(props: {
  failure: McpServerFailure;
  project: string | null;
  folder: string | null;
  onSignIn: (server: string, session: ISignInSession) => void;
  onRemove: (removal: IRemoval) => void;
}) {
  const tools = useTools();
  const own = () => props.failure.definedBy === "project";
  const source = () => {
    const settings = tools.settings();
    return settings === null ? null : mcpFailureSource(settings, props.failure);
  };
  return (
    <SettingsRowFrame
      title={
        <span class="flex min-w-0 flex-wrap items-center gap-x-2">
          <span class="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-warning" />
            <span class="min-w-0 break-all">{props.failure.name}</span>
          </span>
          <Show when={props.project}>
            <span class="min-w-0 break-all text-xs font-normal text-muted-foreground">
              {props.project}
            </span>
          </Show>
        </span>
      }
      description={
        <Show when={props.failure.signIn} fallback={`Failed to start in ${props.failure.provider}`}>
          {(signIn) => (
            <span class="flex flex-wrap gap-x-2">
              {props.failure.provider} needs a sign-in
              <button
                type="button"
                class={inlineButtonVariants()}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent(OPEN_THREAD_EVENT, { detail: signIn().threadId }),
                  )
                }
              >
                Open thread
              </button>
            </span>
          )}
        </Show>
      }
      control={
        <div class="flex items-center gap-3">
          <Show when={props.failure.signIn}>
            {(signIn) => (
              <button
                type="button"
                class={inlineButtonVariants()}
                aria-label={`Sign in to ${props.failure.name}`}
                onClick={() =>
                  props.onSignIn(props.failure.name, {
                    ThreadId: signIn().threadId,
                    ProviderThreadId: signIn().providerThreadId,
                  })
                }
              >
                Sign in
              </button>
            )}
          </Show>
          <Show when={source()}>
            {(held) => (
              <EditControl
                lockedReason={tools.lockedReason(mcpFailureSettingPath(props.failure))}
                disabledReason={own() && tools.canWrite() ? undefined : tools.noEditReason()}
              >
                <Button
                  size="xs"
                  variant="outline"
                  disabled={own() ? !tools.canWrite() : !tools.canEdit()}
                  aria-label={`Remove ${props.failure.name} from T3 Code`}
                  onClick={() =>
                    props.onRemove({
                      Name: props.failure.name,
                      Source: held(),
                      Folder: own() ? props.folder : null,
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                  Remove
                </Button>
              </EditControl>
            )}
          </Show>
        </div>
      }
    />
  );
}

function ServerRows(props: {
  list: IServerList;
  title: string;
  /** Set for one project's own servers. */
  folder?: string;
  configs: Readonly<Record<string, McpServerConfig>>;
  action?: JSX.Element;
  onSignIn: ISignIn;
  /** Only for the environment's servers. */
  onEdit?: (name: string, config: McpServerConfig) => void;
  onRemove: (removal: IRemoval) => void;
}) {
  const tools = useTools();
  const dispatch = useDispatch();
  const list = useEntity(() => props.list);
  const checking = useInFlight(loadServers, () => list());
  const data = () => list().Data;
  const servers = createMemo(() => (data()?.servers ?? []) as unknown as McpGatewayServer[]);
  const grouped = createMemo(() => groupMcpServers(servers()));
  const offImpact = () => gatewayOffImpact(data()?.enabled ?? true, servers());
  // An older server ignores the project and answers with the environment's servers.
  const misread = () =>
    list().ProjectId !== null &&
    data() !== null &&
    (data()!.projectId !== list().ProjectId || servers().length === 0);
  const banner = () => offImpact() !== null || tools.noEditReason() !== undefined;
  return (
    <Show when={!misread()}>
      <SettingsSection
        title={props.title}
        action={props.action}
        description={
          props.folder === undefined
            ? ""
            : `Only agents working in this project get these. ${props.folder}`
        }
      >
        <Show when={offImpact()}>
          {(impact) => (
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
              <p class="m-0 min-w-0 text-xs text-muted-foreground">
                {mSource(GATEWAY_OFF_MESSAGES[impact()])}
              </p>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent<ISettingPlace>(OPEN_SETTING_EVENT, {
                      detail: { Page: "labs", SettingId: "mcpGatewayEnabled" },
                    }),
                  )
                }
              >
                Open Labs
              </Button>
            </div>
          )}
        </Show>
        <Show when={tools.noEditReason()}>
          {(reason) => <p class="m-0 px-4 py-2 text-xs text-muted-foreground">{reason()}</p>}
        </Show>
        <SolidSwitch>
          <Match when={data() === null && list().Error === null}>
            <CheckingRow />
          </Match>
          <Match when={data() === null}>
            <SettingsRowFrame
              title="Couldn't check your MCP servers"
              description={<span role="alert">{list().Error}</span>}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  disabled={checking()}
                  onClick={() => void dispatch(loadServers, props.list)}
                >
                  Try again
                </Button>
              }
            />
          </Match>
          <Match when={servers().length === 0}>
            <SettingsRowFrame
              title="No MCP servers"
              description={
                tools.canManage()
                  ? "Add one here, or from the servers your agents use below."
                  : "No MCP servers configured on this environment."
              }
            />
          </Match>
          <Match when={true}>
            <div class="@container/tools-table">
              <div class={tools.canManage() ? GRID_ACTIONS : GRID_READONLY}>
                <div aria-hidden="true" class={`${HEADINGS} ${SUBGRID_ROW}`}>
                  <span>Server</span>
                  <span>Address or command</span>
                </div>
                <For each={grouped().groups} keyed={(group) => group.group}>
                  {(group, groupIndex) => (
                    <>
                      <Show when={grouped().showGroupHeaders}>
                        <h3
                          class={`m-0 px-4 pt-2.5 pb-1 text-xs font-medium text-muted-foreground @min-[42rem]/tools-table:col-span-full ${groupIndex() > 0 ? "border-t border-border/50" : ""}`}
                        >
                          {mSource(MCP_SERVER_GROUP_LABELS[group().group])}
                        </h3>
                      </Show>
                      <For each={group().servers} keyed={(server) => server.name}>
                        {(server, rowIndex) => (
                          <ServerRow
                            server={server()}
                            config={configOf(props.configs, server().name)}
                            list={props.list}
                            folder={props.folder ?? null}
                            checking={checking()}
                            divided={
                              rowIndex() > 0 || (!grouped().showGroupHeaders && groupIndex() > 0)
                            }
                            rounded={
                              !banner() &&
                              !grouped().showGroupHeaders &&
                              groupIndex() === 0 &&
                              rowIndex() === 0
                            }
                            onSignIn={props.onSignIn}
                            onEdit={props.onEdit}
                            onRemove={props.onRemove}
                          />
                        )}
                      </For>
                    </>
                  )}
                </For>
              </div>
            </div>
          </Match>
        </SolidSwitch>
      </SettingsSection>
    </Show>
  );
}

function ServerRow(props: {
  server: McpGatewayServer;
  config: McpServerConfig | undefined;
  list: IServerList;
  folder: string | null;
  checking: boolean;
  divided: boolean;
  rounded: boolean;
  onSignIn: ISignIn;
  onEdit: ((name: string, config: McpServerConfig) => void) | undefined;
  onRemove: (removal: IRemoval) => void;
}) {
  const tools = useTools();
  const dispatch = useDispatch();
  const page = useProvider(ToolsPage);
  const list = useEntity(() => props.list);
  const [signingOut, setSigningOut] = createSignal(false);
  const projectId = () => list().ProjectId;
  const name = () => props.server.name;
  const note = () => mcpServerNote(props.server, props.config);
  // A locked server keeps its sign-in too: removing it would sign out, then fail to save.
  const locked = () => tools.lockedReason(`mcpServers.${name()}`);
  const signOut = async () => {
    setSigningOut(true);
    try {
      await dispatch(signOutServer, page, name(), projectId());
    } finally {
      setSigningOut(false);
    }
  };
  const badge = () => (
    <Show when={note()}>
      {(held) => <NoteBadge note={held()} project={projectId() !== null} />}
    </Show>
  );
  return (
    <div
      class={[
        ROW,
        tools.canManage() ? "grid-cols-[minmax(0,1fr)_auto] gap-x-3" : "grid-cols-1",
        SUBGRID_ROW,
        props.divided ? "border-t border-border/50" : "",
        props.rounded ? "@max-[42rem]/tools-table:rounded-t-xl" : "",
      ].join(" ")}
    >
      <div
        class={`flex min-w-0 items-center gap-x-2 @max-[42rem]/tools-table:flex-wrap ${tools.canManage() ? "@max-[42rem]/tools-table:col-span-2" : ""}`}
      >
        <ServerTitle
          name={name()}
          icon={props.server.icon}
          command={props.config?.transport.type === "stdio"}
          dimmed={props.server.unavailable === "turned-off"}
        />
        <Show when={locked()}>
          {(reason) => (
            <span
              tabindex="0"
              role="img"
              aria-label={reason()}
              data-tip={reason()}
              class={`inline-flex shrink-0 cursor-default items-center rounded-xs text-muted-foreground ${FOCUS}`}
            >
              <Building aria-hidden="true" class="size-3.5" />
            </span>
          )}
        </Show>
        <Show when={note()}>
          <span class="inline-flex shrink-0 @min-[42rem]/tools-table:hidden">{badge()}</span>
        </Show>
      </div>
      <div
        class={`col-start-1 row-start-2 min-w-0 @min-[42rem]/tools-table:col-start-2 @min-[42rem]/tools-table:row-start-1 ${note() === null ? "@min-[42rem]/tools-table:col-span-2" : ""}`}
      >
        <ServerAddress summary={props.server.summary} />
        <Show when={tools.canManage() && projectId() === null}>
          <StartupSwitch
            name={name()}
            server={props.config}
            disabled={!tools.canEdit() || locked() !== undefined}
          />
        </Show>
      </div>
      <Show when={note()}>
        <div class="hidden min-w-0 @min-[42rem]/tools-table:block">{badge()}</div>
      </Show>
      <Show when={tools.canManage()}>
        <div class="col-start-2 row-start-2 flex items-center justify-end gap-1.5 @min-[42rem]/tools-table:col-start-4 @min-[42rem]/tools-table:row-start-1">
          <SolidSwitch>
            <Match when={props.server.signIn === "signed-in"}>
              <Button
                size="xs"
                variant="outline"
                disabled={signingOut()}
                aria-busy={signingOut() ? "true" : undefined}
                aria-label={`Sign out of ${name()}`}
                onClick={() => void signOut()}
              >
                {signingOut() ? "Signing out…" : "Sign out"}
              </Button>
            </Match>
            <Match when={classifyMcpServerGroup(props.server) === "needs-sign-in"}>
              <Button
                size="xs"
                variant={offersMcpSignIn(props.server) ? "default" : "outline"}
                disabled={!offersMcpSignIn(props.server)}
                aria-label={`Sign in to ${name()}`}
                onClick={() => props.onSignIn(name(), projectId())}
              >
                Sign in
              </Button>
            </Match>
            <Match when={note()?.kind === "unreachable"}>
              <Button
                size="xs"
                variant="outline"
                disabled={props.checking}
                aria-busy={props.checking ? "true" : undefined}
                aria-label={`Check ${name()} again`}
                onClick={() => void dispatch(loadServers, props.list)}
              >
                {props.checking ? "Checking…" : "Check again"}
              </Button>
            </Match>
          </SolidSwitch>
          <Show when={props.config}>
            {(config) => (
              <EditControl lockedReason={locked()} disabledReason={tools.noEditReason()}>
                <Show when={projectId() === null && !config().enabled}>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!tools.canEdit()}
                    aria-label={`Turn ${name()} back on for agents in T3 Code`}
                    onClick={() =>
                      tools.save({ mcpServers: { [name()]: { ...config(), enabled: true } } })
                    }
                  >
                    Turn on
                  </Button>
                </Show>
                <Show when={props.onEdit}>
                  {(edit) => (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      disabled={!tools.canEdit() || locked() !== undefined}
                      aria-label={`Edit ${name()}`}
                      onClick={() => edit()(name(), config())}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  )}
                </Show>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!tools.canEdit() || locked() !== undefined}
                  aria-label={`Remove ${name()} from T3 Code`}
                  onClick={() => {
                    const id = projectId();
                    props.onRemove({
                      Name: name(),
                      Source: {
                        transport: config().transport,
                        ...(id === null ? {} : { projectId: ProjectId.make(id) }),
                      },
                      Folder: props.folder,
                    });
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </EditControl>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}

const NO_AGENT_SERVER_SETTINGS = {
  disabledAgentMcpServers: [],
  mcpServers: {},
  projectSettingsOverrides: {},
} satisfies Partial<ServerSettings>;

function AgentServerRows(props: { onImport: (server: AgentMcpServer) => void }) {
  const tools = useTools();
  const dispatch = useDispatch();
  const environment = useEntity(useProvider(Environment));
  const reader = useProvider(AgentServers, () => ({ EnvironmentId: environment().EnvironmentId }));
  const reading = useInFlight(readAgentServers, reader);
  const [answer, setAnswer] = createSignal<IAnswer<readonly IWireAgentServer[]> | null>(null);
  const read = async () => {
    const answered = await dispatch(readAgentServers, reader).catch(() => undefined);
    if (answered !== undefined) setAnswer(answered);
  };
  onSettled(() => void read());
  const [filter, setFilter] = createSignal<string>(ALL_AGENTS);
  const settings = () => tools.settings() ?? NO_AGENT_SERVER_SETTINGS;
  const list = createMemo(() =>
    agentMcpServerList(
      (answer()?.Data ?? null) as unknown as readonly AgentMcpServer[] | null,
      settings(),
      filter(),
    ),
  );
  return (
    <SettingsSection
      title="Found in your agents"
      description="Servers from your agents' own configs. Adding one copies it to T3 Code without changing their files."
      action={
        <Show when={list().agents.length > 1}>
          <Select value={list().shown} onValueChange={setFilter}>
            <SelectTrigger size="sm" class="w-40" aria-label="Show servers from">
              <SelectValue>
                <Show
                  when={list().agents.find((source) => source.driver === list().shown)}
                  fallback="All agents"
                >
                  {(source) => <AgentOption source={source()} />}
                </Show>
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={ALL_AGENTS}>All agents</SelectItem>
              <For each={list().agents} keyed={(source) => source.driver}>
                {(source) => (
                  <SelectItem value={source().driver}>
                    <AgentOption source={source()} />
                  </SelectItem>
                )}
              </For>
            </SelectPopup>
          </Select>
        </Show>
      }
    >
      <SolidSwitch>
        <Match when={answer() === null}>
          <div role="status" aria-live="polite" aria-busy="true">
            <SettingsRowFrame
              title={
                <span class="inline-flex items-center gap-2">
                  <Spinner size="sm" tone="muted" />
                  Reading your agents' configs…
                </span>
              }
            />
          </div>
        </Match>
        <Match when={answer()?.Data === null}>
          <SettingsRowFrame
            title="Couldn't read your agents' configs"
            description={<span role="alert">{answer()?.Error}</span>}
            control={
              <Button size="xs" variant="outline" disabled={reading()} onClick={() => void read()}>
                Try again
              </Button>
            }
          />
        </Match>
        <Match when={list().servers.length === 0 && list().unlisted.length === 0}>
          <SettingsRowFrame
            title="No MCP servers found"
            description="None of Claude, Codex, Grok Build, Kiro, Antigravity or fx names one in its config."
          />
        </Match>
        <Match when={true}>
          <div class="@container/tools-table">
            <div class={GRID_AGENTS}>
              <div aria-hidden="true" class={`${HEADINGS} ${SUBGRID_ROW}`}>
                <span>Server</span>
                <span>Address or command</span>
                <span>From</span>
              </div>
              <For each={list().servers} keyed={agentServerKey}>
                {(server, index) => (
                  <AgentServerRow
                    server={server()}
                    first={index() === 0}
                    onImport={props.onImport}
                  />
                )}
              </For>
              <For each={list().unlisted} keyed={(name) => name}>
                {(name, index) => (
                  <div
                    class={`${ROW} grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${SUBGRID_ROW} ${agentRowEdge(list().servers.length + index() === 0)}`}
                  >
                    <ServerTitle name={name()} icon={undefined} command={false} dimmed />
                    <div class="col-start-2 row-start-1 flex items-center justify-end @min-[42rem]/tools-table:col-start-4">
                      <TurnOnAgentServer name={name()} />
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Match>
      </SolidSwitch>
    </SettingsSection>
  );
}

const agentServerKey = (server: AgentMcpServer) =>
  `${server.name}\n${server.sources.map((source) => `${source.file}:${source.project ?? ""}`).join("\n")}`;

const agentRowEdge = (first: boolean) =>
  first ? "@max-[42rem]/tools-table:rounded-t-xl" : "border-t border-border/50";

function AgentServerRow(props: {
  server: AgentMcpServer;
  first: boolean;
  onImport: (server: AgentMcpServer) => void;
}) {
  const tools = useTools();
  const settings = () => tools.settings() ?? NO_AGENT_SERVER_SETTINGS;
  const name = () => props.server.name;
  const transport = () => props.server.transport;
  const added = () => isAgentMcpServerInT3(props.server, settings().mcpServers);
  const off = () => isAgentMcpServerOff(settings(), name());
  const quiet = () => added() || off() || transport() === undefined;
  const agents = () => [
    ...new Map(props.server.sources.map((source) => [source.driver, source])).values(),
  ];
  return (
    <div
      class={`${ROW} grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${SUBGRID_ROW} ${agentRowEdge(props.first)}`}
    >
      <div class="min-w-0">
        <ServerTitle
          name={name()}
          icon={props.server.icon}
          command={transport()?.type === "stdio"}
          dimmed={quiet()}
        />
      </div>
      <div class="col-start-1 row-start-2 min-w-0 @min-[42rem]/tools-table:col-start-2 @min-[42rem]/tools-table:row-start-1">
        <Show
          when={transport()}
          fallback={
            <Show when={props.server.unsupported === "sse"}>
              <span class="block truncate text-xs leading-5 text-muted-foreground">
                SSE transport
              </span>
            </Show>
          }
        >
          {(held) => <ServerAddress summary={mcpServerTransportSummary(held())} />}
        </Show>
        <Show when={!added()}>
          <StartupSwitch
            name={name()}
            server={props.server}
            disabled={!tools.canWrite() || tools.settings() === null}
          />
        </Show>
      </div>
      <div class="col-start-1 row-start-3 flex min-w-0 @min-[42rem]/tools-table:col-start-3 @min-[42rem]/tools-table:row-start-1">
        <span
          ref={hoverCard(AgentSourcesCard, props)}
          tabindex="0"
          data-tip={formatAgentSourcesDetail(props.server.sources)}
          data-tip-variant="default"
          class={`inline-flex max-w-full cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground ${FOCUS}`}
        >
          <span
            aria-hidden="true"
            class={`inline-flex shrink-0 items-center gap-1 ${quiet() ? "opacity-60" : ""}`}
          >
            <For each={agents()} keyed={(source) => source.driver}>
              {(source) => <ProviderIcon driver={source().driver} size={14} />}
            </For>
          </span>
          <span class="truncate">{formatAgentSourcesCompact(props.server.sources)}</span>
        </span>
      </div>
      <div class="col-start-2 row-span-3 row-start-1 flex items-center justify-end @min-[42rem]/tools-table:col-start-4 @min-[42rem]/tools-table:row-span-1">
        <SolidSwitch>
          <Match when={off()}>
            <TurnOnAgentServer name={name()} />
          </Match>
          <Match when={added()}>
            <span
              data-tip="Already in T3 Code."
              class="inline-flex cursor-default items-center gap-1 text-xs leading-5 text-muted-foreground"
            >
              <Check aria-hidden="true" class="size-3.5 shrink-0" />
              Added
            </span>
          </Match>
          <Match when={transport() === undefined}>
            <span
              tabindex="0"
              data-tip="Uses SSE, which T3 Code doesn't support."
              class={`inline-flex cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground ${FOCUS}`}
            >
              <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-warning" />
              Unsupported
            </span>
          </Match>
          <Match when={true}>
            <EditControl
              lockedReason={tools.addLockedReason()}
              disabledReason={tools.noEditReason()}
            >
              <Button
                size="xs"
                variant="outline"
                disabled={!tools.canEdit() || tools.addLockedReason() !== undefined}
                aria-label={`Add ${name()} to T3 Code`}
                onClick={() => props.onImport(props.server)}
              >
                Add
              </Button>
            </EditControl>
          </Match>
        </SolidSwitch>
      </div>
    </div>
  );
}

const AgentSourcesCard = (props: { server: AgentMcpServer }) => (
  <span class="whitespace-pre-line">{formatAgentSourcesDetail(props.server.sources)}</span>
);

const AgentOption = (props: { source: AgentMcpServerSource }) => (
  <span class="inline-flex items-center gap-2">
    <ProviderIcon driver={props.source.driver} size={14} />
    {props.source.agent}
  </span>
);

function TurnOnAgentServer(props: { name: string }) {
  const tools = useTools();
  const locked = () => tools.lockedReason("disabledAgentMcpServers");
  return (
    <EditControl lockedReason={locked()} disabledReason={tools.noEditReason()}>
      <Button
        size="xs"
        variant="outline"
        disabled={!tools.canWrite() || tools.settings() === null || locked() !== undefined}
        aria-label={`Turn ${props.name} back on for agents in T3 Code`}
        onClick={() => tools.turnOnAgentServer(props.name)}
      >
        Turn on
      </Button>
    </EditControl>
  );
}

const ServerAddress = (props: { summary: string }) => (
  <span
    class="block truncate font-mono text-xs leading-5 text-muted-foreground"
    data-tip={props.summary}
    data-tip-align="start"
    data-tip-variant="code"
  >
    {props.summary}
  </span>
);

function ServerTitle(props: {
  name: string;
  icon: string | undefined;
  command: boolean;
  dimmed: boolean;
}) {
  const faded = () => (props.dimmed ? "opacity-55" : "");
  const glyph = () => `size-4 shrink-0 text-muted-foreground ${faded()}`;
  return (
    <span class="flex min-w-0 items-center gap-2">
      <SolidSwitch fallback={<Globe aria-hidden="true" class={glyph()} />}>
        <Match when={props.icon}>
          {(icon) => <img src={icon()} alt="" class={`size-4 shrink-0 rounded-sm ${faded()}`} />}
        </Match>
        <Match when={props.command}>
          <Terminal aria-hidden="true" class={glyph()} />
        </Match>
      </SolidSwitch>
      <span
        class={`min-w-0 truncate text-sm leading-5 font-medium ${props.dimmed ? "text-muted-foreground" : "text-foreground"}`}
        data-tip={props.name}
        data-tip-align="start"
      >
        {props.name}
      </span>
    </span>
  );
}

const NOTE_DOT: Readonly<Record<McpServerNoteTone, string>> = {
  ready: "bg-muted-foreground/45",
  muted: "bg-muted-foreground/30",
  warning: "bg-warning",
  error: "bg-destructive",
};

function NoteBadge(props: { note: McpServerNote; project: boolean }) {
  const copy = () => mcpServerNoteCopy(props.note, props.project);
  return (
    <span
      tabindex="0"
      data-tip={mSource(copy().detail)}
      class={`inline-flex max-w-full cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground ${FOCUS}`}
    >
      <span
        aria-hidden="true"
        class={`size-2 shrink-0 rounded-full ${NOTE_DOT[props.note.tone]}`}
      />
      <span class="truncate">{mSource(copy().label)}</span>
    </span>
  );
}

function StartupSwitch(props: {
  name: string;
  server: McpServerConfig | AgentMcpServer | undefined;
  disabled: boolean;
}) {
  const tools = useTools();
  const startup = () =>
    mcpServerStartup(tools.settings(), tools.policy(), props.name, props.server);
  return (
    <Show when={startup()}>
      {(held) => (
        <label class="mt-1 flex w-fit items-center gap-2 text-xs text-muted-foreground">
          <Switch
            size="sm"
            disabled={props.disabled || held().disabled}
            checked={held().value}
            onCheckedChange={(eager) =>
              tools.save({ setMcpServerEager: { name: props.name, eager } })
            }
          />
          Start with every Claude session
        </label>
      )}
    </Show>
  );
}

/** Wraps an unavailable control so hover and keyboard focus still explain why it's off. */
function EditControl(props: {
  lockedReason: string | undefined;
  disabledReason: string | undefined;
  children: JSX.Element;
}) {
  return (
    <Show when={props.lockedReason ?? props.disabledReason} fallback={props.children}>
      {(reason) => (
        <span
          tabindex="0"
          role="group"
          aria-disabled="true"
          aria-label={reason()}
          data-tip={reason()}
          class={`inline-flex rounded-md ${FOCUS}`}
        >
          <span
            inert
            class={`inline-flex items-center gap-1.5 ${props.lockedReason === undefined ? "" : "opacity-50"}`}
          >
            {props.children}
          </span>
        </span>
      )}
    </Show>
  );
}

function ToolApprovals(props: {
  approvals: readonly CodexMcpToolApproval[];
  projectLabel: (id: string) => string;
}) {
  const tools = useTools();
  const [open, setOpen] = createSignal(false);
  const revoke = (approvals: readonly CodexMcpToolApproval[]) =>
    tools.save({ revokeCodexMcpToolApprovals: approvals });
  const detail = ({ projectId, instanceId }: CodexMcpToolApproval) => {
    const provider =
      tools.settings()?.providerInstances[instanceId]?.displayName ??
      (instanceId === "codex" ? "Codex" : instanceId);
    return `${props.projectLabel(projectId)} · ${provider}`;
  };
  return (
    <section class="rounded-xl border border-border/60 bg-card/40">
      <Collapsible open={open()} onOpenChange={setOpen}>
        <CollapsibleTrigger
          class={`group flex min-h-11 w-full items-center gap-2 rounded-md px-4 py-2 text-left ${FOCUS}`}
        >
          <ChevronRight
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
          />
          <span class="shrink-0 text-sm font-medium">{mSource(T3_TOOLS_TITLE)}</span>
          <span class="min-w-0 truncate text-xs text-muted-foreground">
            {mSource(alwaysAllowedCount(props.approvals.length))}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="border-t border-border/60 [&>*+*]:border-t">
            <For each={props.approvals} keyed={codexMcpToolApprovalKey}>
              {(approval) => (
                <SettingsRowFrame
                  title={approval().tool}
                  description={detail(approval())}
                  control={
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!tools.canWrite()}
                      aria-label={`Revoke approval for ${approval().tool} · ${detail(approval())}`}
                      onClick={() => revoke([approval()])}
                    >
                      Revoke
                    </Button>
                  }
                />
              )}
            </For>
            <div class="flex justify-end px-4 py-2">
              <Button
                size="xs"
                variant="ghost"
                disabled={!tools.canWrite()}
                onClick={() => revoke(props.approvals)}
              >
                Reset all
              </Button>
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

function RemoveDialog(props: { removal: IRemoval; onClose: () => void }) {
  const page = useProvider(ToolsPage);
  const dispatch = useDispatch();
  const [busy, setBusy] = createSignal(false);
  const remove = async () => {
    setBusy(true);
    try {
      await dispatch(removeServer, page, props.removal.Name, props.removal.Source);
    } finally {
      props.onClose();
    }
  };
  return (
    <AlertDialog
      onClose={() => {
        if (!busy()) props.onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {props.removal.Name}?</AlertDialogTitle>
          <AlertDialogDescription>
            <Show when={props.removal.Folder}>
              {(folder) => <span class="block break-all">{folder()}</span>}
            </Show>
            {mSource(removeMcpServerCopy(props.removal.Source))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline" disabled={busy()}>
            Cancel
          </AlertDialogClose>
          <Button variant="destructive" disabled={busy()} onClick={() => void remove()}>
            <Show when={busy()}>
              <Spinner size="sm" />
            </Show>
            Remove
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
