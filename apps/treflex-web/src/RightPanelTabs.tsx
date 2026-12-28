import type { JSX } from "@solidjs/web";
import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { fileBasename } from "@t3tools/shared/path";
import { textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { browserTabTitle, pageOf, tabUrl } from "./Browser";
import { BrowserProfileItems } from "./BrowserProfiles";
import { copyText } from "./clipboard";
import { renameDevice } from "./DeviceTabs";
import Environment, { openSideThread } from "./Environment";
import { fileDraftKey } from "./FileDrafts";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Earth,
  FileDiff,
  Files,
  Link2,
  Maximize2,
  MessagesSquare,
  Minimize2,
  PanelRight,
  Plus,
  Smartphone,
  SquareTerminal,
} from "./icons";
import { shortcutLabel, withShortcut } from "./keybindings";
import { FileIcon } from "./Markdown";
import { useNavigation } from "./navigation";
import { IssueStateIcon } from "./issueLook";
import { AndroidIcon, AppleIcon } from "./platformIcons";
import { PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import {
  type IDeviceTarget,
  type IRightPanel,
  isPreviewTab,
  type ISurface,
  surfaceId,
  surfaceOf,
} from "./RightPanel";
import { confirmTerminalClose } from "./Settings";
import { statusInput, subagentRequests } from "./Shell";
import { CLOSE_SELECTED_TABS_EVENT, OPEN_SURFACE_MENU_EVENT } from "./shortcuts";
import { SidebarToggle } from "./Sidebar";
import { SURFACE_ICONS } from "./SurfaceLauncher";
import { subagentsTab } from "./subagentsOverview";
import { type ISurfaceAction, type ISurfaceKind, shortcutAction } from "./surfaces";
import { createTabDrag } from "./tabDrag";
import { terminalTabLabels } from "./Terminal";
import { ConfirmTerminalClose } from "./TerminalPanel";
import ThreadSession, {
  closeSurfaces,
  hideRightPanel,
  keepFile,
  moveSurfaces,
  openBrowserTab,
  panels,
  showSurface,
  toggleMaximized,
} from "./ThreadSession";
import { Button } from "./ui/Button";
import {
  MenuItem,
  MenuPopup,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  openMenuFromKeys,
} from "./ui/Menu";
import { PanelTabCloseButton } from "./ui/PanelTabCloseButton";
import { Presence } from "./ui/Presence";
import { ScrollArea } from "./ui/ScrollArea";
import { toastManager } from "./ui/toastStore";
import { Toggle } from "./ui/Toggle";
import { hoverCard } from "./ui/Tooltip";
import { longPress } from "./viewport";

// Follows apps/web/src/components/RightPanelTabs.tsx and RightPanelMaximizeControl in
// apps/web/src/components/chat/PanelLayoutControls.tsx.

const TAB =
  "group/tab relative isolate flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-0.5 rounded-md pr-2 pl-1.5 text-xs select-none data-dragging:z-10";
const TAB_LOOK = {
  idle: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
  active:
    "bg-accent text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
  selected:
    "bg-primary/15 text-foreground ring-1 ring-inset ring-primary/50 hover:bg-primary/20 forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
};

const BAR =
  "flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 bg-background pr-3 pl-2 data-maximized:in-[.sidebar-collapsed]:pl-(--workspace-controls-left)";

type ITabState = "needs approval" | "needs input" | "running";

// Chromium on Linux pastes the primary selection unless the middle button's mouseup is cancelled.
const preventMiddleButton = (event: MouseEvent) => {
  if (event.button === 1) event.preventDefault();
};

function useTabInfo() {
  const environmentState = useEntity(useProvider(Environment));
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const terminals = useSelect(terminalTabLabels, session);
  const subagents = useSelect(subagentsTab, session);
  const browserTab = (tabId: string) => sessionState().Browser.Tabs[tabId] ?? null;
  const shellState = () => environmentState().Replica.Shell;
  const requests = useSelect(subagentRequests, shellState);
  const threadOf = (threadId: string) =>
    shellState().Threads[threadId] ??
    environmentState().Replica.OpenThreads[threadId]?.Thread ??
    null;
  return {
    title: (surface: ISurface): string => {
      if (surface.Kind === "terminal") return terminals()[surfaceId(surface)]?.[0] ?? "Terminal";
      if (surface.Kind === "diff") return "Diff";
      if (surface.Kind === "files") return "Files";
      if (surface.Kind === "browser") return browserTabTitle(browserTab(surface.TabId));
      if (surface.Kind === "device") return surface.Title ?? surface.Target?.Name ?? "Device";
      if (surface.Kind === "pullRequests") return "Linked items";
      if (surface.Kind === "issue")
        return surface.Panel.Detail?.displayKey ?? surface.Panel.DisplayKey;
      if (surface.Kind === "subagents") return "Subagents";
      if (surface.Kind === "pullRequest") return `#${surface.Panel.Reference.Number}`;
      if (surface.Kind === "file") {
        const { Source } = surface.Panel;
        return Source.Kind === "attachment"
          ? Source.Name
          : fileBasename(Source.Path) || Source.Path;
      }
      const thread = threadOf(surface.ThreadId);
      if (thread === null) return "Thread";
      return thread.lineage.sideChat === true
        ? thread.title
        : formatSubagentDisplayTitle(thread.title);
    },
    unsaved: (surface: ISurface): boolean =>
      surface.Kind === "file" &&
      surface.Panel.Source.Kind === "workspace" &&
      environmentState().Local.FileDrafts[fileDraftKey(surface.Panel.Source)] !== undefined,
    favicon: (tabId: string): string | null => {
      const tab = browserTab(tabId);
      return tab === null ? null : faviconUrlForOrigin(tabUrl(tab), 32);
    },
    sideChat: (threadId: string) => threadOf(threadId)?.lineage.sideChat === true,
    state: (surface: ISurface): ITabState | null => {
      if (surface.Kind === "subagents") {
        const status = subagents().Status;
        return status === "approval"
          ? "needs approval"
          : status === "user_input"
            ? "needs input"
            : status;
      }
      if (surface.Kind !== "thread") return null;
      const thread = shellState().Threads[surface.ThreadId];
      if (thread === undefined) return null;
      const input = statusInput(thread, requests()[surface.ThreadId]);
      if (input.hasPendingApprovals || input.pendingSubagentRequest === "approval")
        return "needs approval";
      if (input.hasPendingUserInput || input.pendingSubagentRequest === "user_input")
        return "needs input";
      return threadRuntimeIsActive(input.runtime) ? "running" : null;
    },
  };
}

type ITabInfo = ReturnType<typeof useTabInfo>;

/** What the tabs say in a panel that holds only pull requests. */
export const PULL_REQUEST_TABS: ITabInfo = {
  title: (surface) =>
    surface.Kind === "pullRequest" ? `#${surface.Panel.Reference.Number}` : "Pull request",
  unsaved: () => false,
  favicon: () => null,
  sideChat: () => false,
  state: () => null,
};

function BrowserTabIcon(props: { favicon: string | null }) {
  const [failed, setFailed] = createSignal<string | null>(null);
  return (
    <Show
      when={props.favicon !== failed() && props.favicon}
      fallback={<Earth class="size-3 shrink-0" />}
    >
      {(source) => (
        <img
          src={source()}
          alt=""
          aria-hidden="true"
          draggable={false}
          class="size-3 shrink-0 rounded-sm object-contain"
          onError={() => setFailed(source())}
        />
      )}
    </Show>
  );
}

function DeviceTabTip(props: { title: string; target: IDeviceTarget }) {
  const environmentState = useEntity(useProvider(Environment));
  const state = () => environmentState().Local.Devices.State;
  const host = () => state()?.hosts.find((held) => held.id === props.target.HostId);
  const device = () =>
    state()?.devices.find(
      (held) => held.hostId === props.target.HostId && held.id === props.target.DeviceId,
    );
  return (
    <div class="flex flex-col gap-0.5">
      <span dir={textDirection(props.title)}>{props.title}</span>
      <span class="text-muted-foreground">
        {host()?.label ?? "Device host"} ·{" "}
        {device()?.version ?? (props.target.Platform === "ios" ? "iOS" : "Android")}
      </span>
    </div>
  );
}

function TabNameField(props: { title: string; onDone: (title: string) => void }) {
  const held = untrack(() => props.title);
  return (
    <input
      aria-label="Device tab name"
      dir={textDirection(held) ?? "auto"}
      class="w-24 min-w-0 rounded-sm bg-background px-1 outline-none ring-1 ring-inset ring-ring"
      value={held}
      ref={(element) => {
        // The menu that asked for this gives focus back as it closes, which would end the rename.
        requestAnimationFrame(() => {
          element.focus();
          element.select();
        });
      }}
      onInput={(event) => {
        event.currentTarget.dir = textDirection(event.currentTarget.value) ?? "auto";
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={(event) => props.onDone(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") event.currentTarget.value = held;
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
    />
  );
}

function Tab(props: {
  id: string;
  surface: ISurface;
  info: ITabInfo;
  active: boolean;
  selected: boolean;
  drag: ReturnType<typeof createTabDrag>;
  renaming: boolean;
  onActivate: (extend: boolean) => void;
  /** Its name was double-clicked. */
  onKeep: () => void;
  onRenamed: (title: string) => void;
  onClose: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const title = createMemo(() => props.info.title(props.surface));
  const state = createMemo(() => props.info.state(props.surface));
  const press = longPress((x, y) => props.onMenu(x, y));
  const target = untrack(() => (props.surface.Kind === "device" ? props.surface.Target : null));
  const deviceTip =
    target === null
      ? undefined
      : hoverCard(DeviceTabTip, {
          get title() {
            return title();
          },
          target,
        });
  const activate = (event: MouseEvent) => {
    if (!press.swallowsClick()) props.onActivate(event.shiftKey);
  };
  const transform = () => {
    const shift = props.drag.shift(props.id);
    return shift === 0 ? undefined : `translateX(${shift}px)`;
  };
  return (
    <div
      data-tab-id={props.id}
      data-active-tab={props.active ? "true" : "false"}
      data-dragging={props.drag.dragging(props.id) ? "" : undefined}
      class={`${TAB} ${TAB_LOOK[props.selected ? "selected" : props.active ? "active" : "idle"]}`}
      style={{
        transform: transform(),
        transition:
          props.drag.active() && !props.drag.dragging(props.id)
            ? "transform 200ms ease"
            : undefined,
      }}
      onPointerDown={(event) => {
        if (props.renaming) return;
        press.onPointerDown(event);
        props.drag.onPointerDown(event, props.id);
      }}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onClick={(event) => {
        if (event.target === event.currentTarget) activate(event);
      }}
      onMouseDown={preventMiddleButton}
      onMouseUp={preventMiddleButton}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        press.onPointerCancel();
        props.onMenu(event.clientX, event.clientY);
      }}
    >
      <PanelTabCloseButton
        label={`Close ${title()}`}
        onClick={() => {
          if (!press.swallowsClick()) props.onClose();
        }}
      >
        <Switch>
          <Match when={props.surface.Kind === "diff"}>
            <FileDiff class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "terminal"}>
            <SquareTerminal class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "files"}>
            <Files class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "browser" ? props.surface.TabId : null}>
            {(tabId) => <BrowserTabIcon favicon={props.info.favicon(tabId())} />}
          </Match>
          <Match when={props.surface.Kind === "device" && props.surface.Target?.Platform === "ios"}>
            <AppleIcon class="size-3 shrink-0" />
          </Match>
          <Match
            when={props.surface.Kind === "device" && props.surface.Target?.Platform === "android"}
          >
            <AndroidIcon class="size-3 shrink-0" />
          </Match>
          <Match when={props.surface.Kind === "device"}>
            <Smartphone class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "pullRequests"}>
            <Link2 class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "pullRequest" ? props.surface.Panel : null}>
            {(panel) => <PullRequestIcon look={pullRequestLook(panel().Detail)} class="size-3" />}
          </Match>
          <Match when={props.surface.Kind === "issue" ? props.surface.Panel : null}>
            {(panel) => <IssueStateIcon state={panel().Detail?.state ?? null} class="size-3" />}
          </Match>
          <Match when={props.surface.Kind === "file"}>
            <FileIcon path={title()} class="size-3" />
            <Show when={props.info.unsaved(props.surface)}>
              <span
                data-unsaved
                class="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-current"
                aria-hidden="true"
              />
            </Show>
          </Match>
          <Match when={props.surface.Kind === "subagents"}>
            <Bot class="size-3" />
          </Match>
          <Match when={props.surface.Kind === "thread" ? props.surface.ThreadId : null}>
            {(threadId) => (
              <Show when={props.info.sideChat(threadId())} fallback={<Bot class="size-3" />}>
                <MessagesSquare class="size-3" />
              </Show>
            )}
          </Match>
        </Switch>
        <Show when={state()}>
          {(held) => (
            <span
              class={`absolute -top-0.5 -right-0.5 size-1.5 rounded-full ${held() === "running" ? "bg-muted-foreground" : "bg-info"}`}
              aria-hidden="true"
            />
          )}
        </Show>
      </PanelTabCloseButton>
      <Show
        when={!props.renaming}
        fallback={<TabNameField title={title()} onDone={(name) => props.onRenamed(name)} />}
      >
        <button
          type="button"
          ref={deviceTip}
          class="flex min-w-0 cursor-pointer items-center before:absolute before:inset-0 before:-z-10 before:rounded-md"
          aria-pressed={props.active || props.selected ? "true" : "false"}
          aria-label={state() === null ? undefined : `${title()}, ${state()}`}
          data-tip={title()}
          data-tip-variant={deviceTip === undefined ? undefined : "default"}
          onClick={activate}
          onDblClick={(event) => {
            if (!event.shiftKey) props.onKeep();
          }}
        >
          <span class={`truncate ${isPreviewTab(props.surface) ? "italic" : ""}`} dir="auto">
            {title()}
          </span>
        </button>
      </Show>
    </div>
  );
}

