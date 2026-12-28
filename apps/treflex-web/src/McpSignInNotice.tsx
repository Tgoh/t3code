// Follows McpSignInAction.tsx and McpSignInCard.tsx in apps/web/src/components/chat.
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import {
  AuthSettingsWriteScope,
  EnvironmentId,
  type ServerSettings,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { isAgentMcpServerOff, isT3McpServer } from "@t3tools/shared/agentTools";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Check, Globe } from "./icons";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { type IMcpSignIn, McpSignInDialog } from "./McpSignInDialog";
import { saveServerSettings } from "./Settings";
import {
  completeSessionSignIn,
  type IServerList,
  type ISignInSession,
  loadServers,
  managesServers,
  sessionSignInKey,
  startSessionSignIn,
} from "./ToolsPage";
import { Button, inlineButtonVariants } from "./ui/Button";
import { Presence } from "./ui/Presence";

const NoticeServers = createProvider<IServerList>("NoticeServers", { component: true });

export interface ISignInNotice {
  Session: ISignInSession;
  Server: string;
  /** An agent just added the server at the person's request. */
  Requested: boolean;
  /** When the environment raised the notice, in epoch milliseconds. */
  At: number;
}

/** The sign-in a notice asks for, or null for any other item. */
export function signInNotice(item: IWireTurnItem | undefined): ISignInNotice | null {
  if (
    item?.type !== "system_notice" ||
    item.mcpSignIn === undefined ||
    item.providerThreadId === null
  )
    return null;
  return {
    Session: { ThreadId: item.threadId, ProviderThreadId: item.providerThreadId },
    Server: item.mcpSignIn.server,
    Requested: item.mcpSignIn.requested === true,
    At: Date.parse(item.updatedAt),
  };
}

/** What the sign-in dialog needs to sign in to a server through the session that asked. */
export function useSessionSignIn() {
  const dispatch = useDispatch();
  const environment = useProvider(Environment);
  return (server: string, session: ISignInSession): IMcpSignIn => {
    const start = () =>
      dispatch(startSessionSignIn, environment, session, server).catch(() => null);
    return {
      Server: server,
      Start: start,
      Started: start(),
      Complete: (address) => dispatch(completeSessionSignIn, environment, session, server, address),
    };
  };
}

function useNotice(props: { notice: ISignInNotice }) {
  const environment = useEntity(useProvider(Environment));
  const signIn = useSessionSignIn();
  const [signingIn, setSigningIn] = createSignal<IMcpSignIn | null>(null);
  return {
    environment,
    allowed: () => managesServers(environment()),
    // A notice newer than the sign-in means the server needs one again.
    signedIn: () => {
      const { Session, Server, At } = props.notice;
      const at = environment().Local.McpSignIns[sessionSignInKey(Session.ThreadId, Server)];
      return at !== undefined && At <= at;
    },
    begin: () => setSigningIn(signIn(props.notice.Server, props.notice.Session)),
    dialog: () => (
      <Presence when={signingIn()} keyed>
        {(held) => <McpSignInDialog signIn={held()} onClose={() => setSigningIn(null)} />}
      </Presence>
    ),
  };
}

/**
 * Signs in from the notice that says a server needs it. "Turn off" keeps the agent's own server out
 * of T3's sessions without editing its config; a server T3 gives agents offers "Don't ask again".
 */
