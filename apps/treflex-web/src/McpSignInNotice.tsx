// Follows McpSignInAction.tsx and McpSignInCard.tsx in apps/web/src/components/chat.
import type { JSX } from "@solidjs/web";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import {
  AuthSettingsWriteScope,
  EnvironmentId,
  type ServerSettings,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { isAgentMcpServerOff, isT3McpServer } from "@t3tools/shared/agentTools";
import { createContext, createSignal, Match, onSettled, Show, Switch, useContext } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import { PRESS_GUARD_MS } from "./ChildThreadApprovals";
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

const BeginSignIn = createContext<(notice: ISignInNotice) => void>();

/** Holds the sign-in a notice starts, so its dialog stays open when the notice's row unmounts. */
export function NoticeSignIns(props: { children: JSX.Element }) {
  const signIn = useSessionSignIn();
  const [signingIn, setSigningIn] = createSignal<IMcpSignIn | null>(null);
  return (
    <BeginSignIn value={({ Server, Session }) => setSigningIn(signIn(Server, Session))}>
      {props.children}
      <Presence when={signingIn()} keyed>
        {(held) => <McpSignInDialog signIn={held()} onClose={() => setSigningIn(null)} />}
      </Presence>
    </BeginSignIn>
  );
}

/**
 * A button that changes a setting for every thread, from a row that new messages push about. It
 * ignores a press until it has stayed where it is for a moment.
 */
function SettledButton(props: { label: string; onPress: () => void; children: JSX.Element }) {
  let button!: HTMLButtonElement;
  let top = 0;
  let movedAt = Infinity;
  onSettled(() => {
    const measure = () => {
      const now = button.getBoundingClientRect();
      // Under half its height, the pointer is still on the button it aimed at.
      if (movedAt !== Infinity && Math.abs(now.top - top) * 2 <= now.height) return;
      top = now.top;
      movedAt = performance.now();
    };
    measure();
    const scroller = button.closest(".messages-timeline-scroll");
    if (scroller === null) return;
    const observer = new ResizeObserver(measure);
    for (const part of [scroller, ...scroller.children])
      observer.observe(part, { box: "border-box" });
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  });
  return (
    <button
      ref={button}
      type="button"
      class={inlineButtonVariants()}
      aria-label={props.label}
      onClick={() => {
        if (performance.now() - movedAt >= PRESS_GUARD_MS) props.onPress();
      }}
    >
      {props.children}
    </button>
  );
}

function useNotice(props: { notice: ISignInNotice }) {
  const environment = useEntity(useProvider(Environment));
  const begin = useContext(BeginSignIn);
  return {
    environment,
    allowed: () => managesServers(environment()),
    // A notice newer than the sign-in means the server needs one again.
    signedIn: () => {
      const { Session, Server, At } = props.notice;
      const at = environment().Local.McpSignIns[sessionSignInKey(Session.ThreadId, Server)];
      return at !== undefined && At <= at;
    },
    begin: () => begin(props.notice),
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
                <SettledButton
                  label={`Turn off ${server()} for agents in T3 Code`}
                  onPress={() =>
                    void writeAgentMcpServerOff(
                      EnvironmentId.make(state().EnvironmentId),
                      settings()?.disabledAgentMcpServers ?? [],
                      { server: server(), off: true },
                      (disabledAgentMcpServers) => save({ disabledAgentMcpServers }),
                    )
                  }
                >
                  Turn off
                </SettledButton>
              </Match>
              <Match when={canWrite() && dismissable()}>
                <SettledButton
                  label={`Don't ask to sign in to ${server()} again`}
                  onPress={() =>
                    void save({
                      dismissedMcpSignIns: [...(settings()?.dismissedMcpSignIns ?? []), server()],
                    })
                  }
                >
                  Don't ask again
                </SettledButton>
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
  );
}