function AddSurfaceItems(props: {
  actions: readonly ISurfaceAction[];
  onRun: (kind: ISurfaceKind) => void;
}) {
  onSettled(() => {
    // Captured on the window: the menu's own typeahead would take the letter first.
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const action = shortcutAction(props.actions, event, target);
      if (action === null) return;
      event.preventDefault();
      event.stopPropagation();
      props.onRun(action.Kind);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });
  return (
    <For each={props.actions}>
      {(action) => (
        <Show
          when={action.Kind === "browser" && action.Unavailable === null}
          fallback={
            <div data-tip={action.Unavailable ?? undefined} data-tip-side="left">
              <MenuItem
                disabled={action.Unavailable !== null}
                aria-keyshortcuts={action.Shortcut}
                onClick={() => props.onRun(action.Kind)}
              >
                {SURFACE_ICONS[action.Kind]()}
                {action.Label}
                <MenuShortcut>{action.Shortcut}</MenuShortcut>
              </MenuItem>
            </div>
          }
        >
          <MenuSub>
            <MenuSubTrigger
              aria-keyshortcuts={action.Shortcut}
              onPress={() => props.onRun(action.Kind)}
            >
              {SURFACE_ICONS[action.Kind]()}
              {action.Label}
              <MenuShortcut>{action.Shortcut}</MenuShortcut>
            </MenuSubTrigger>
            <MenuSubPopup>
              <BrowserProfileItems />
            </MenuSubPopup>
          </MenuSub>
        </Show>
      )}
    </For>
  );
}

