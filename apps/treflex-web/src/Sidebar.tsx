import { leadFor, type ShownOrder } from "@t3tools/client-runtime/state/thread-search";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import {
  useResource,
  useDispatch,
  useEntity,
  useInFlight,
  useProvider,
  useSelect,
} from "treflex-solid";
import { type JSX, Portal } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  omit,
  onCleanup,
  Show,
  untrack,
} from "solid-js";

import { T3Mark } from "./brand";
import Environment from "./Environment";
import { ProjectBadge } from "./brand";
import {
  ChevronDown,
  Ellipsis,
  Eye,
  FileSearch,
  FolderPlus,
  ListFilter,
  MessagesSquare,
  PanelLeft,
  Search,
  SquarePen,
  TextSearch,
  X,
} from "./icons";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { withShortcut } from "./keybindings";
import { useMessageSearch } from "./messageSearch";
import { canDropOnFolder } from "./moveThread";
import { MoveThreadDialog } from "./MoveThreadDialog";
import {
  CONFIRM_UNPIN_EVENT,
  RENAME_THREAD_EVENT,
  scrollToSetting,
  useNavigation,
} from "./navigation";
import { SETTLED_PAGE } from "./olderSettled";
import {
  findForMatch,
  groupResults,
  type ISearchResult,
  rankMessages,
  searchThreads,
} from "./threadSearch";
import { FolderHeader, ProjectMenu, RemoveProjectDialog } from "./ProjectFolder";
import { DraftCard, DraftMenu } from "./DraftCard";
import { draftCards } from "./Drafts";
import { createListDrag } from "./listDrag";
import { isProjectSort, orderProjects, PROJECT_SORT_LABELS } from "./projectOrder";
import { arrowStep, stepHighlight } from "./listNavigation";
import { createRowHold } from "./rowHold";
import { createRowShiftGuard } from "./rowShiftGuard";
import { createRowSweep } from "./rowSweep";
import Shell, {
  holdRows,
  isBusy,
  sidebarStatus,
  shellSynchronized,
  sidebarRowThreadId,
  sidebarThreads,
  subagentRequests,
  type IShell,
} from "./Shell";
import { restorableProjects } from "./sidebarLayout";
import { SidebarFooter } from "./SidebarFooter";
import { StageArt } from "./StageArt";
import {
  BulkThreadMenu,
  type ICardGroup,
  type ICardSection,
  ThreadCard,
  ThreadConfirmDialog,
  ThreadMenu,
} from "./ThreadCard";
import { CustomSnoozeDialog } from "./CustomSnoozeDialog";
import { setThreadGroup } from "./groupActions";
import { type IGroupRequest, ThreadGroupDialog } from "./ThreadGroupDialog";
import { ThreadGroupHeading, ThreadGroupMenu } from "./ThreadGroupHeading";
import { groupColor, groupDrop, groupedRows, type IThreadGroup } from "./threadGroups";
import { createThreadDrag, type IDraggedThread } from "./threadDrag";
import {
  EMPTY_SELECTION,
  type IThreadConfirmation,
  type IThreadSelection,
  keepSelected,
  rangeSelectTo,
  toggleSelected,
} from "./threadSelection";
import { modelDisplay } from "./ThreadSession";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { CollapsibleSectionHeader } from "./ui/CollapsibleSectionHeader";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { sheetPopupVariants } from "./ui/Sheet";
import { SidebarContent, SidebarGroup, SidebarInput, SidebarMenuButton } from "./ui/Sidebar";
import { useSidebarSheet } from "./viewport";
import {
  activeProjects,
  archiveThread,
  currentProjectId,
  deleteThreads,
  newThread,
  projectCommand,
  reorderPin,
  settleThreads,
  snoozeThreads,
  threadCommand,
} from "./Environment";
import { minute } from "./Infrastructure/clock";
import {
  projectSort as projectSortSelector,
  setPreferences,
  setProjectHidden,
  fillSettled,
  showMoreSettled,
  shownStage,
  sidebarLayout,
  toggleFolder,
  toggleGroup,
  toggleProjectScope,
  toggleShelf,
} from "./Preferences";
import { goHome } from "./homeDraft";
import { confirmThreadUnpin, openView, writeSetting } from "./Settings";
import { SNOOZE_OPTIONS_ID } from "./settingsPages";

const CONNECTION_LABEL: Record<string, string> = {
  connected: "connected",
  connecting: "reconnecting",
  backoff: "reconnecting",
  offline: "offline",
  blocked: "can't connect",
  available: "connecting",
};

const SECOND = 1_000;
const searchResultId = (threadId: string) => `sidebar-search-result-${threadId}`;

// The collapse state is a class App.tsx sets on the layout around the sidebar.
const SIDEBAR_COLUMN =
  "flex h-full min-h-0 flex-col text-sidebar-foreground in-[.sidebar-collapsed]:hidden";
// As in stock, the text colour resolves outside the app sidebar's tokens, and so does the phone
// sheet's surface; the column's surface resolves inside them. `--row-surface` hands whichever it is
// to ThreadCard.tsx.
const SIDEBAR_COLUMN_SURFACE =
  "[--row-surface:var(--sidebar)] flex min-h-0 flex-1 flex-col border-r border-sidebar-border bg-sidebar bg-(image:--surface-grain) bg-size-(--surface-grain-size) pl-[env(safe-area-inset-left)] pb-safe";
// The sheet stays mounted while closed, held at its exit style and hidden once the exit ends, so
// its shortcuts keep working.
const SIDEBAR_SHEET = `${sheetPopupVariants({ side: "left", surface: "sidebar" })} [--row-surface:var(--sidebar)] pl-[env(safe-area-inset-left)] pb-safe data-ending-style:pointer-events-none data-closed:invisible`;
const STAGE_FADE =
  "after:bg-[linear-gradient(to_bottom,transparent_0%,transparent_28%,color-mix(in_srgb,var(--sidebar)_10%,transparent)_40%,color-mix(in_srgb,var(--sidebar)_30%,transparent)_52%,color-mix(in_srgb,var(--sidebar)_58%,transparent)_64%,color-mix(in_srgb,var(--sidebar)_82%,transparent)_75%,color-mix(in_srgb,var(--sidebar)_96%,transparent)_85%,var(--sidebar)_93%)]";
const THREAD_LIST = "relative flex flex-1 flex-col gap-[5px]";
const FOLDER_GROUP = "list-none [[data-folder-group]+&]:mt-3";
// Each row after the header hangs off a guide line under the folder's chevron, reaching up into
// the rows' gap so it reads as one line; a pinned row draws it as a green bar, kept to its own row.
const FOLDER_ROWS =
  "m-0 flex list-none flex-col gap-[5px] p-0 [&>li+li]:relative [&>li+li]:pl-3.5 [&>li+li]:before:absolute [&>li+li]:before:-top-[5px] [&>li+li]:before:bottom-0 [&>li+li]:before:left-3 [&>li+li]:before:w-px [&>li+li]:before:bg-sidebar-border [&>li:has(>[data-pinned])]:before:top-0 [&>li:has(>[data-pinned])]:before:left-[11px] [&>li:has(>[data-pinned])]:before:w-[3px] [&>li:has(>[data-pinned])]:before:rounded-[2px] [&>li:has(>[data-pinned])]:before:bg-success";
