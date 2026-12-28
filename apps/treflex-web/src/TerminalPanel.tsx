import {
  AuthOrchestrationOperateScope,
  type KeybindingCommand,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { resolveTerminalLinkTarget } from "@t3tools/terminal-ghostty/links";
import { useResource, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";

import Environment, { openInEditor } from "./Environment";
import type { IThreadMenuItem } from "./HeaderActions";
import {
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Search,
  Square,
  SquareSplitHorizontal,
  SquareSplitVertical,
  SquareTerminal,
  Trash2,
  X,
} from "./icons";
import { resolveShortcutCommand, shortcutLabel, withShortcut } from "./keybindings";
import { reachableUrl } from "./LocalServers";
import { useNavigation } from "./navigation";
import { useBrowserTab } from "./openInBrowser";
import { commandScriptId } from "./projectScripts";
import { threadScripts } from "./ScriptEdits";
import { confirmTerminalClose } from "./Settings";
import { CLOSE_TERMINAL_EVENT, type ITerminalOwner } from "./shortcuts";
import Terminal, {
  endShell,
  TerminalShell,
  activateShell,
  addTerminal,
  closeTerminal,
  restartShell,
  setTerminalHeight,
  shellFolder,
  shellLabel,
  toggleTerminal,
  type ITerminal,
  type ITerminalShell,
} from "./Terminal";
import { type ITerminalGroup, MAX_TERMINALS_PER_GROUP, shownGroup } from "./terminalLayout";
import { TerminalMenu } from "./TerminalMenu";
import ThreadSession, { panels } from "./ThreadSession";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Input } from "./ui/Input";
import { ERROR_TEXT } from "./ui/notice";
import { PanelTabCloseButton } from "./ui/PanelTabCloseButton";
import { Presence } from "./ui/Presence";
import { sheetPopupVariants } from "./ui/Sheet";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";

const RECONNECTING = new Set(["connecting", "backoff", "offline", "blocked"]);
const RESTARTABLE = new Set(["exited", "closed", "error"]);

// Follows handleBeforeKey in apps/web/src/components/ThreadTerminalDrawer.tsx, less the thread
// jumps treflex doesn't run. Any other key stays with the shell.
const TERMINAL_PASSED_COMMANDS = new Set<KeybindingCommand>([
  "terminal.toggle",
  "terminal.split",
  "terminal.splitVertical",
  "terminal.new",
  "terminal.close",
  "terminal.previous",
  "terminal.next",
  "diff.toggle",
  "view.reopenClosed",
  "thread.previous",
  "thread.next",
]);

// Follows MIN_DRAWER_HEIGHT and MAX_DRAWER_HEIGHT_RATIO in apps/web/src/components/ThreadTerminalDrawer.tsx.
const MIN_DRAWER_HEIGHT = 180;
const MAX_DRAWER_HEIGHT_RATIO = 0.75;

const DRAWER_COLUMN =
  "relative z-45 flex min-h-0 min-w-0 flex-none flex-col overflow-hidden border-t border-border/80 bg-(--terminal-background) transition-[translate,opacity] duration-(--panel-animation-duration) ease-in-out data-starting-style:translate-y-2 data-starting-style:opacity-0";

const DRAWER_SHEET = `${sheetPopupVariants({ side: "bottom", surface: "terminal" })} pb-(--safe-bottom)`;

const FLOATING_ACTION =
  "p-1 text-foreground/90 transition-colors hover:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-64 aria-disabled:hover:bg-transparent";
const SIDEBAR_ACTION =
  "inline-flex h-full items-center px-1 text-foreground/90 transition-colors hover:bg-accent/70 not-first:border-l not-first:border-border/70 aria-disabled:cursor-not-allowed aria-disabled:opacity-64 aria-disabled:hover:bg-transparent";

function clampHeight(height: number, max: number): number {
  return Math.min(Math.max(Math.round(height), MIN_DRAWER_HEIGHT), max);
}

/** Room the column leaves above the composer, which overlays the timeline. */
function maxDrawerHeight(column: HTMLElement | null): number {
  const windowCap = Math.max(
    MIN_DRAWER_HEIGHT,
    Math.floor(window.innerHeight * MAX_DRAWER_HEIGHT_RATIO),
  );
  if (column === null) return windowCap;
  const header = column.querySelector<HTMLElement>(":scope > header")?.offsetHeight ?? 0;
  const composer = column.querySelector<HTMLElement>(".composer-lane")?.offsetHeight ?? 0;
  return Math.min(windowCap, Math.max(0, column.clientHeight - header - composer));
}

function ActionButton(props: {
  label: string;
  class: string;
  disabled?: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <button
      type="button"
      class={props.class}
      aria-label={props.label}
      aria-disabled={props.disabled === true ? "true" : undefined}
      data-tip={props.label}
      onClick={() => {
        if (props.disabled !== true) props.onClick();
      }}
    >
      {props.children}
    </button>
  );
}

/** The drawer's commands are bound while the terminal has focus. */
function useTerminalShortcut() {
  const navigation = useNavigation();
  return (command: KeybindingCommand) =>
    shortcutLabel(navigation.keybindings(), command, navigator.platform, { terminalFocus: true });
}

/** The shells and their toolbar, in the drawer or a right panel tab. */
const TerminalShells = (props: { onNew: () => void; onHide?: () => void }) => {
  const terminal = useProvider(Terminal);
  const dispatch = useDispatch();
  const terminalState = useEntity(terminal);
  const shortcut = useTerminalShortcut();
  const layout = () => terminalState().Layout;
  const shown = () => shownGroup(layout());
  const hasSidebar = () => layout().TerminalIds.length > 1;
  const groupHeaders = () =>
    layout().Groups.length > 1 || layout().Groups.some((group) => group.TerminalIds.length > 1);
  const splitFull = () => (shown()?.TerminalIds.length ?? 0) >= MAX_TERMINALS_PER_GROUP;
  const activeShell = () => terminalState().Shells[layout().ActiveTerminalId];
  const [findIn, setFindIn] = createSignal<string | null>(null);

  const environment = useProvider(Environment);
  const confirmsClose = useSelect(confirmTerminalClose, environment);
  const [closingId, setClosingId] = createSignal<string | null>(null);
  const closingShell = () => terminalState().Shells[closingId() ?? ""];
  const requestClose = (terminalId: string) => {
    const shell = terminalState().Shells[terminalId];
    if (shell === undefined) return;
    if (confirmsClose()) setClosingId(terminalId);
    else void dispatch(endShell, shell.$Id);
  };
  onSettled(() => {
    const onClose = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== terminal.$Id) return;
      event.preventDefault();
      requestClose(untrack(layout).ActiveTerminalId);
    };
    window.addEventListener(CLOSE_TERMINAL_EVENT, onClose);
    return () => window.removeEventListener(CLOSE_TERMINAL_EVENT, onClose);
  });

  const splitLabel = (direction: string, command: KeybindingCommand) =>
    splitFull()
      ? `Split Terminal ${direction} (max ${MAX_TERMINALS_PER_GROUP} per group)`
      : withShortcut(`Split Terminal ${direction}`, shortcut(command));
  const actions = (style: string) => (
    <>
      <ActionButton
        class={style}
        label="Find"
        disabled={activeShell() === undefined}
        onClick={() => setFindIn(layout().ActiveTerminalId)}
      >
        <Search class="size-3.25" />
      </ActionButton>
      <ActionButton
        class={style}
        label={splitLabel("Horizontally", "terminal.split")}
        disabled={splitFull()}
        onClick={() => void dispatch(addTerminal, terminal, "horizontal")}
      >
        <SquareSplitHorizontal class="size-3.25" />
      </ActionButton>
      <ActionButton
        class={style}
        label={splitLabel("Vertically", "terminal.splitVertical")}
        disabled={splitFull()}
        onClick={() => void dispatch(addTerminal, terminal, "vertical")}
      >
        <SquareSplitVertical class="size-3.25" />
      </ActionButton>
      <ActionButton
        class={style}
        label={withShortcut("New Terminal", shortcut("terminal.new"))}
        onClick={() => props.onNew()}
      >
        <Plus class="size-3.25" />
      </ActionButton>
      <Show when={activeShell()}>
        <ActionButton
          class={style}
          label={withShortcut("Close Terminal", shortcut("terminal.close"))}
          onClick={() => requestClose(layout().ActiveTerminalId)}
        >
          <Trash2 class="size-3.25" />
        </ActionButton>
      </Show>
      <Show when={props.onHide}>
        {(hide) => (
          <ActionButton
            class={style}
            label={withShortcut("Hide terminal", shortcut("terminal.toggle"))}
            onClick={() => hide()()}
          >
            <X class="size-3.25" />
          </ActionButton>
        )}
      </Show>
    </>
  );
  return (
    <>
      <Show when={!hasSidebar()}>
        <div class="pointer-events-none absolute top-2 right-2 z-20">
          <div class="pointer-events-auto inline-flex items-center overflow-hidden rounded-md border border-border/80 bg-background shadow-xs *:not-first:border-l *:not-first:border-border/80">
            {actions(FLOATING_ACTION)}
          </div>
        </div>
      </Show>
      <Show when={terminalState().Error}>
        <p class={`${ERROR_TEXT} flex-none py-1`}>{terminalState().Error}</p>
      </Show>
      <div
        class={`flex min-h-0 w-full flex-1 bg-(--terminal-background) ${hasSidebar() ? "gap-1.5" : ""}`}
      >
        <div
          class="grid min-h-0 min-w-0 flex-1 overflow-hidden"
          style={
            shown()?.SplitDirection === "vertical"
              ? {
                  "grid-template-rows": `repeat(${shown()?.TerminalIds.length ?? 1}, minmax(0, 1fr))`,
                }
              : {
                  "grid-template-columns": `repeat(${shown()?.TerminalIds.length ?? 1}, minmax(0, 1fr))`,
                }
          }
        >
          <For each={shown()?.TerminalIds ?? []}>
            {(terminalId) => (
              <Show when={terminalState().Shells[terminalId]}>
                {(shell) => (
                  <ShellPane
                    state={shell()}
                    vertical={shown()?.SplitDirection === "vertical"}
                    active={terminalId === layout().ActiveTerminalId}
                    finding={findIn() === terminalId}
                    onFind={(open) => setFindIn(open ? terminalId : null)}
                    onActivate={() => void dispatch(activateShell, terminal, terminalId, false)}
                  />
                )}
              </Show>
            )}
          </For>
        </div>
        <Show when={hasSidebar()}>
          <aside class="flex w-36 min-w-36 flex-col border border-border/70 bg-muted/10">
            <div class="flex h-5.5 items-stretch justify-end border-b border-border/70">
              <div class="inline-flex h-full items-stretch any-pointer-coarse:relative any-pointer-coarse:z-30">
                {actions(SIDEBAR_ACTION)}
              </div>
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto px-1 py-1">
              <For each={layout().Groups}>
                {(group) => (
                  <TabGroup
                    group={group}
                    activeId={layout().ActiveTerminalId}
                    header={groupHeaders()}
                    onActivate={(id) => void dispatch(activateShell, terminal, id, true)}
                    onClose={requestClose}
                  />
                )}
              </For>
            </div>
          </aside>
        </Show>
      </div>
      <Presence when={closingShell()}>
        {(shell) => <CloseDialog state={shell()} onClose={() => setClosingId(null)} />}
      </Presence>
    </>
  );
};