function AddSurfaceButton(props: {
  actions: readonly ISurfaceAction[];
  onAdd: (kind: ISurfaceKind) => void;
}) {
  const navigation = useNavigation();
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  onSettled(() => {
    const onOpen = (event: Event) => {
      event.preventDefault();
      button()?.focus();
      setOpen(true);
    };
    window.addEventListener(OPEN_SURFACE_MENU_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SURFACE_MENU_EVENT, onOpen);
  });
  return (
    <>
      <Button
        ref={setButton}
        variant="ghost-muted"
        size="icon-xs"
        class="shrink-0"
        aria-label="Add panel surface"
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip={withShortcut(
          "Add panel surface",
          shortcutLabel(navigation.keybindings(), "rightPanel.new", navigator.platform, {
            rightPanelOpen: true,
          }),
        )}
        data-tip-side="bottom"
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <Plus class="size-3.5" />
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup
            anchor={anchor()}
            align="start"
            side="bottom"
            sideOffset={6}
            onClose={() => setOpen(false)}
          >
            <AddSurfaceItems
              actions={props.actions}
              onRun={(kind) => {
                setOpen(false);
                props.onAdd(kind);
              }}
            />
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

interface ITabMenu {
  Id: string;
  X: number;
  Y: number;
}

function DuplicateBrowserTab(props: { tabId: string }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const available = useSelect(panels, session);
  const dispatch = useDispatch();
  const tab = () => sessionState().Browser.Tabs[props.tabId];
  return (
    <MenuItem
      disabled={!available().Browser || tab() === undefined}
      onClick={() => void dispatch(openBrowserTab, session, pageOf(tab()!), props.tabId)}
    >
      Duplicate
    </MenuItem>
  );
}

function TabMenu(props: {
  menu: ITabMenu;
  order: readonly string[];
  selected: readonly string[];
  surface: ISurface;
  onKeep: (id: string) => void;
  onRename: (id: string) => void;
  onCloseTabs: (ids: string[]) => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const id = () => props.menu.Id;
  const copyPath = (path: string) =>
    void copyText(path).then((copied) => {
      if (copied) return;
      toastManager.add({
        type: "error",
        title: "Failed to copy path",
        description: "The browser refused the copy.",
      });
    });
  const thread = () => (props.surface.Kind === "thread" ? props.surface.ThreadId : null);
  const path = () => {
    const source = props.surface.Kind === "file" ? props.surface.Panel.Source : null;
    return source?.Kind === "workspace"
      ? formatFilePathForClipboard(resolvePathLinkTarget(source.Path, source.Cwd))
      : null;
  };
  return (
    <MenuPopup
      anchor={{ X: props.menu.X, Y: props.menu.Y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Tab actions"
      onClose={props.onClose}
    >
      <Show when={thread()}>
        {(threadId) => (
          <MenuItem onClick={() => void dispatch(openSideThread, environment, threadId(), "main")}>
            Open in main view
          </MenuItem>
        )}
      </Show>
      <Show when={isPreviewTab(props.surface)}>
        <MenuItem onClick={() => props.onKeep(id())}>Keep open</MenuItem>
      </Show>
      <Show when={props.surface.Kind === "device"}>
        <MenuItem onClick={() => props.onRename(id())}>Rename</MenuItem>
      </Show>
      <Show when={path()}>
        {(held) => <MenuItem onClick={() => copyPath(held())}>Copy path</MenuItem>}
      </Show>
      <Show when={props.surface.Kind === "browser" ? props.surface.TabId : null}>
        {(tabId) => <DuplicateBrowserTab tabId={tabId()} />}
      </Show>
      <Show
        when={props.selected.includes(id())}
        fallback={<MenuItem onClick={() => props.onCloseTabs([id()])}>Close</MenuItem>}
      >
        <MenuItem onClick={() => props.onCloseTabs([...props.selected])}>
          Close selected tabs
        </MenuItem>
      </Show>
      <MenuItem
        disabled={props.order.length <= 1}
        onClick={() => props.onCloseTabs(props.order.filter((held) => held !== id()))}
      >
        Close others
      </MenuItem>
      <MenuItem
        disabled={props.order.at(-1) === id()}
        onClick={() => props.onCloseTabs(props.order.slice(props.order.indexOf(id()) + 1))}
      >
        Close to the right
      </MenuItem>
      <MenuItem onClick={() => props.onCloseTabs([...props.order])}>Close all</MenuItem>
    </MenuPopup>
  );
}

interface IStripScroll {
  Overflow: boolean;
  Left: boolean;
  Right: boolean;
}

/** Scrolls the strip by wheel and arrow, and tells which way it can still go. */
function createStripScroll() {
  const [scroll, setScroll] = createSignal<IStripScroll>(
    { Overflow: false, Left: false, Right: false },
    {
      equals: (left, right) =>
        left.Overflow === right.Overflow && left.Left === right.Left && left.Right === right.Right,
    },
  );
  const [viewport, setViewport] = createSignal<HTMLElement>();
  let strip: HTMLElement | undefined;
  onSettled(() => {
    const outer = strip;
    const held = outer?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (outer === undefined || held == null) return;
    const update = () => {
      // The arrows take room only while the tabs overflow, so the whole strip is the measure.
      const overflow = held.scrollWidth - outer.clientWidth > 1;
      setScroll({
        Overflow: overflow,
        Left: overflow && held.scrollLeft > 1,
        Right: overflow && held.scrollLeft + held.clientWidth < held.scrollWidth - 1,
      });
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? held.clientWidth
            : 1;
      const before = held.scrollLeft;
      held.scrollLeft += event.deltaY * unit;
      if (held.scrollLeft !== before) event.preventDefault();
    };
    const observer = new ResizeObserver(update);
    for (const element of [outer, held, held.firstElementChild])
      if (element !== null) observer.observe(element);
    held.addEventListener("scroll", update, { passive: true });
    held.addEventListener("wheel", onWheel, { passive: false });
    setViewport(() => held);
    return () => {
      observer.disconnect();
      held.removeEventListener("scroll", update);
      held.removeEventListener("wheel", onWheel);
    };
  });
  return {
    scroll,
    viewport,
    track: (element: HTMLElement) => {
      strip = element;
    },
    by: (direction: -1 | 1) => {
      const held = viewport();
      held?.scrollBy({
        left: direction * Math.max(120, held.clientWidth * 0.75),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    },
  };
}

function PanelControl(props: {
  label: string;
  shortcut: string | null;
  pressed: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  return (
    <Toggle
      variant="ghost"
      size="sm"
      class="shrink-0"
      pressed={props.pressed}
      aria-label={props.label}
      data-tip={withShortcut(props.label, props.shortcut)}
      data-tip-side="bottom"
      onClick={() => props.onToggle()}
    >
      {props.children}
    </Toggle>
  );
}

/** A close waiting for the person to agree to end its shells. */
interface ITabsClose {
  Ids: string[];
  Shells: string[];
}

/** The right panel's top bar: its tabs, the "+" menu and the panel's own controls. */
export function RightPanelTabs(props: {
  actions: readonly ISurfaceAction[];
  /** The panel is a sheet, which has no size to maximize. */
  sheet: boolean;
  onAdd: (kind: ISurfaceKind) => void;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const info = useTabInfo();
  const terminals = useSelect(terminalTabLabels, session);
  const confirmsClose = useSelect(confirmTerminalClose, useProvider(Environment));
  const [asking, setAsking] = createSignal<ITabsClose | null>(null);
  const closeTabs = (ids: string[]) => {
    const shells = ids.flatMap((id) => terminals()[id] ?? []);
    if (shells.length > 0 && confirmsClose()) setAsking({ Ids: ids, Shells: shells });
    else void dispatch(closeSurfaces, session, ids);
  };
  return (
    <>
      <PanelTabs
        owner={session.$Id}
        panel={sessionState().Panels.Right}
        info={info}
        sheet={props.sheet}
        onShow={(id) => void dispatch(showSurface, session, id)}
        onClose={closeTabs}
        onKeep={(id) => void dispatch(keepFile, session, id)}
        onRenameDevice={(id, title) => void dispatch(renameDevice, session, id, title)}
        onMove={(ids, targetId) => dispatch(moveSurfaces, session, ids, targetId)}
        onMaximize={() => void dispatch(toggleMaximized, session)}
        onHide={() => void dispatch(hideRightPanel, session)}
      >
        <Show when={props.actions.some((action) => action.Unavailable === null)}>
          <AddSurfaceButton actions={props.actions} onAdd={props.onAdd} />
        </Show>
      </PanelTabs>
      <Presence when={asking()}>
        {(close) => (
          <ConfirmTerminalClose
            shells={close().Shells}
            onConfirm={() => void dispatch(closeSurfaces, session, close().Ids)}
            onClose={() => setAsking(null)}
          />
        )}
      </Presence>
    </>
  );
}

/** A right panel's top bar, for the panel of a thread or of a page. */
export function PanelTabs(props: {
  /** Whose panel it is: selected tabs don't carry over to another's. */
  owner: string;
  panel: IRightPanel;
  info: ITabInfo;
  sheet: boolean;
  onShow: (id: string) => void;
  onClose: (ids: string[]) => void;
  onKeep: (id: string) => void;
  onRenameDevice?: (id: string, title: string) => void;
  onMove: Parameters<typeof createTabDrag>[0]["drop"];
  onMaximize: () => void;
  onHide: () => void;
  /** After the last tab. */
  children?: JSX.Element;
}) {
  const navigation = useNavigation();
  const panel = () => props.panel;
  const order = createMemo(() => panel().Surfaces.map(surfaceId), {
    equals: (left: string[], right: string[]) =>
      left.length === right.length && left.every((id, index) => id === right[index]),
  });
  const [range, setRange] = createSignal<{ AnchorId: string; EndId: string } | null>(null);
  const selected = createMemo(() => {
    const held = range();
    if (held === null || held.AnchorId !== panel().FrontId) return [];
    const ends = [order().indexOf(held.AnchorId), order().indexOf(held.EndId)];
    return ends.includes(-1) ? [] : order().slice(Math.min(...ends), Math.max(...ends) + 1);
  });
  createRenderEffect(
    () => `${props.owner} ${panel().FrontId}`,
    () => {
      setRange(null);
    },
    { defer: true },
  );
  const activate = (id: string, extend: boolean) => {
    const front = panel().FrontId;
    if (extend && front !== null) {
      setRange(id === front ? null : { AnchorId: front, EndId: id });
      return;
    }
    setRange(null);
    if (id !== front) props.onShow(id);
  };
  onSettled(() => {
    const onCloseSelected = (event: Event) => {
      const front = panel().FrontId;
      const ids = selected().length > 0 || front === null ? selected() : [front];
      if (ids.length === 0) return;
      event.preventDefault();
      props.onClose(ids);
    };
    window.addEventListener(CLOSE_SELECTED_TABS_EVENT, onCloseSelected);
    return () => window.removeEventListener(CLOSE_SELECTED_TABS_EVENT, onCloseSelected);
  });
  const strip = createStripScroll();
  // Memos, so that scrolling away from the front tab doesn't run the effect and scroll back.
  const overflows = createMemo(() => strip.scroll().Overflow);
  const frontId = createMemo(() => panel().FrontId);
  createEffect(
    () => [strip.viewport(), overflows(), frontId()] as const,
    ([viewport, overflow]) => {
      if (!overflow) return;
      viewport
        ?.querySelector("[data-active-tab='true']")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
  );
  const drag = createTabDrag({
    viewport: strip.viewport,
    grab: (id) => {
      if (selected().includes(id)) return selected();
      setRange(null);
      return [id];
    },
    drop: (ids, targetId) => props.onMove(ids, targetId),
  });
  /** The device tab whose name is being typed. */
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [menu, setMenu] = createSignal<ITabMenu | null>(null);
  const menuShown = () => {
    const held = menu();
    const surface = held === null ? null : surfaceOf(panel(), held.Id);
    return held === null || surface === null ? null : { Menu: held, Surface: surface };
  };
  return (
    <div class={BAR} data-maximized={panel().Maximized ? "" : undefined}>
      <Show when={panel().Maximized}>
        <SidebarToggle />
      </Show>
      <div ref={strip.track} class="flex h-full min-w-0 flex-1 items-center gap-1">
        <ScrollArea
          radius="none"
          hideScrollbars
          scrollFade
          class="min-w-0 flex-1"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented || selected().length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            setRange(null);
          }}
        >
          <div class="flex h-full w-max min-w-full items-center gap-1">
            <For each={order()}>
              {(id) => (
                <Show when={surfaceOf(panel(), id)}>
                  {(surface) => (
                    <Tab
                      id={id}
                      surface={surface()}
                      info={props.info}
                      active={panel().FrontId === id}
                      selected={selected().includes(id)}
                      drag={drag}
                      onActivate={(extend) => activate(id, extend)}
                      renaming={renaming() === id}
                      onKeep={() => {
                        if (surface().Kind === "device") setRenaming(id);
                        else props.onKeep(id);
                      }}
                      onRenamed={(title) => {
                        setRenaming(null);
                        props.onRenameDevice?.(id, title);
                      }}
                      onClose={() => props.onClose([id])}
                      onMenu={(X, Y) => setMenu({ Id: id, X, Y })}
                    />
                  )}
                </Show>
              )}
            </For>
            {props.children}
          </div>
        </ScrollArea>
        <Show when={strip.scroll().Overflow}>
          <div
            class="flex shrink-0 items-center gap-0.5"
            role="group"
            aria-label="Scroll panel tabs"
          >
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Scroll tabs left"
              data-tip="Scroll tabs left"
              disabled={!strip.scroll().Left}
              onClick={() => strip.by(-1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Scroll tabs right"
              data-tip="Scroll tabs right"
              disabled={!strip.scroll().Right}
              onClick={() => strip.by(1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </Show>
      </div>
      <Show when={!props.sheet}>
        <PanelControl
          label={panel().Maximized ? "Restore panel size" : "Maximize panel"}
          shortcut={navigation.shortcut("rightPanel.toggleMaximized")}
          pressed={panel().Maximized}
          onToggle={() => props.onMaximize()}
        >
          <Show when={panel().Maximized} fallback={<Maximize2 class="size-4" />}>
            <Minimize2 class="size-4" />
          </Show>
        </PanelControl>
      </Show>
      <PanelControl
        label="Toggle right panel"
        shortcut={navigation.shortcut("rightPanel.toggle")}
        pressed
        onToggle={() => props.onHide()}
      >
        <PanelRight class="size-4" />
      </PanelControl>
      <Presence when={menuShown()}>
        {(shown) => (
          <TabMenu
            menu={shown().Menu}
            surface={shown().Surface}
            order={order()}
            selected={selected()}
            onKeep={(id) => props.onKeep(id)}
            onRename={setRenaming}
            onCloseTabs={(ids) => props.onClose(ids)}
            onClose={() => setMenu(null)}
          />
        )}
      </Presence>
    </div>
  );
}