const DRAG_GHOST =
  "pointer-events-none fixed top-0 left-0 z-140 flex max-w-64 items-center gap-1.5 rounded-md border border-border bg-popover px-2.5 py-1 text-[0.8125rem] font-medium whitespace-nowrap text-foreground shadow-[0_10px_25px_-5px_rgb(0_0_0/20%)]";
const SIDEBAR_ERROR = "mx-4.5 mt-0 mb-2 text-[0.75rem] text-error-foreground";
const COUNT = "ml-auto tabular-nums";

function SectionHeader(props: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <li class="relative mx-0.5 mt-2 h-8">
      <CollapsibleSectionHeader
        expanded={props.open}
        onClick={() => props.onToggle()}
        accessory={<span class="font-normal tabular-nums">{props.count}</span>}
      >
        {props.label}
      </CollapsibleSectionHeader>
    </li>
  );
}

function SidebarHeaderButton(props: Parameters<typeof SidebarMenuButton>[0]) {
  const rest = omit(props, "children", "size");
  return (
    <SidebarMenuButton
      size={props.size ?? "icon-sm"}
      class="relative shrink-0 not-pointer-fine:overflow-visible"
      {...rest}
    >
      {props.children}
      <span
        aria-hidden="true"
        class="absolute top-1/2 left-1/2 -z-10 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SidebarMenuButton>
  );
}

/**
 * In the sidebar it closes the sheet or collapses the column; in a page header it brings the
 * sidebar back, so it shows there only while the sidebar is away.
 */
export function SidebarToggle(props: { inSidebar?: boolean }) {
  const sidebar = useSidebarSheet();
  const navigation = useNavigation();
  const stage = useSelect(shownStage, useProvider(Environment));
  const shown = () => (props.inSidebar === true ? true : sidebar.sheet() || sidebar.collapsed());
  return (
    <Show when={shown()}>
      <Button
        variant={
          props.inSidebar === true && stage().Art !== null ? "media-navigation-inline" : "ghost"
        }
        size="icon-titlebar"
        class={
          props.inSidebar === true
            ? "mr-3 ml-[calc(var(--workspace-controls-left-inset)-0.75rem)]"
            : undefined
        }
        aria-label="Toggle main sidebar"
        data-tip={withShortcut("Toggle sidebar", navigation.shortcut("sidebar.toggle"))}
        data-tip-side="bottom"
        aria-expanded={(sidebar.sheet() ? sidebar.open() : !sidebar.collapsed()) ? "true" : "false"}
        onClick={() => sidebar.toggle()}
      >
        <PanelLeft class="size-4" />
      </Button>
    </Show>
  );
}