const TerminalPanelBody = () => {
  const terminal = useProvider(Terminal);
  const dispatch = useDispatch();
  const terminalState = useEntity(terminal);
  const panelSheet = createMediaQuery(PANEL_SHEET_QUERY);
  let drawer: HTMLElement | undefined;
  const [maxHeight, setMaxHeight] = createSignal(Number.POSITIVE_INFINITY);
  const [dragHeight, setDragHeight] = createSignal<number | null>(null);
  const height = () => clampHeight(dragHeight() ?? terminalState().Height, maxHeight());
  onSettled(() => {
    const column = drawer?.parentElement ?? null;
    const measure = () => setMaxHeight(maxDrawerHeight(column));
    measure();
    const observer = new ResizeObserver(measure);
    if (column !== null) observer.observe(column);
    const composer = column?.querySelector(".composer-lane");
    if (composer) observer.observe(composer);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  });
  let drag: { pointerId: number; startY: number; startHeight: number } | null = null;
  const onResizeDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startY: event.clientY, startHeight: height() };
  };
  const onResizeMove = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    event.preventDefault();
    setDragHeight(clampHeight(drag.startHeight + (drag.startY - event.clientY), maxHeight()));
  };
  const onResizeEnd = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (drag?.pointerId !== event.pointerId) return;
    const start = drag.startHeight;
    drag = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    const next = dragHeight();
    setDragHeight(null);
    // A drag that ends where it started keeps the stored height, which may be above today's cap.
    if (next !== null && next !== start) void dispatch(setTerminalHeight, terminal, next);
  };

  return (
    <aside
      ref={(element) => {
        drawer = element;
        enterPanel(element);
      }}
      class={panelSheet() ? DRAWER_SHEET : DRAWER_COLUMN}
      style={panelSheet() ? undefined : { height: `${height()}px` }}
      data-terminal-owner={"drawer" satisfies ITerminalOwner}
      data-thread-terminal-drawer
    >
      <Show when={!panelSheet()}>
        <div
          class="absolute inset-x-0 top-0 z-20 h-1.5 cursor-row-resize touch-none any-pointer-coarse:h-4"
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeEnd}
          onLostPointerCapture={onResizeEnd}
        />
      </Show>
      <TerminalShells
        onNew={() => void dispatch(addTerminal, terminal, null)}
        onHide={() => void dispatch(closeTerminal, terminal)}
      />
    </aside>
  );
};
export const TerminalPanel = (props: { state: ITerminal }) => {
  return (
    <Terminal value={props.state}>
      <TerminalPanelBody />
    </Terminal>
  );
};