export function McpSignInAction(props: { notice: ISignInNotice }) {
  const dispatch = useDispatch();
  const environment = useProvider(Environment);
  const notice = useNotice(props);
  const state = notice.environment;
  const server = () => props.notice.Server;
  const settings = () =>
    (state().Replica.Config?.settings as unknown as ServerSettings | undefined) ?? null;
  const save = (patch: object) =>
    dispatch(saveServerSettings, environment, patch as IWireSettingsPatch);
  const canWrite = () => sessionGrantsScope(state().Session, AuthSettingsWriteScope);
  const turnedOff = () => {
    const held = settings();
    return held !== null && isAgentMcpServerOff(held, server());
  };
  // Codex config overrides split keys on every dot, so a dotted name can't be turned off there.
  const agentsOwn = () => {
    const held = settings();
    return held !== null && !isT3McpServer(held, server()) && !server().includes(".");
  };
  const dismissable = () => settings()?.dismissedMcpSignIns?.includes(server()) === false;
  return (
    <Show when={notice.allowed()}>
      <Switch
        fallback={
          <>
            <button
              type="button"
              class={inlineButtonVariants()}
              aria-label={`Sign in to ${server()}`}
              onClick={notice.begin}
            >
              Sign in
            </button>
            <Switch>
              <Match when={canWrite() && agentsOwn()}>
                <button
                  type="button"
                  class={inlineButtonVariants()}
                  aria-label={`Turn off ${server()} for agents in T3 Code`}
                  onClick={() =>
                    void writeAgentMcpServerOff(
                      EnvironmentId.make(state().EnvironmentId),
                      settings()?.disabledAgentMcpServers ?? [],
                      { server: server(), off: true },
                      (disabledAgentMcpServers) => save({ disabledAgentMcpServers }),
                    )
                  }
                >
                  Turn off
                </button>
              </Match>
              <Match when={canWrite() && dismissable()}>
                <button
                  type="button"
                  class={inlineButtonVariants()}
                  aria-label={`Don't ask to sign in to ${server()} again`}
                  onClick={() =>
                    void save({
                      dismissedMcpSignIns: [...(settings()?.dismissedMcpSignIns ?? []), server()],
                    })
                  }
                >
                  Don't ask again
                </button>
              </Match>
            </Switch>
          </>
        }
      >
        <Match when={notice.signedIn()}>
          <span class="shrink-0 text-sm text-success-foreground">Signed in</span>
        </Match>
        <Match when={turnedOff()}>
          <span class="shrink-0 text-sm text-muted-foreground">Turned off</span>
        </Match>
      </Switch>
      {notice.dialog()}
    </Show>
  );
}

function ServerGlyph(props: { icon: string | undefined; large?: boolean }) {
  const size = () => (props.large ? "size-5" : "size-4");
  return (
    <Show
      when={props.icon}
      fallback={<Globe aria-hidden="true" class={`shrink-0 text-muted-foreground ${size()}`} />}
    >
      {(icon) => <img src={icon()} alt="" class={`shrink-0 rounded-sm ${size()}`} />}
    </Show>
  );
}

/** The sign-in that finishes a server an agent just added, settling into a quiet row once done. */
export function McpSignInCard(props: { notice: ISignInNotice }) {
  const dispatch = useDispatch();
  const notice = useNotice(props);
  const reader = useProvider(NoticeServers, () => ({
    EnvironmentId: notice.environment().EnvironmentId,
    ProjectId: null,
    Data: null,
    Error: null,
    Wanted: "",
    Read: null,
  }));
  const list = useEntity(reader);
  onSettled(() => void dispatch(loadServers, reader));
  const listed = () => list().Data?.servers.find(({ name }) => name === props.notice.Server);
  // Another client may have signed T3 in, which serves this thread only through the gateway.
  const signedIn = () =>
    notice.signedIn() || (list().Data?.enabled === true && listed()?.signIn === "signed-in");
  return (
    <>
      <Show
        when={notice.allowed() && !signedIn()}
        fallback={
          <div class="flex min-h-6 min-w-0 items-center gap-1.5 px-0.5 py-0.5 text-sm leading-relaxed text-muted-foreground">
            <span class="inline-flex size-6 flex-none items-center justify-center">
              <ServerGlyph icon={listed()?.icon} />
            </span>
            <span class="truncate">
              {signedIn()
                ? `Signed in to ${props.notice.Server}`
                : `${props.notice.Server} needs a sign-in in T3 Code`}
            </span>
            <Show when={signedIn()}>
              <Check aria-hidden="true" class="size-3.5 shrink-0 text-success-foreground" />
            </Show>
          </div>
        }
      >
        <div class="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4">
          <div class="flex min-w-0 items-center gap-3">
            <span class="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background">
              <ServerGlyph icon={listed()?.icon} large />
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <p class="m-0 truncate text-sm font-medium text-foreground">
                Sign in to {props.notice.Server}
              </p>
              <Show when={listed()?.summary}>
                {(summary) => (
                  <p dir="auto" class="m-0 truncate text-xs text-muted-foreground">
                    {summary()}
                  </p>
                )}
              </Show>
            </div>
            <Button size="xs" class="shrink-0" onClick={notice.begin}>
              Sign in
            </Button>
          </div>
          <p class="m-0 text-sm text-muted-foreground">
            The agent needs this sign-in to use the server. You'll finish it in your browser.
          </p>
        </div>
      </Show>
      {notice.dialog()}
    </>
  );
}