const SidebarBody = () => {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const stage = useSelect(shownStage, environment);
  const environmentSidebarLayout = useSelect(sidebarLayout, environment);
  const environmentDraftCards = useSelect(draftCards, environment);
  const loadingSettled = useInFlight(fillSettled, () => environmentState());
  const environmentMinute = useSelect(minute, environment);
  const environmentActiveProjects = useSelect(activeProjects, environment);
  const environmentProjectSort = useSelect(projectSortSelector, environment);
  const environmentCurrentProjectId = useSelect(currentProjectId, environment);
  const environmentConfirmThreadUnpin = useSelect(confirmThreadUnpin, environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellSidebarRowThreadId = useSelect(sidebarRowThreadId, shell);
  const shellShellSynchronized = useSelect(shellSynchronized, shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const shellSidebarThreads = useSelect(sidebarThreads, shell);
  const navigation = useNavigation();
  const sheet = useSidebarSheet();
  const closedSheet = () => sheet.sheet() && !sheet.open();
  const [settled, setSettled] = createSignal(true);
  const onSheetTransition = (event: TransitionEvent & { currentTarget: HTMLElement }) => {
    if (event.target === event.currentTarget) setSettled(event.type === "transitionend");
  };
  const selected = () => shellSidebarRowThreadId();
  const providers = () => environmentState().Replica.Providers;
  const stream = useResource(() => shellState(), "Shell/Stream");
  const connection = () => {
    const status = stream.status();
    if (status.state !== "live") return status.state;
    const label = CONNECTION_LABEL[status.detail ?? "connected"] ?? status.detail;
    return label === "connected" && !shellShellSynchronized() ? "syncing" : label;
  };
  const endedReason = () => {
    const status = stream.status();
    return status.state === "ended" ? status.reason : null;
  };
  const local = () => environmentState().Local;
  const preferences = () => local().Preferences;
  const layout = createMemo(() => environmentSidebarLayout());
  const now = () => environmentMinute();
  const [second, setSecond] = createSignal(Date.now());
  const hiddenProjects = createMemo(() => new Set(preferences().HiddenProjects));
  const hiddenList = () =>
    restorableProjects(
      shellState().Projects,
      hiddenProjects(),
      shellSidebarThreads(),
      shellState().OlderSettled,
    );
  const [moreMenu, setMoreMenu] = createSignal<HTMLElement | null>(null);
  const searchFiles = (view: "files" | "contents") => {
    sheet.setOpen(false);
    navigation.setPalette(view);
  };
  const projects = () =>
    environmentActiveProjects().filter((project) => !hiddenProjects().has(project.id));
  const scope = createMemo(() => new Set(layout().Scope));
  const [scopeMenu, setScopeMenu] = createSignal<HTMLElement | null>(null);
  const scopeLabel = () => {
    const held = [...scope()];
    if (held.length === 0) return "All projects";
    if (held.length === 1) return shellState().Projects[held[0]!]?.title ?? "1 project";
    return `${held.length} projects`;
  };
  const visibleThreads = () => layout().Visible;
  const anyWorking = createMemo(() =>
    visibleThreads().some((thread) =>
      isBusy(sidebarStatus(thread, shellSubagentRequests()[thread.id])),
    ),
  );
  createEffect(anyWorking, (working) => {
    if (!working) return;
    setSecond(Date.now());
    const ticking = setInterval(() => setSecond(Date.now()), SECOND);
    return () => clearInterval(ticking);
  });
  const sections = () => layout().Sections;
  const shelves = () => local().Shelves;
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const onRenameRequest = (event: Event) => {
    setRenaming((event as CustomEvent<string>).detail);
    rowHold.hold();
  };
  window.addEventListener(RENAME_THREAD_EVENT, onRenameRequest);
  onCleanup(() => window.removeEventListener(RENAME_THREAD_EVENT, onRenameRequest));
  const [menu, setMenu] = createSignal<{ Id: string; X: number; Y: number } | null>(null);
  const menuThread = () => {
    const held = menu();
    return held === null ? undefined : shellState().Threads[held.Id];
  };
  const boring = () => environmentState().Local.ClientSettings?.boringSidebarEnabled === true;
  const twoLineRows = () =>
    boring() && environmentState().Local.ClientSettings?.boringSidebarMultilineRows === true;
  const grouped = () => boring() || preferences().GroupByProject;
  const closedFolders = createMemo(() => new Set(preferences().ClosedFolders));
  const projectSort = () => environmentProjectSort();
  const folders = createMemo(
    () => new Map(layout().Folders.map((folder) => [folder.ProjectId, folder])),
  );
  const [list, setList] = createSignal<HTMLElement>();
  const drag = createListDrag({
    list,
    blocks: (held) => [...held.querySelectorAll<HTMLElement>("[data-folder-id]")],
    idOf: (block) => block.dataset.folderId!,
    anchorOf: (block) => block.querySelector("[data-folder-header]"),
    onDrop: (_, order) => void dispatch(setPreferences, environment, { ProjectOrder: order }),
  });
  const [moving, setMoving] = createSignal<{ Id: string; ProjectId: string | null } | null>(null);
  const folderProject = (header: HTMLElement) =>
    shellState().Projects[header.closest<HTMLElement>("[data-folder-id]")?.dataset.folderId ?? ""];
  const threadsOf = (held: IDraggedThread[]) =>
    held.flatMap(({ Id }) => shellState().Threads[Id] ?? []);
  const isParked = (thread: IWireThreadShell) => {
    const section = sectionOf(thread);
    return section === "snoozed" || section === "settled";
  };
  /** What a drop on a group's heading or a thread's row does to the threads' groups. */
  const groupDropAt = (target: HTMLElement, held: IDraggedThread[]) => {
    const groups = layout().Groups;
    if (groups === null || boring()) return null;
    const heading = groups.Headings[target.dataset.groupHeading ?? ""];
    const row = shellState().Threads[target.dataset.threadItem ?? ""];
    const over = heading ?? row;
    if (over === undefined) return null;
    const threads = threadsOf(held);
    const drop = groupDrop(threads, over, isParked);
    // Leaving a group over another folder's row would read as moving to that project.
    const leavesFolder =
      drop?.Group === null &&
      grouped() &&
      threads.some((thread) => thread.projectId !== row?.projectId);
    return leavesFolder ? null : drop;
  };
  const threadDrag = createThreadDrag({
    list,
    folderAt: (element, held) => {
      const header = element.closest<HTMLElement>("[data-folder-header]");
      if (header === null) {
        const row = element.closest<HTMLElement>("[data-group-heading], [data-thread-item]");
        return row !== null && groupDropAt(row, held) !== null ? row : null;
      }
      const { Config: config } = environmentState().Replica;
      return canDropOnFolder(config, threadsOf(held), folderProject(header)) ? header : null;
    },
    hintAt: (target, held) => {
      const drop = groupDropAt(target, held);
      if (drop === null) return null;
      return drop.Group === null ? "Remove from group" : `Add to ${drop.Group.name}`;
    },
    onFolderDrop: (header, held) => {
      const drop = groupDropAt(header, held);
      if (drop !== null) {
        const ids = held.map((thread) => thread.Id);
        void dispatch(setThreadGroup, environment, ids, drop.Group);
        clearPicked();
        return;
      }
      const [thread] = held;
      const project = folderProject(header);
      if (thread !== undefined && project !== undefined)
        setMoving({ Id: thread.Id, ProjectId: project.id });
    },
  });
  const pinDrag = createListDrag({
    list,
    isOutside: threadDrag.isOutside,
    blocks: (held, threadId) =>
      [...held.querySelectorAll<HTMLElement>("[data-pin-id]")].filter(
        (block) => block.dataset.pinFolder === shellState().Threads[threadId]?.projectId,
      ),
    idOf: (block) => block.dataset.pinId!,
    onDrop: (threadId, order) => void dispatch(reorderPin, environment, threadId, order),
  });
  const sweepSection = (threadId: string): ICardSection | "working" | null => {
    const thread = shellState().Threads[threadId];
    if (thread === undefined) return null;
    const section = sectionOf(thread);
    if (section !== "active") return section;
    if (sections().Working.some((held) => held.id === threadId)) return "working";
    // Grouped by project, pinned threads sit in their folder instead of the Pinned section.
    return thread.pinnedAt != null ? "pinned" : "active";
  };
  const rowSweep = createRowSweep({
    list,
    canApply: (id, originId) => {
      const section = sweepSection(id);
      return section !== null && section === sweepSection(originId);
    },
    onApply: (action, ids) => {
      if (action === "settle") void dispatch(settleThreads, environment, ids);
      else for (const id of ids) void dispatch(threadCommand, environment, id, { Kind: action });
    },
  });
  const sweepOn = (threadId: string) => {
    const held = rowSweep.sweep();
    return held !== null && held.Ids.has(threadId) ? held.Action : null;
  };
  const draggedPin = () => shellState().Threads[pinDrag.dragging() ?? ""];
  const dropLine = () => {
    const top = drag.lineTop() ?? pinDrag.lineTop();
    return top === null ? null : { Top: top };
  };
  const [removingProject, setRemovingProject] = createSignal<string | null>(null);
  const [confirming, setConfirming] = createSignal<{
    Ids: string[];
    Kind: IThreadConfirmation;
    Bulk: boolean;
  } | null>(null);
  const onConfirmUnpinRequest = (event: Event) =>
    setConfirming({ Ids: [(event as CustomEvent<string>).detail], Kind: "unpin", Bulk: false });
  window.addEventListener(CONFIRM_UNPIN_EVENT, onConfirmUnpinRequest);
  onCleanup(() => window.removeEventListener(CONFIRM_UNPIN_EVENT, onConfirmUnpinRequest));
  const [customSnooze, setCustomSnooze] = createSignal<{ Ids: string[]; Bulk: boolean } | null>(
    null,
  );
  const [picked, setPicked] = createSignal<IThreadSelection>(EMPTY_SELECTION);
  const selection = createMemo(() => keepSelected(picked(), (id) => id in shellState().Threads));
  const clearPicked = () => setPicked(EMPTY_SELECTION);
  const [bulkMenu, setBulkMenu] = createSignal<{ X: number; Y: number } | null>(null);
  const bulkThreads = () =>
    [...selection().Ids].flatMap((id) => {
      const thread = shellState().Threads[id];
      return thread === undefined ? [] : [thread];
    });
  // Follows contextDragThreads in apps/web/src/components/Sidebar.tsx.
  /** The threads a drag of this row carries: all the selected ones when it's among them. */
  const carriedFrom = (threadId: string): IDraggedThread[] => {
    const { Ids: ids } = selection();
    return (ids.has(threadId) ? [...ids] : [threadId]).flatMap((id) => {
      const thread = shellState().Threads[id];
      return thread === undefined ? [] : [{ Id: id, Title: thread.title.trim() || "Thread" }];
    });
  };
  // Follows handleThreadClick and navigateToThread in apps/web/src/components/Sidebar.tsx.
  const selectionClick = (threadId: string, event: MouseEvent): boolean => {
    const order = layout().Order;
    const open = selected();
    const openThreadId = open !== null && order.includes(open) ? open : null;
    if (isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey) {
      event.preventDefault();
      setPicked(toggleSelected(selection(), threadId, openThreadId));
      return true;
    }
    if (event.shiftKey) {
      event.preventDefault();
      setPicked(rangeSelectTo(selection(), threadId, order, openThreadId));
      return true;
    }
    setPicked({ Ids: new Set(), Anchor: threadId });
    return false;
  };
  const openMenu = (threadId: string, x: number, y: number) => {
    rowSweep.cancel();
    if (selection().Ids.has(threadId)) setBulkMenu({ X: x, Y: y });
    else setMenu({ Id: threadId, X: x, Y: y });
    rowHold.hold();
  };
  const drafts = createMemo(
    () => new Map(environmentDraftCards().map((draft) => [draft.ThreadId, draft])),
  );
  const [draftMenu, setDraftMenu] = createSignal<{ Id: string; X: number; Y: number } | null>(null);
  const menuDraft = () => drafts().get(draftMenu()?.Id ?? "");
  const openDraftMenu = (threadId: string, x: number, y: number) => {
    setDraftMenu({ Id: threadId, X: x, Y: y });
    rowHold.hold();
  };
  const [renamingProject, setRenamingProject] = createSignal<string | null>(null);
  const [projectMenu, setProjectMenu] = createSignal<{ Id: string; X: number; Y: number } | null>(
    null,
  );
  const menuProject = () => {
    const held = projectMenu();
    return held === null ? undefined : shellState().Projects[held.Id];
  };
  const openProjectMenu = (projectId: string, x: number, y: number) => {
    setProjectMenu({ Id: projectId, X: x, Y: y });
    rowHold.hold();
  };
  const [groupMenu, setGroupMenu] = createSignal<{ Id: string; X: number; Y: number } | null>(null);
  const menuHeading = () => layout().Groups?.Headings[groupMenu()?.Id ?? ""];
  const openGroupMenu = (headingId: string, x: number, y: number) => {
    setGroupMenu({ Id: headingId, X: x, Y: y });
    rowHold.hold();
  };
  const [groupRequest, setGroupRequest] = createSignal<IGroupRequest | null>(null);
  const [unpinning, setUnpinning] = createSignal<{ Name: string; Ids: string[] } | null>(null);
  const unpinAll = (threadIds: string[]) => {
    for (const id of threadIds) void dispatch(threadCommand, environment, id, { Kind: "unpin" });
  };
  const rowHold = createRowHold({
    engaged: () =>
      menuThread() !== undefined ||
      menuHeading() !== undefined ||
      menuProject() !== undefined ||
      menuDraft() !== undefined ||
      (bulkMenu() !== null && bulkThreads().length > 0) ||
      // The list's only inputs are the rename fields.
      list()?.querySelector("input") != null,
    onChange: (held) => void dispatch(holdRows, shell, held),
  });
  onCleanup(rowHold.dispose);
  let shiftGuard: ReturnType<typeof createRowShiftGuard> | undefined;
  createEffect(list, (element) => {
    if (element === undefined) return;
    const guard = createRowShiftGuard(element);
    shiftGuard = guard;
    return guard.dispose;
  });
  createEffect(
    () => [...drafts().keys(), ...folders().keys(), ...layout().Order].join(" "),
    () => shiftGuard?.update(),
  );
  const shelf = (threads: IWireThreadShell[], open: boolean) =>
    open ? threads : threads.filter((thread) => thread.id === selected());
  const targetProject = () => environmentCurrentProjectId() ?? projects()[0]?.id ?? null;

  const [query, setQuery] = createSignal("");
  const searching = () => query().trim().length > 0;
  const messageSearch = useMessageSearch(query, () => [...scope()]);
  // The server limits message matches to the filter's projects, so a new filter needs new matches.
  const searchAgain = () => messageSearch.search(query());
  const projectTitleOf = (projectId: string) => shellState().Projects[projectId]?.title ?? null;
  let shownMessages: ShownOrder | null = null;
  const messageOrder = createMemo((): ShownOrder | null => {
    if (messageSearch.matches().length === 0) return null;
    shownMessages = rankMessages({
      threads: visibleThreads(),
      environmentId: environmentState().EnvironmentId,
      query: messageSearch.query(),
      matches: messageSearch.matches(),
      shown: shownMessages,
      now: now(),
      openThreadId: selected(),
      projectTitleOf,
    });
    return shownMessages;
  });
  const messageLead = () => {
    const order = messageOrder();
    return order === null ? null : leadFor(order, query());
  };
  const resultGroups = createMemo(() =>
    searching()
      ? groupResults(
          searchThreads({
            threads: visibleThreads(),
            environmentId: environmentState().EnvironmentId,
            query: query(),
            messages: messageSearch.matches(),
            messageOrder: messageOrder()?.keys ?? [],
            lead: messageLead(),
            projectTitleOf,
            now: now(),
          }),
          grouped() ? [...folders().keys()] : null,
        )
      : [],
  );
  const results = createMemo(() => resultGroups().flatMap((group) => group.Results));
  const [highlightId, setHighlightId] = createSignal<string | null>(null);
  // The highlight follows its thread, so rows that arrive late don't move it under Enter.
  const highlightIndex = () =>
    Math.max(
      0,
      results().findIndex((result) => result.Thread.id === highlightId()),
    );
  const sectionOf = (thread: IWireThreadShell): ICardSection => {
    const held = untrack(sections);
    // By id, as a section can hold a copy of the shell's thread.
    const isIn = (threads: IWireThreadShell[]) => threads.some(({ id }) => id === thread.id);
    if (isIn(held.Snoozed)) return "snoozed";
    if (isIn(held.Settled)) return "settled";
    if (isIn(held.Pinned)) return "pinned";
    return "active";
  };
  const clearSearch = () => {
    setQuery("");
    setHighlightId(null);
  };
  const chooseResult = ({ Thread, Match }: ISearchResult) => {
    const find = Match === null ? undefined : findForMatch(Match, messageSearch.query());
    clearSearch();
    setPicked({ Ids: new Set(), Anchor: Thread.id });
    navigation.goToThread(Thread.id, undefined, find);
  };
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && searching()) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    const count = results().length;
    if (count === 0) return;
    const step = arrowStep(event.key);
    if (step !== null) {
      event.preventDefault();
      const next = results()[stepHighlight(highlightIndex(), count, step)!]!;
      setHighlightId(next.Thread.id);
      document.getElementById(searchResultId(next.Thread.id))?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const result = results()[highlightIndex()];
      if (result !== undefined) chooseResult(result);
    }
  };
  // A provider icon only tells threads apart once more than one provider is in use.
  const mixedProviders = createMemo(
    () =>
      new Set(
        visibleThreads().map((thread) => modelDisplay(providers(), thread.modelSelection).Driver),
      ).size > 1,
  );
  const tintOf = (group: IThreadGroup) =>
    environmentState().Local.ClientSettings?.sidebarThreadGroupTint === true
      ? groupColor(group as never)
      : undefined;
  const cardGroup = (threadId: string): ICardGroup | null => {
    const groups = layout().Groups;
    const row = groups?.Rows[threadId];
    const heading = groups?.Headings[row?.Heading ?? ""];
    if (row === undefined || heading === undefined) return null;
    return {
      Last: row.Last,
      Active: heading.Active,
      Mixed: heading.Mixed,
      Tint: tintOf(heading.Group),
    };
  };
  const card = (
    thread: IWireThreadShell,
    section: ICardSection,
    compact = false,
    search?: ISearchResult,
    inFolder = false,
  ) => {
    // Every update to any thread lays the list out anew, and only a changed place redraws a row.
    const group = createMemo(() => (search === undefined ? cardGroup(thread.id) : null), {
      equals: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    });
    return (
      <ThreadCard
        group={group()}
        onDragStart={
          inFolder && thread.pinnedAt != null
            ? (event) =>
                pinDrag.begin(event, thread.id, (x, y) => setMenu({ Id: thread.id, X: x, Y: y }))
            : undefined
        }
        onCarryStart={(event) => threadDrag.begin(event, thread.id, () => carriedFrom(thread.id))}
        dragging={pinDrag.dragging() === thread.id}
        onSweepStart={
          search === undefined
            ? (event, action) => rowSweep.begin(event, thread.id, action)
            : undefined
        }
        sweep={search === undefined ? sweepOn(thread.id) : null}
        search={
          search && {
            ranges: search.Ranges,
            snippet: search.Match?.snippet ?? null,
            query: messageSearch.query(),
            highlighted: results()[highlightIndex()]?.Thread.id === thread.id,
            id: searchResultId(thread.id),
            onSelect: () => chooseResult(search),
            onHover: () => setHighlightId(thread.id),
          }
        }
        multiSelected={search === undefined && selection().Ids.has(thread.id)}
        onSelectionClick={
          search === undefined ? (event) => selectionClick(thread.id, event) : undefined
        }
        thread={thread}
        section={section}
        compact={compact || group() !== null}
        twoLine={inFolder && twoLineRows()}
        showProvider={mixedProviders()}
        renaming={renaming() === thread.id}
        second={second()}
        onMenu={(x, y) =>
          search === undefined ? openMenu(thread.id, x, y) : setMenu({ Id: thread.id, X: x, Y: y })
        }
        onRenameEnd={() => setRenaming(null)}
      />
    );
  };
  const headingRow = (headingId: string) => (
    <Show when={layout().Groups?.Headings[headingId]}>
      {(heading) => (
        <ThreadGroupHeading
          heading={heading()}
          tint={tintOf(heading().Group)}
          menuOpen={groupMenu()?.Id === headingId}
          onToggle={() =>
            void dispatch(toggleGroup, environment, heading().Section, heading().Group.id)
          }
          onMenu={(x, y) => openGroupMenu(headingId, x, y)}
          onCarryStart={(event) =>
            threadDrag.begin(
              event,
              headingId,
              () =>
                heading().Whole.map((thread) => ({
                  Id: thread.id,
                  Title: thread.title.trim() || "Thread",
                })),
              heading().Group.name,
            )
          }
        />
      )}
    </Show>
  );
  /** A list's rows, with each thread group's heading above its own. */
  const rows = (
    threads: () => IWireThreadShell[],
    row: (thread: IWireThreadShell) => JSX.Element,
  ) => (
    <For each={groupedRows(threads(), layout().Groups)}>
      {(held) => (typeof held === "string" ? headingRow(held) : row(held))}
    </For>
  );
  return (
    <nav
      class={sheet.sheet() ? SIDEBAR_SHEET : SIDEBAR_COLUMN}
      data-sidebar
      data-slot="sidebar"
      data-ending-style={closedSheet() ? "" : undefined}
      data-closed={closedSheet() && settled() ? "" : undefined}
      inert={closedSheet()}
      onTransitionRun={onSheetTransition}
      onTransitionEnd={onSheetTransition}
      onTransitionCancel={onSheetTransition}
    >
      <div
        class={sheet.sheet() ? "contents" : SIDEBAR_COLUMN_SURFACE}
        data-app-sidebar
        data-slot="sidebar-inner"
      >
        <header class="relative flex h-(--workspace-topbar-height) flex-none items-center px-3">
          <Show when={stage().Art}>
            {(art) => (
              <div
                class={`pointer-events-none absolute top-0 right-0 left-[calc(-1*env(safe-area-inset-left))] h-20 overflow-hidden [mask-image:linear-gradient(to_bottom,black_0%,black_55%,transparent_92%)] after:absolute after:inset-0 after:content-[''] ${STAGE_FADE}`}
              >
                <StageArt stage={art()} />
              </div>
            )}
          </Show>
          <SidebarToggle inSidebar />
          <button
            type="button"
            aria-label="T3 Code home"
            class={`relative inline-flex h-7 cursor-pointer items-center rounded-md border-0 bg-transparent p-0 [font-family:inherit] text-[0.875rem] font-medium tracking-tight outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset ${stage().Art === null ? "text-foreground" : "text-white"}`}
            onClick={() => {
              sheet.choseThread();
              void dispatch(goHome, environment);
              navigation.focusComposer();
            }}
          >
            <span class="inline-flex items-baseline gap-1">
              <T3Mark />
              <span
                class={
                  stage().Art === null ? "text-muted-foreground" : "text-[rgb(255_255_255/70%)]"
                }
              >
                Code
              </span>
            </span>
          </button>
          <Show when={stage().Pill}>
            {(pill) => (
              <Badge class="ml-3" size="sm" variant="secondary">
                {pill()}
              </Badge>
            )}
          </Show>
          <Show when={connection() !== "connected"}>
            <span
              class={`relative ml-auto text-[0.75rem] font-medium ${stage().Art === null ? "text-foreground" : "text-white"}`}
            >
              {connection()}
            </span>
          </Show>
        </header>
        <Presence when={scopeMenu()}>
          {(anchor) => (
            <MenuPopup anchor={anchor()} align="start" onClose={() => setScopeMenu(null)}>
              <MenuCheckboxItem
                checked={scope().size === 0}
                closeOnClick
                onClick={() => {
                  clearPicked();
                  void dispatch(toggleProjectScope, environment, null).then(searchAgain);
                }}
              >
                All projects
              </MenuCheckboxItem>
              <For
                each={orderProjects(
                  projects(),
                  projectSort(),
                  preferences().ProjectOrder,
                  shellSidebarThreads(),
                )}
              >
                {(project) => (
                  <MenuCheckboxItem
                    checked={scope().has(project.id)}
                    onClick={() => {
                      clearPicked();
                      void dispatch(toggleProjectScope, environment, project.id).then(searchAgain);
                    }}
                  >
                    {project.title}
                  </MenuCheckboxItem>
                )}
              </For>
            </MenuPopup>
          )}
        </Presence>
        <Presence when={moreMenu()}>
          {(anchor) => (
            <MenuPopup anchor={anchor()} align="start" onClose={() => setMoreMenu(null)}>
              <MenuItem onClick={() => searchFiles("files")}>
                <FileSearch />
                Go to file
                <Show when={navigation.shortcut("filePicker.toggle")}>
                  {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
                </Show>
              </MenuItem>
              <MenuItem onClick={() => searchFiles("contents")}>
                <TextSearch />
                Search project contents
                <Show when={navigation.shortcut("projectSearch.toggle")}>
                  {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
                </Show>
              </MenuItem>
              <Show when={!boring()}>
                <MenuSeparator />
                <MenuCheckboxItem
                  checked={grouped()}
                  onCheckedChange={(checked) =>
                    void dispatch(setPreferences, environment, { GroupByProject: checked })
                  }
                >
                  Group by project
                </MenuCheckboxItem>
              </Show>
              <Show when={grouped()}>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>Sort projects</MenuGroupLabel>
                  <MenuRadioGroup
                    value={projectSort()}
                    onValueChange={(value) => {
                      if (isProjectSort(value))
                        void dispatch(writeSetting, environment, {
                          Store: "client",
                          Patch: { sidebarProjectSortOrder: value },
                        });
                    }}
                  >
                    <For each={Object.entries(PROJECT_SORT_LABELS)}>
                      {([value, label]) => <MenuRadioItem value={value}>{label}</MenuRadioItem>}
                    </For>
                  </MenuRadioGroup>
                </MenuGroup>
              </Show>
              <Show when={hiddenList().length > 0}>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>Hidden projects</MenuGroupLabel>
                  <For each={hiddenList()}>
                    {(project) => (
                      <MenuItem
                        closeOnClick={false}
                        onClick={() =>
                          void dispatch(setProjectHidden, environment, project.id, false)
                        }
                      >
                        <Eye />
                        <MenuItemLabel>{project.title}</MenuItemLabel>
                        <MenuItemDetail>Show</MenuItemDetail>
                      </MenuItem>
                    )}
                  </For>
                </MenuGroup>
              </Show>
            </MenuPopup>
          )}
        </Presence>
        <SidebarContent
          class="min-h-full"
          fixedHeader={
            <>
              <SidebarGroup class="z-[1]">
                <div class="isolate flex items-center gap-1">
                  <div class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
                    <Search class="size-4 shrink-0 text-(--sidebar-icon-color)" />
                    <SidebarInput
                      class="min-w-0 flex-1"
                      type="search"
                      placeholder="Search"
                      aria-label="Search threads"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={searching() && results().length > 0 ? "true" : "false"}
                      aria-controls={searching() ? "sidebar-search-results" : undefined}
                      aria-activedescendant={
                        searching() && results().length > 0
                          ? searchResultId(results()[highlightIndex()]!.Thread.id)
                          : undefined
                      }
                      spellcheck="false"
                      autocomplete="off"
                      value={query()}
                      onInput={(event) => {
                        setQuery(event.currentTarget.value);
                        messageSearch.search(event.currentTarget.value);
                        setHighlightId(null);
                      }}
                      onKeyDown={onSearchKey}
                    />
                    <Show when={searching()}>
                      <Button
                        variant="ghost-muted"
                        size="icon-micro"
                        class="shrink-0"
                        aria-label="Clear thread search"
                        data-tip="Clear search"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={clearSearch}
                      >
                        <X class="size-3" />
                      </Button>
                    </Show>
                  </div>
                  <div class="flex shrink-0 items-center">
                    <SidebarHeaderButton
                      isActive={scope().size > 0}
                      aria-label="Filter projects"
                      data-tip={`Projects: ${scopeLabel()}`}
                      aria-haspopup="menu"
                      aria-expanded="false"
                      onClick={(event) => {
                        const trigger = event.currentTarget;
                        setScopeMenu((held) => (held === null ? trigger : null));
                      }}
                      onKeyDown={(event) => {
                        const trigger = event.currentTarget;
                        openMenuFromKeys(event, () => setScopeMenu(trigger));
                      }}
                    >
                      <ListFilter />
                    </SidebarHeaderButton>
                    <SidebarHeaderButton
                      aria-label="Add project"
                      data-tip="Add project"
                      aria-pressed={navigation.palette() === "add-project" ? "true" : "false"}
                      onClick={() => navigation.setPalette("add-project")}
                    >
                      <FolderPlus />
                    </SidebarHeaderButton>
                    <Show when={targetProject()}>
                      {(projectId) => (
                        <SidebarHeaderButton
                          aria-label="New thread"
                          data-tip={withShortcut("New thread", navigation.shortcut("chat.new"))}
                          onClick={() => dispatch(newThread, environment, projectId())}
                        >
                          <SquarePen />
                        </SidebarHeaderButton>
                      )}
                    </Show>
                    <Show when={projects().length > 1}>
                      <SidebarHeaderButton
                        size="icon-sm-narrow"
                        aria-label="New thread in project"
                        data-tip="New thread in project"
                        aria-pressed={navigation.palette() === "new-thread-in" ? "true" : "false"}
                        onClick={() => navigation.setPalette("new-thread-in")}
                      >
                        <ChevronDown class="size-3.5" />
                      </SidebarHeaderButton>
                    </Show>
                    <SidebarHeaderButton
                      size="icon-sm-narrow"
                      aria-label="More sidebar options"
                      data-tip="More options"
                      aria-haspopup="menu"
                      aria-expanded="false"
                      onClick={(event) => {
                        const trigger = event.currentTarget;
                        setMoreMenu((held) => (held === null ? trigger : null));
                      }}
                      onKeyDown={(event) => {
                        const trigger = event.currentTarget;
                        openMenuFromKeys(event, () => setMoreMenu(trigger));
                      }}
                    >
                      <Ellipsis />
                    </SidebarHeaderButton>
                  </div>
                </div>
              </SidebarGroup>
              <Show when={endedReason()}>
                {(reason) => <p class={SIDEBAR_ERROR}>The shell stream ended: {reason()}</p>}
              </Show>
            </>
          }
        >
          <SidebarGroup class="flex-1" role="presentation">
            <Show when={searching()}>
              <Show
                when={results().length > 0}
                fallback={
                  <p
                    class="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
                    role="status"
                  >
                    {messageSearch.pending()
                      ? "Searching thread messages…"
                      : messageSearch.failed()
                        ? "Couldn't search thread messages"
                        : "No threads found"}
                  </p>
                }
              >
                <ul
                  class="flex flex-col gap-[5px]"
                  id="sidebar-search-results"
                  role="listbox"
                  data-tip-group
                  data-tip-delay="150"
                  aria-label="Thread search results"
                >
                  <For each={resultGroups()}>
                    {(group) => (
                      <Show
                        when={group.ProjectId}
                        fallback={
                          <For each={group.Results}>
                            {(result) =>
                              card(result.Thread, sectionOf(result.Thread), false, result)
                            }
                          </For>
                        }
                      >
                        {(projectId) => (
                          <li class={FOLDER_GROUP} role="presentation" data-folder-group>
                            <ul class={FOLDER_ROWS} role="presentation">
                              <li
                                class="flex h-7 items-center gap-1.5 px-1.5 text-[0.8125rem] font-semibold text-sidebar-foreground"
                                role="presentation"
                              >
                                <ProjectBadge
                                  project={shellState().Projects[projectId()]}
                                  size={12}
                                />
                                <span class="truncate">
                                  {shellState().Projects[projectId()]?.title ?? "Unknown project"}
                                </span>
                                <span class={COUNT}>{group.Results.length}</span>
                              </li>
                              <For each={group.Results}>
                                {(result) =>
                                  card(result.Thread, sectionOf(result.Thread), true, result)
                                }
                              </For>
                            </ul>
                          </li>
                        )}
                      </Show>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
            <Show
              when={
                !searching() &&
                (visibleThreads().length > 0 || folders().size > 0 || drafts().size > 0)
              }
              fallback={
                <Show when={!searching()}>
                  <p class="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
                    {!shellShellSynchronized()
                      ? "Loading threads…"
                      : scope().size > 0
                        ? "No threads in these projects yet"
                        : "No threads yet"}
                  </p>
                </Show>
              }
            >
              <ul
                class={
                  rowSweep.sweep() === null ? THREAD_LIST : `${THREAD_LIST} **:pointer-events-none`
                }
                ref={setList}
                data-tip-group
                data-tip-delay="150"
                onPointerMove={rowHold.onPointerMove}
                onPointerDown={rowHold.onPointerDown}
              >
                <Show when={drafts().size > 0}>
                  <For each={[...drafts().keys()]}>
                    {(threadId) => (
                      <Show when={drafts().get(threadId)}>
                        {(draft) => (
                          <DraftCard
                            draft={draft()}
                            onMenu={(x, y) => openDraftMenu(threadId, x, y)}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                  <li
                    class="mx-2.5 my-1 border-t border-sidebar-border opacity-60"
                    aria-hidden="true"
                  />
                </Show>
                {rows(
                  () => sections().Pinned,
                  (thread) => card(thread, "pinned"),
                )}
                <Show
                  when={
                    sections().Pinned.length > 0 &&
                    (grouped() ? folders().size > 0 : sections().Active.length > 0)
                  }
                >
                  <li class="mx-2.5 my-1 border-t border-sidebar-border" />
                </Show>
                <Show
                  when={grouped()}
                  fallback={rows(
                    () => sections().Active,
                    (thread) => card(thread, "active"),
                  )}
                >
                  <For each={[...folders().keys()]}>
                    {(projectId) => {
                      const folder = () => folders().get(projectId)!;
                      return (
                        <li
                          class={`${FOLDER_GROUP} data-dragging:opacity-40`}
                          data-folder-group
                          data-dragging={drag.dragging() === projectId ? "" : undefined}
                          data-folder-id={projectId}
                        >
                          <ul class={FOLDER_ROWS}>
                            <FolderHeader
                              folder={folder()}
                              open={!closedFolders().has(projectId)}
                              renaming={renamingProject() === projectId}
                              draggable={projectSort() === "manual"}
                              onDragStart={(event) =>
                                drag.begin(event, projectId, (x, y) =>
                                  openProjectMenu(projectId, x, y),
                                )
                              }
                              onToggle={() => void dispatch(toggleFolder, environment, projectId)}
                              onMenu={(x, y) => openProjectMenu(projectId, x, y)}
                              onRenamed={(title) => {
                                setRenamingProject(null);
                                const trimmed = title?.trim();
                                if (trimmed && trimmed !== folder().Project?.title) {
                                  dispatch(projectCommand, environment, projectId, {
                                    Kind: "rename",
                                    Title: trimmed,
                                  });
                                }
                              }}
                            />
                            {rows(
                              () =>
                                closedFolders().has(projectId)
                                  ? folder().Threads.filter((thread) => thread.id === selected())
                                  : folder().Threads,
                              (thread) => card(thread, "active", true, undefined, true),
                            )}
                          </ul>
                        </li>
                      );
                    }}
                  </For>
                  <Show when={dropLine()}>
                    {(line) => (
                      <li
                        class="pointer-events-none absolute right-1 left-1 h-0.5 rounded-[1px] bg-primary"
                        style={{ top: `${line().Top}px` }}
                        aria-hidden="true"
                      />
                    )}
                  </Show>
                </Show>
                <Show when={sections().Pinned.length === 0 && sections().Active.length === 0}>
                  <li class="list-none px-2.5 py-2 text-[0.875rem] text-muted-foreground">
                    All clear.
                  </li>
                </Show>
                <Show when={sections().Working.length > 0}>
                  <SectionHeader
                    label="Working"
                    count={sections().Working.length}
                    open={shelves().WorkingOpen}
                    onToggle={() => void dispatch(toggleShelf, environment, "Working")}
                  />
                  <For each={shelf(sections().Working, shelves().WorkingOpen)}>
                    {(thread) => card(thread, "active")}
                  </For>
                </Show>
                <Show when={sections().Snoozed.length > 0}>
                  <SectionHeader
                    label="Snoozed"
                    count={sections().Snoozed.length}
                    open={shelves().SnoozedOpen}
                    onToggle={() => void dispatch(toggleShelf, environment, "Snoozed")}
                  />
                  {rows(
                    () => shelf(sections().Snoozed, shelves().SnoozedOpen),
                    (thread) => card(thread, "snoozed"),
                  )}
                </Show>
                <Show when={layout().Settled.Count > 0}>
                  <SectionHeader
                    label="Settled"
                    count={layout().Settled.Count}
                    open={shelves().SettledOpen}
                    onToggle={() => void dispatch(toggleShelf, environment, "Settled")}
                  />
                  {rows(
                    () => layout().Settled.Rows,
                    (thread) => card(thread, "settled"),
                  )}
                  <Show when={shelves().SettledOpen && layout().Settled.Hidden > 0}>
                    <li class="list-none">
                      <button
                        type="button"
                        class="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground aria-disabled:cursor-default"
                        aria-disabled={loadingSettled() ? "true" : undefined}
                        onClick={() => {
                          if (!loadingSettled()) void dispatch(showMoreSettled, environment);
                        }}
                      >
                        <ChevronDown class="size-4 shrink-0" />
                        {loadingSettled()
                          ? "Loading"
                          : shelves().SettledFailed
                            ? "Could not load older threads. Retry"
                            : `Show ${Math.min(layout().Settled.Hidden, SETTLED_PAGE)} more`}
                      </button>
                    </li>
                  </Show>
                </Show>
              </ul>
            </Show>
          </SidebarGroup>
        </SidebarContent>
        <Presence when={menuThread() === undefined ? undefined : menu()} keyed>
          {(held) => {
            const at = held();
            const thread = untrack(() => shellState().Threads[at.Id]!);
            return (
              <ThreadMenu
                thread={thread}
                x={at.X}
                y={at.Y}
                onRename={() => setRenaming(thread.id)}
                onConfirm={(kind) => setConfirming({ Ids: [thread.id], Kind: kind, Bulk: false })}
                onCustomSnooze={() => setCustomSnooze({ Ids: [thread.id], Bulk: false })}
                onMove={() => setMoving({ Id: thread.id, ProjectId: null })}
                onGroup={() => setGroupRequest({ Kind: "add", Ids: [thread.id] })}
                onClose={() => setMenu(null)}
              />
            );
          }}
        </Presence>
        <Presence when={shellState().Threads[moving()?.Id ?? ""] && moving()} keyed>
          {(held) => (
            <Portal>
              <MoveThreadDialog
                thread={shellState().Threads[held().Id]!}
                projectId={held().ProjectId}
                onClose={() => setMoving(null)}
              />
            </Portal>
          )}
        </Presence>
        <Presence when={menuDraft() === undefined ? undefined : draftMenu()} keyed>
          {(held) => {
            const at = held();
            const draft = untrack(() => menuDraft()!);
            return <DraftMenu draft={draft} x={at.X} y={at.Y} onClose={() => setDraftMenu(null)} />;
          }}
        </Presence>
        <Presence when={bulkThreads().length > 0 ? bulkMenu() : undefined} keyed>
          {(held) => (
            <BulkThreadMenu
              threads={bulkThreads()}
              x={held().X}
              y={held().Y}
              onConfirm={(kind, threads) =>
                setConfirming({ Ids: threads.map((thread) => thread.id), Kind: kind, Bulk: true })
              }
              onCustomSnooze={() => setCustomSnooze({ Ids: [...selection().Ids], Bulk: true })}
              onGroup={() => setGroupRequest({ Kind: "add", Ids: [...selection().Ids] })}
              onDone={clearPicked}
              onClose={() => setBulkMenu(null)}
            />
          )}
        </Presence>
        <Presence when={menuHeading() === undefined ? undefined : groupMenu()} keyed>
          {(held) => {
            const at = held();
            // The menu keeps the heading it opened on while it closes, after the group may be gone.
            const opened = untrack(() => menuHeading()!);
            const heading = () => layout().Groups?.Headings[at.Id] ?? opened;
            return (
              <ThreadGroupMenu
                heading={heading()}
                x={at.X}
                y={at.Y}
                onEdit={(kind) => setGroupRequest({ Kind: kind, Group: heading().Group })}
                onUnpin={(threadIds) => {
                  if (environmentConfirmThreadUnpin())
                    setUnpinning({ Name: heading().Group.name, Ids: threadIds });
                  else unpinAll(threadIds);
                }}
                onCustomSnooze={(threadIds) => setCustomSnooze({ Ids: threadIds, Bulk: false })}
                onClose={() => setGroupMenu(null)}
              />
            );
          }}
        </Presence>
        <Presence when={groupRequest()} keyed>
          {(held) => (
            <Portal>
              <ThreadGroupDialog
                request={held()}
                onDone={clearPicked}
                onClose={() => setGroupRequest(null)}
              />
            </Portal>
          )}
        </Presence>
        <Presence when={unpinning()} keyed>
          {(held) => {
            const { Name: name, Ids: threadIds } = held();
            return (
              <Portal>
                <ThreadConfirmDialog
                  kind="unpinGroup"
                  title={name}
                  onConfirm={() => unpinAll(threadIds)}
                  onClose={() => setUnpinning(null)}
                />
              </Portal>
            );
          }}
        </Presence>
        <Presence when={customSnooze()} keyed>
          {(held) => (
            <Portal>
              <CustomSnoozeDialog
                onSnooze={(until) => {
                  void dispatch(snoozeThreads, environment, held().Ids, until);
                  if (held().Bulk) clearPicked();
                }}
                onEditOptions={() => {
                  sheet.setOpen(false);
                  void dispatch(openView, environment, { Kind: "settings", Page: "threads" }).then(
                    () => scrollToSetting(SNOOZE_OPTIONS_ID),
                  );
                }}
                onClose={() => setCustomSnooze(null)}
              />
            </Portal>
          )}
        </Presence>
        <Presence when={menuProject() === undefined ? undefined : projectMenu()} keyed>
          {(held) => {
            const at = held();
            const project = untrack(() => shellState().Projects[at.Id]!);
            return (
              <ProjectMenu
                project={project}
                x={at.X}
                y={at.Y}
                onRename={() => setRenamingProject(project.id)}
                onRemove={() => setRemovingProject(project.id)}
                onHide={() => void dispatch(setProjectHidden, environment, project.id, true)}
                onClose={() => setProjectMenu(null)}
              />
            );
          }}
        </Presence>
        <Presence when={shellState().Projects[removingProject() ?? ""]} keyed>
          {(project) => (
            <Portal>
              <RemoveProjectDialog project={project()} onClose={() => setRemovingProject(null)} />
            </Portal>
          )}
        </Presence>
        <Presence when={confirming()} keyed>
          {(held) => {
            const { Ids: threadIds, Kind: kind, Bulk: bulk } = held();
            return (
              <Portal>
                <ThreadConfirmDialog
                  kind={kind}
                  title={
                    bulk && (kind === "delete" || threadIds.length > 1)
                      ? threadIds.length
                      : (shellState().Threads[threadIds[0]!]?.title ?? "this thread")
                  }
                  onConfirm={() => {
                    if (bulk && kind === "delete") {
                      void dispatch(deleteThreads, environment, threadIds);
                      return;
                    }
                    if (bulk) clearPicked();
                    for (const threadId of threadIds) {
                      if (kind === "archive") void dispatch(archiveThread, environment, threadId);
                      else void dispatch(threadCommand, environment, threadId, { Kind: kind });
                    }
                  }}
                  onClose={() => setConfirming(null)}
                />
              </Portal>
            );
          }}
        </Presence>
        <Show when={folders().get(drag.dragging() ?? "")} keyed>
          {(folder) => (
            <Portal>
              <div class={DRAG_GHOST} ref={drag.setGhost} aria-hidden="true">
                <ProjectBadge project={folder.Project} size={12} />
                <span>{folder.Project?.title ?? "Unknown project"}</span>
              </div>
            </Portal>
          )}
        </Show>
        <Show when={draggedPin()} keyed>
          {(thread) => (
            <Portal>
              <div
                class={[DRAG_GHOST, { invisible: threadDrag.carried() !== null }]}
                ref={pinDrag.setGhost}
                aria-hidden="true"
              >
                <span class="truncate">{thread.title}</span>
              </div>
            </Portal>
          )}
        </Show>
        <Show when={threadDrag.carried()}>
          {(carried) => (
            <Portal>
              <div
                class="pointer-events-none fixed top-0 left-0 z-140 flex max-w-72 items-center gap-2 rounded-lg border border-border bg-popover px-3 py-2 text-sm text-foreground shadow-lg [&_svg]:size-4 [&_svg]:flex-none [&_svg]:text-secondary-label"
                ref={threadDrag.setGhost}
                aria-hidden="true"
              >
                <MessagesSquare />
                <span class="truncate">{carried().Title}</span>
                <Show when={carried().Count > 1}>
                  <span class="flex-none rounded-full bg-muted px-1.5 text-xs text-secondary-label">
                    +{carried().Count - 1}
                  </span>
                </Show>
                <Show when={carried().Hint}>
                  {(hint) => (
                    <span class="max-w-40 flex-none truncate text-xs text-secondary-label">
                      {hint()}
                    </span>
                  )}
                </Show>
              </div>
            </Portal>
          )}
        </Show>
        <SidebarFooter />
      </div>
    </nav>
  );
};
export const Sidebar = (props: { state: IShell }) => {
  return (
    <Shell value={props.state}>
      <SidebarBody />
    </Shell>
  );
};