/** The drawer's item in a thread's or a new thread's actions menu. */
export function useTerminalMenuItem(): () => IThreadMenuItem[] {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  const navigation = useNavigation();
  const dispatch = useDispatch();
  return () =>
    sessionPanels().Terminal
      ? [
          {
            Label: "Terminal",
            On: sessionState().Terminal.Open,
            Shortcut: navigation.shortcut("terminal.toggle"),
            Run: () => void dispatch(toggleTerminal, sessionState().Terminal.$Id),
          },
        ]
      : [];
}

/** A terminal in a right panel tab. */
export const TerminalTab = (props: { state: ITerminal; onNew: () => void }) => {
  return (
    <Terminal value={props.state}>
      <div
        class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-(--terminal-background)"
        data-terminal-owner={"right-panel" satisfies ITerminalOwner}
      >
        <TerminalShells onNew={props.onNew} />
      </div>
    </Terminal>
  );
};

// Follows confirmTerminalClose in apps/web/src/lib/terminalCloseConfirm.ts.
export function ConfirmTerminalClose(props: {
  /** The names of the shells it would end. */
  shells: readonly string[];
  onConfirm: () => void;
  onClose: () => void;
}) {
  const one = () => props.shells.length === 1;
  return (
    <ConfirmDialog
      question={
        one() ? `Close terminal "${props.shells[0]}"?` : `Close ${props.shells.length} terminals?`
      }
      consequence={
        one()
          ? "This stops the running process and clears its history."
          : `This stops their running processes and clears their histories: ${props.shells.map((name) => `"${name}"`).join(", ")}.`
      }
      action="Confirm"
      onConfirm={props.onConfirm}
      onClose={props.onClose}
    />
  );
}

