import {
  AuthTerminalOperateScope,
  type DiscoveredLocalServer,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import Environment from "./Environment";
import { ChevronDown, ChevronUp, Globe, Square } from "./icons";
import LocalServers, {
  followServers,
  serverKey,
  serverUrl,
  stopServer,
  threadServers,
} from "./LocalServers";
import { useBrowserTab } from "./openInBrowser";
import { ICON_ACTION, ROW, SECTION, SUB_HEADING } from "./threadDetailsStyles";
import { Spinner } from "./ui/Spinner";

const PAGE_COUNT = 4;

export function ServerRow(props: {
  server: DiscoveredLocalServer;
  /** Opens it in the browser panel. Undefined where there's none, which leaves a plain link. */
  onOpen: (() => void) | undefined;
  /** Undefined where this server can't be stopped from here. */
  onStop: (() => void) | undefined;
  stopping: boolean;
  /** One of this thread's servers is being stopped. */
  busy: boolean;
  grows: boolean;
}) {
  const detail = () =>
    [props.server.terminal === null ? "Agent" : "Terminal", props.server.processName]
      .filter(Boolean)
      .join(" · ");
  return (
    <li
      class="group/server relative flex items-center rounded-lg"
      data-details-grows={props.grows ? "" : undefined}
    >
      <a
        class={`${ROW} h-auto! min-h-8 py-1.5!`}
        href={serverUrl(props.server.url, location.hostname)}
        target="_blank"
        rel="noopener"
        onClick={(event) => {
          const open = props.onOpen;
          if (
            open === undefined ||
            event.ctrlKey ||
            event.shiftKey ||
            event.metaKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          open();
        }}
        data-tip={
          props.onOpen === undefined
            ? "Open in a new tab"
            : `Open in the browser panel. ${isMacPlatform(navigator.platform) ? "⌘-click" : "Ctrl-click"} for your browser.`
        }
        data-tip-side="left"
      >
        <Globe />
        <span class={`flex min-w-0 flex-1 flex-col gap-0.5 ${props.onStop ? "pe-6" : ""}`}>
          <span class="truncate text-sm leading-4 font-medium text-foreground/85">
            localhost:{props.server.port}
          </span>
          <span class="truncate text-2xs leading-4 font-normal text-muted-foreground">
            {detail()}
          </span>
        </span>
      </a>
      <Show when={props.onStop}>
        {(stop) => (
          <button
            type="button"
            class={`${ICON_ACTION} pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 opacity-0 group-focus-within/server:pointer-events-auto group-focus-within/server:opacity-100 group-hover/server:pointer-events-auto group-hover/server:opacity-100 hover:text-destructive! disabled:cursor-default [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100`}
            aria-label={`Stop localhost:${props.server.port}`}
            data-tip="Stop server"
            data-tip-side="left"
            disabled={props.busy}
            onClick={() => stop()()}
          >
            <Show
              when={props.stopping}
              fallback={<Square aria-hidden="true" class="size-3! fill-current" />}
            >
              <Spinner aria-hidden="true" size="xs" />
            </Show>
          </button>
        )}
      </Show>
    </li>
  );
}

// Follows ThreadServersPanel in apps/web/src/components/chat/ThreadServersPanel.tsx, without its
// port forwarding.
/** Local servers the thread's terminals and agent started. Hidden while none run. */
export function ServersSection(props: { threadId: string }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const held = useProvider(LocalServers, () => ({
    EnvironmentId: environmentState().EnvironmentId,
    ConfiguredUrls: [],
    Stopping: null,
  }));
  const heldState = useEntity(held);
  const dispatch = useDispatch();
  const browser = useBrowserTab();
  onSettled(() => void dispatch(followServers, held));
  const found = useResource(() => heldState(), "Details/Servers");
  const servers = createMemo(() => threadServers(found.value()?.servers ?? [], props.threadId));
  const canStop = () =>
    environmentState().Replica.Config?.environment.capabilities.localServerStop === true &&
    sessionGrantsScope(environmentState().Session, AuthTerminalOperateScope);
  const [count, setCount] = createSignal(PAGE_COUNT);
  const hidden = () => Math.max(0, servers().length - count());
  return (
    <Show when={servers().length > 0}>
      <section class={SECTION} aria-label="Servers">
        <h3 class={SUB_HEADING}>Servers</h3>
        <ul class="m-0 list-none p-0">
          <For each={servers().slice(0, count())} keyed={serverKey}>
            {(server, index) => {
              const pid = () => server().pid;
              return (
                <ServerRow
                  server={server()}
                  grows={index() >= PAGE_COUNT}
                  busy={heldState().Stopping !== null}
                  onOpen={browser.offered() ? () => browser.openServer(server().url) : undefined}
                  stopping={heldState().Stopping === serverKey(server())}
                  onStop={
                    canStop() && pid() !== null
                      ? () => void dispatch(stopServer, held, pid()!, server().port)
                      : undefined
                  }
                />
              );
            }}
          </For>
        </ul>
        <Show when={servers().length > PAGE_COUNT}>
          <button
            type="button"
            class={ROW}
            onClick={() => setCount(hidden() > 0 ? count() + PAGE_COUNT : PAGE_COUNT)}
          >
            <Show when={hidden() > 0} fallback={<ChevronUp />}>
              <ChevronDown />
            </Show>
            <span class="text-muted-foreground">
              {hidden() > 0 ? `Show ${Math.min(hidden(), PAGE_COUNT)} more` : "Show less"}
            </span>
          </button>
        </Show>
      </section>
    </Show>
  );
}
