// Follows apps/web/src/components/settings/AcpSessionManagementSection.tsx.
import type { JSX } from "@solidjs/web";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import AcpAgentData, {
  AcpAgentWork,
  configureAcpProvider,
  deleteAcpSession,
  disableAcpProvider,
  getDefaultAcpAgentData,
  importAcpSession,
  listAcpProviders,
  listAcpSessions,
  logOutAcpAgent,
} from "./AcpAgentData";
import { canLogOutAcpAgent, type IServerProvider, parseHeaders } from "./acpAgent";
import Environment, { activeProjects } from "./Environment";
import type { IAcpProvider, IAcpSession } from "./Infrastructure/acpRegistry";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Input } from "./ui/Input";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

const URL_MAX = 2_048;

const needsImport = (session: IAcpSession) =>
  session.importedThreadId === null || session.nativeHistoryPending === true;

/** The agent's own sessions, and the model providers it routes to. */
export default function AcpAgentSection(props: {
  provider: IServerProvider;
  /** The server refuses everything here until it has checked the agent again. */
  checking: boolean;
  canManage: boolean;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const data = useProvider(AcpAgentData, () =>
    getDefaultAcpAgentData(environmentState().EnvironmentId, props.provider.instanceId),
  );
  const dataState = useEntity(data);
  const projects = useSelect(activeProjects, environment);
  const [picked, setPicked] = createSignal<string | null>(null);
  const [deleting, setDeleting] = createSignal<IAcpSession | null>(null);
  const project = () => projects().find((held) => held.id === picked()) ?? projects()[0];
  const held = () => dataState().Projects[project()?.id ?? ""];
  const sessions = () => held()?.Sessions ?? [];
  const cursor = () => held()?.NextCursor ?? null;
  const inFlight = useInFlight(AcpAgentWork, () => dataState());
  const working = () => props.checking || inFlight();
  const listing = useInFlight(listAcpSessions, () => dataState());
  const importing = useInFlight(importAcpSession, () => dataState());
  const removing = useInFlight(deleteAcpSession, () => dataState());
  const loggingOut = useInFlight(logOutAcpAgent, () => dataState());
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canRead = () => grants(AuthOrchestrationReadScope);
  const canOperate = () => grants(AuthOrchestrationOperateScope);
  const native = () => props.provider.nativeSessions;
  const canList = () => native()?.canList === true;
  const canImport = () => native()?.canLoad === true || native()?.canResume === true;
  const list = (from: string | null) => {
    const id = project()?.id;
    if (id !== undefined) void dispatch(listAcpSessions, data, id, from);
  };
  const projectSelect = (label: string) => (
    <Select
      value={project()?.id ?? null}
      disabled={!canRead() || working()}
      onValueChange={setPicked}
    >
      <SelectTrigger size="sm" class="w-40" aria-label={label}>
        <SelectValue>{project()?.title}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <For each={projects()} keyed={(held) => held.id}>
          {(held) => <SelectItem value={held().id}>{held().title}</SelectItem>}
        </For>
      </SelectPopup>
    </Select>
  );
  return (
    <AcpAgentData value={data}>
      <SettingsSection title="Agent">
        <Show when={canList() || canLogOutAcpAgent(props.provider)}>
          <SettingsRowFrame
            title="Native sessions"
            description={
              <>
                Resume agent-owned conversations as T3 threads.
                <Show when={canList() && projects().length === 0}>
                  <span class="block">Add a project before importing sessions.</span>
                </Show>
              </>
            }
            control={
              <>
                <Show when={canLogOutAcpAgent(props.provider)}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!props.canManage || loggingOut() || working()}
                    onClick={() => void dispatch(logOutAcpAgent, data)}
                  >
                    {loggingOut() ? "Logging out" : "Log out"}
                  </Button>
                </Show>
                <Show when={canList() && projects().length > 0}>
                  {projectSelect("Project for ACP sessions")}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canRead() || working() || loggingOut()}
                    onClick={() => list(null)}
                  >
                    {listing() ? "Loading" : sessions().length === 0 ? "List sessions" : "Refresh"}
                  </Button>
                </Show>
              </>
            }
          >
            <Show when={canList() && (sessions().length > 0 || cursor() !== null)}>
              <div class="pt-3 pb-3.5">
                <ul
                  role="list"
                  aria-label="Native sessions"
                  class="m-0 list-none divide-y divide-border/60 border-y border-border/60 p-0"
                >
                  <For each={sessions()} keyed={(session) => session.sessionId}>
                    {(session) => (
                      <li class="flex min-w-0 items-center justify-between gap-3 py-2">
                        <div class="min-w-0">
                          <p dir="auto" class="m-0 truncate text-xs">
                            {session().title ?? session().sessionId}
                          </p>
                          <code class="block truncate text-3xs text-muted-foreground">
                            {session().sessionId}
                          </code>
                        </div>
                        <div class="flex shrink-0 items-center gap-1">
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            disabled={
                              !canOperate() || !canImport() || !needsImport(session()) || working()
                            }
                            onClick={() => {
                              const id = project()?.id;
                              if (id !== undefined)
                                void dispatch(importAcpSession, data, id, session());
                            }}
                          >
                            {!needsImport(session())
                              ? "Imported"
                              : importing() && dataState().Changing === session().sessionId
                                ? "Importing"
                                : "Import"}
                          </Button>
                          <Show when={native()?.canDelete === true}>
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              disabled={
                                !canOperate() || session().importedThreadId !== null || working()
                              }
                              onClick={() => setDeleting(session())}
                            >
                              {removing() && dataState().Changing === session().sessionId
                                ? "Deleting"
                                : "Delete"}
                            </Button>
                          </Show>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
                <Show when={cursor() !== null}>
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    class="mt-2"
                    disabled={!canRead() || working()}
                    onClick={() => list(cursor())}
                  >
                    {listing() ? "Loading" : "Load more"}
                  </Button>
                </Show>
              </div>
            </Show>
          </SettingsRowFrame>
        </Show>
        <Show when={props.provider.configurableProviders === true}>
          <AgentProviders
            projectId={project()?.id ?? null}
            providers={held()?.Providers ?? []}
            projectSelect={
              <Show when={!canList() && projects().length > 1}>
                {projectSelect("Project for ACP providers")}
              </Show>
            }
            canRead={canRead()}
            canManage={props.canManage}
            working={working()}
          />
        </Show>
      </SettingsSection>
      <Presence when={deleting()}>
        {(session) => (
          <ConfirmDialog
            question={`Permanently delete native ACP session "${session().title ?? session().sessionId}"?`}
            action="Delete"
            onConfirm={() => {
              const id = project()?.id;
              if (id !== undefined) void dispatch(deleteAcpSession, data, id, session().sessionId);
            }}
            onClose={() => setDeleting(null)}
          />
        )}
      </Presence>
    </AcpAgentData>
  );
}

interface IRoutingDraft {
  ApiType?: string;
  BaseUrl?: string;
  Headers?: string;
}

function AgentProviders(props: {
  projectId: string | null;
  providers: readonly IAcpProvider[];
  projectSelect: JSX.Element;
  canRead: boolean;
  canManage: boolean;
  working: boolean;
}) {
  const data = useProvider(AcpAgentData);
  const dataState = useEntity(data);
  const dispatch = useDispatch();
  const listing = useInFlight(listAcpProviders, () => dataState());
  // The headers can hold keys, so a draft stays out of the entity.
  const [drafts, setDrafts] = createSignal<Readonly<Record<string, IRoutingDraft>>>({});
  const [disabling, setDisabling] = createSignal<string | null>(null);
  const keyOf = (providerId: string) => `${props.projectId}\n${providerId}`;
  const forget = (key: string) =>
    setDrafts((held) => Object.fromEntries(Object.entries(held).filter(([own]) => own !== key)));
  return (
    <SettingsRowFrame
      title="Agent providers"
      description="Configure non-secret routing. Headers are write-only."
      control={
        <>
          {props.projectSelect}
          <Button
            size="sm"
            variant="outline"
            disabled={!props.canRead || props.working || props.projectId === null}
            onClick={async () => {
              if (props.projectId === null) return;
              if (await dispatch(listAcpProviders, data, props.projectId)) setDrafts({});
            }}
          >
            {listing() ? "Loading" : props.providers.length === 0 ? "List providers" : "Refresh"}
          </Button>
        </>
      }
    >
      <Show when={props.providers.length > 0}>
        <div class="mt-3 mb-3.5 divide-y divide-border/60 border-y border-border/60">
          <For each={props.providers} keyed={(provider) => provider.providerId}>
            {(provider) => {
              const key = () => keyOf(provider().providerId);
              return (
                <AgentProviderRow
                  provider={provider()}
                  draft={drafts()[key()] ?? {}}
                  canManage={props.canManage}
                  working={props.working}
                  saving={props.working && dataState().Changing === provider().providerId}
                  onDraft={(next) =>
                    setDrafts((held) => ({ ...held, [key()]: { ...held[key()], ...next } }))
                  }
                  onSave={async (routing) => {
                    if (props.projectId === null) return;
                    const own = key();
                    const saved = await dispatch(
                      configureAcpProvider,
                      data,
                      props.projectId,
                      provider().providerId,
                      routing,
                    );
                    if (saved) forget(own);
                  }}
                  onDisable={() => setDisabling(provider().providerId)}
                />
              );
            }}
          </For>
        </div>
      </Show>
      <Presence when={disabling()}>
        {(providerId) => (
          <ConfirmDialog
            question={`Disable ACP provider "${providerId()}"?`}
            action="Disable"
            onConfirm={async () => {
              if (props.projectId === null) return;
              const own = keyOf(providerId());
              if (await dispatch(disableAcpProvider, data, props.projectId, providerId())) {
                forget(own);
              }
            }}
            onClose={() => setDisabling(null)}
          />
        )}
      </Presence>
    </SettingsRowFrame>
  );
}

function AgentProviderRow(props: {
  provider: IAcpProvider;
  draft: IRoutingDraft;
  canManage: boolean;
  working: boolean;
  saving: boolean;
  onDraft: (next: IRoutingDraft) => void;
  onSave: (routing: Parameters<typeof configureAcpProvider>[3]) => void;
  onDisable: () => void;
}) {
  const [error, setError] = createSignal<string | null>(null);
  const apiType = () =>
    props.draft.ApiType ?? props.provider.current?.apiType ?? props.provider.supported[0] ?? "";
  const baseUrl = () => props.draft.BaseUrl ?? props.provider.current?.baseUrl ?? "";
  const locked = () => !props.canManage || props.working;
  const save = () => {
    const parsed = parseHeaders(props.draft.Headers ?? "");
    setError(parsed.Error);
    if (parsed.Error !== null) return;
    props.onSave({ ApiType: apiType(), BaseUrl: baseUrl(), Headers: parsed.Headers });
  };
  return (
    <div role="group" aria-label={props.provider.providerId} class="grid gap-2 py-3">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="m-0 truncate text-xs font-medium">{props.provider.providerId}</p>
          <p class="m-0 text-3xs text-muted-foreground">
            {props.provider.current === null ? "Disabled" : "Configured"}
            {props.provider.required ? " · Required" : ""}
          </p>
        </div>
        <div class="flex items-center gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={locked() || apiType() === "" || baseUrl().trim() === ""}
            onClick={save}
          >
            {props.saving ? "Saving" : "Save"}
          </Button>
          <Show when={!props.provider.required && props.provider.current !== null}>
            <Button size="xs" variant="ghost-muted" disabled={locked()} onClick={props.onDisable}>
              Disable
            </Button>
          </Show>
        </div>
      </div>
      <div class="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <Select
          value={apiType()}
          disabled={locked()}
          onValueChange={(next) => props.onDraft({ ApiType: next })}
        >
          <SelectTrigger size="sm" aria-label={`${props.provider.providerId} protocol`}>
            <SelectValue>{apiType()}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <For each={props.provider.supported}>
              {(protocol) => <SelectItem value={protocol}>{protocol}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
        <Input
          size="sm"
          type="url"
          maxlength={URL_MAX}
          aria-label={`${props.provider.providerId} base URL`}
          placeholder="https://api.example.com"
          value={baseUrl()}
          disabled={locked()}
          onInput={(event) => props.onDraft({ BaseUrl: event.currentTarget.value })}
        />
      </div>
      <Input
        size="sm"
        type="password"
        autocomplete="off"
        aria-label={`${props.provider.providerId} write-only headers JSON`}
        placeholder={`Write-only headers JSON, e.g. {"Authorization":"Bearer …"}`}
        value={props.draft.Headers ?? ""}
        disabled={locked()}
        onInput={(event) => {
          setError(null);
          props.onDraft({ Headers: event.currentTarget.value });
        }}
      />
      <Show when={error()}>
        {(reason) => (
          <p role="alert" class="m-0 text-xs text-destructive">
            {reason()}
          </p>
        )}
      </Show>
    </div>
  );
}