const CloseDialogBody = (props: { onClose: () => void }) => {
  const shell = useProvider(TerminalShell);
  const dispatch = useDispatch();
  const label = useSelect(shellLabel, shell);
  return (
    <ConfirmTerminalClose
      shells={[label()]}
      onConfirm={() => void dispatch(endShell, shell)}
      onClose={props.onClose}
    />
  );
};
const CloseDialog = (props: { onClose: () => void } & { state: ITerminalShell }) => {
  return (
    <TerminalShell value={props.state}>
      <CloseDialogBody {...props} />
    </TerminalShell>
  );
};

function TabGroup(props: {
  group: ITerminalGroup;
  activeId: string;
  header: boolean;
  onActivate: (terminalId: string) => void;
  onClose: (terminalId: string) => void;
}) {
  const terminal = useProvider(Terminal);
  const terminalState = useEntity(terminal);
  const active = () => props.group.TerminalIds.includes(props.activeId);
  const split = () => props.group.TerminalIds.length > 1;
  const label = () =>
    !split() ? "Single" : props.group.SplitDirection === "vertical" ? "Stacked" : "Side by side";
  return (
    <div class="pb-0.5">
      <Show when={props.header}>
        <button
          type="button"
          class={`flex h-5.5 w-full cursor-pointer items-center gap-1 rounded px-1.5 text-2xs ${
            active()
              ? "bg-accent/50 text-foreground"
              : "text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          }`}
          onClick={() =>
            props.onActivate(active() ? props.activeId : (props.group.TerminalIds[0] ?? ""))
          }
        >
          <Show when={split()} fallback={<Square class="size-3 shrink-0" />}>
            <Show
              when={props.group.SplitDirection === "vertical"}
              fallback={<SquareSplitHorizontal class="size-3 shrink-0" />}
            >
              <SquareSplitVertical class="size-3 shrink-0" />
            </Show>
          </Show>
          <span class="min-w-0 flex-1 truncate text-left">{label()}</span>
          <span class="text-3xs text-muted-foreground/70 tabular-nums">
            {props.group.TerminalIds.length}
          </span>
        </button>
      </Show>
      <div class="flex flex-col gap-0.5">
        <For each={props.group.TerminalIds}>
          {(terminalId) => (
            <Show when={terminalState().Shells[terminalId]}>
              {(shell) => (
                <TabRow
                  state={shell()}
                  active={terminalId === props.activeId}
                  onActivate={() => props.onActivate(terminalId)}
                  onClose={() => props.onClose(terminalId)}
                />
              )}
            </Show>
          )}
        </For>
      </div>
    </div>
  );
}

interface ITabRowProps {
  active: boolean;
  onActivate: () => void;
  onClose: () => void;
}

const TabRowBody = (props: ITabRowProps) => {
  const shell = useProvider(TerminalShell);
  const shortcut = useTerminalShortcut();
  const label = useSelect(shellLabel, shell);
  const closeLabel = () => {
    return withShortcut(`Close ${label()}`, props.active ? shortcut("terminal.close") : null);
  };
  return (
    <div
      class={`group/tab flex h-6 w-full cursor-pointer items-center gap-0.5 rounded-md pl-1.5 text-xs ${
        props.active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
      }`}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onActivate();
      }}
    >
      <PanelTabCloseButton label={closeLabel()} onClick={props.onClose}>
        <SquareTerminal class="size-3 shrink-0" />
      </PanelTabCloseButton>
      <button
        type="button"
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 self-stretch pr-2 text-left"
        aria-pressed={props.active ? "true" : "false"}
        onClick={() => props.onActivate()}
      >
        <span class="truncate">{label()}</span>
      </button>
    </div>
  );
};
const TabRow = (props: ITabRowProps & { state: ITerminalShell }) => {
  return (
    <TerminalShell value={props.state}>
      <TabRowBody {...props} />
    </TerminalShell>
  );
};

const ShellPaneBody = (props: {
  vertical: boolean;
  active: boolean;
  finding: boolean;
  onFind: (open: boolean) => void;
  onActivate: () => void;
}) => {
  const shell = useProvider(TerminalShell);
  const dispatch = useDispatch();
  const shellState = useEntity(shell);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const navigation = useNavigation();
  const live = useResource(() => shellState(), "Terminal/Session");
  const status = () => {
    const held = live.status();
    if (held.state === "ended") return "error";
    if (held.state === "live" && RECONNECTING.has(held.detail ?? "")) return "reconnecting";
    return shellState().Status ?? "starting";
  };
  const error = () => {
    const held = live.status();
    return shellState().Error ?? (held.state === "ended" ? held.reason : undefined);
  };
  const scripts = useSelect(threadScripts, shell);
  const passKey = (event: KeyboardEvent) => {
    const command = resolveShortcutCommand(
      event,
      navigation.keybindings(),
      { terminalFocus: true, editableFocus: true, composerFocus: false },
      navigator.platform,
    );
    if (command === null) return false;
    if (TERMINAL_PASSED_COMMANDS.has(command)) return true;
    const scriptId = commandScriptId(command);
    return scriptId !== null && scripts().some((script) => script.id === scriptId);
  };
  const browser = useBrowserTab();
  const folder = useSelect(shellFolder, shell);
  const resolvePath = (text: string) => {
    if (!sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)) return null;
    const config = environmentState().Replica.Config;
    return resolveTerminalLinkTarget(text, folder(), config?.hostname, config?.homeDirectory);
  };
  // Follows useOpenInSystemBrowser in apps/web/src/browser/useOpenInSystemBrowser.ts.
  const openOutside = (url: string) => {
    const reachable = reachableUrl(url, location.hostname);
    if (reachable !== null) {
      window.open(reachable, "_blank", "noopener,noreferrer");
      return;
    }
    const { port, protocol } = new URL(url);
    live
      .value()
      ?.print(
        `localhost:${port || (protocol === "https:" ? 443 : 80)} runs on another machine, and port forwarding isn't available for it right now.`,
      );
  };
  const openLink = (kind: "url" | "path", text: string, outside: boolean) => {
    if (kind === "url") {
      if (!outside && browser.takesLink(text)) browser.followLink(text, () => openOutside(text));
      else openOutside(text);
      return;
    }
    const target = resolvePath(text);
    if (target !== null)
      void dispatch(
        openInEditor,
        environment,
        target,
        shellState().Launch.ProjectRoot,
        "Unable to open path",
      );
  };
  const [results, setResults] = createSignal<{ Index: number; Count: number } | null>(null);
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(
    () => [live.value(), host()] as const,
    ([view, element]) => {
      if (view === undefined || element === undefined) return;
      return view.mount(element, {
        focus: untrack(() => shellState().FocusOnMount),
        passKey,
        windowsHost: () => environmentState().Replica.Config?.environment.platform.os === "windows",
        resolvePath,
        openLink,
        openFind: () => props.onFind(true),
        findResults: (index, count) => setResults({ Index: index, Count: count }),
      });
    },
  );
  createEffect(
    () => props.finding,
    (finding) => {
      if (finding) return;
      untrack(() => live.value())?.clearFind();
      setResults(null);
    },
  );
  onCleanup(() => {
    if (!props.finding) return;
    live.value()?.clearFind();
    props.onFind(false);
  });
  const closeFind = () => {
    props.onFind(false);
    live.value()?.focus();
  };
  return (
    <div
      class={`relative flex min-h-0 min-w-0 flex-col ${
        props.vertical ? "border-t first:border-t-0" : "border-l first:border-l-0"
      } ${props.active ? "border-border" : "border-border/70"}`}
      onPointerDown={() => {
        if (!props.active) props.onActivate();
      }}
    >
      <Show when={status() !== "running"}>
        <div class="absolute bottom-2 left-3 z-10 flex items-center gap-1.5 rounded-md bg-(--terminal-background) text-[0.75rem] text-muted-foreground">
          <span>{status()}</span>
          <Show when={RESTARTABLE.has(status())}>
            <Button variant="outline" size="xs" onClick={() => void dispatch(restartShell, shell)}>
              <RotateCcw />
              Restart
            </Button>
          </Show>
        </div>
      </Show>
      <Show when={error()}>
        <p class={`${ERROR_TEXT} flex-none py-1`}>{error()}</p>
      </Show>
      <Show when={props.finding}>
        <FindBar
          results={results()}
          onQuery={(query, direction) => live.value()?.find(query, direction)}
          onClose={closeFind}
        />
      </Show>
      <div
        class="terminal-host min-h-0 flex-1 overflow-hidden bg-(--terminal-background)"
        ref={setHost}
      />
      <TerminalMenu host={host()} view={live.value()} />
    </div>
  );
};
const ShellPane = (
  props: {
    vertical: boolean;
    active: boolean;
    finding: boolean;
    onFind: (open: boolean) => void;
    onActivate: () => void;
  } & { state: ITerminalShell },
) => {
  return (
    <TerminalShell value={props.state}>
      <ShellPaneBody {...props} />
    </TerminalShell>
  );
};

function FindBar(props: {
  results: { Index: number; Count: number } | null;
  onQuery: (query: string, direction: "typed" | "next" | "previous") => void;
  onClose: () => void;
}) {
  const [query, setQuery] = createSignal("");
  const [input, setInput] = createSignal<HTMLInputElement>();
  onSettled(() => untrack(input)?.focus());
  const count = () => {
    const held = props.results;
    if (held === null || query() === "") return "";
    if (held.Count === 0) return "No results";
    return held.Index < 0 ? `${held.Count}+` : `${held.Index + 1} of ${held.Count}`;
  };
  return (
    <div class="absolute right-2 bottom-2 z-20 flex items-center gap-1 rounded-md border border-border/80 bg-background p-1 shadow-xs">
      <Input
        size="compact"
        type="search"
        class="w-44"
        placeholder="Find"
        aria-label="Find in terminal"
        value={query()}
        ref={setInput}
        onInput={(event) => {
          setQuery(event.currentTarget.value);
          props.onQuery(event.currentTarget.value, "typed");
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            props.onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            props.onQuery(query(), event.shiftKey ? "previous" : "next");
          }
        }}
      />
      <span class="min-w-14 text-center text-[0.6875rem] text-muted-foreground tabular-nums">
        {count()}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Previous match"
        data-tip="Previous match (Shift+Enter)"
        disabled={query() === ""}
        onClick={() => props.onQuery(query(), "previous")}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Next match"
        data-tip="Next match (Enter)"
        disabled={query() === ""}
        onClick={() => props.onQuery(query(), "next")}
      >
        <ChevronDown />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Close find"
        data-tip="Close (Escape)"
        onClick={() => props.onClose()}
      >
        <X />
      </Button>
    </div>
  );
}
