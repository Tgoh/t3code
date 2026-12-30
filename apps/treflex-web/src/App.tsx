import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import { DEFAULT_CLIENT_SETTINGS, type KeybindingCommand } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  For,
  getOwner,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  runWithOwner,
  Show,
  Switch,
} from "solid-js";

import { AddProjectPalette } from "./AddProject";
import { appearanceVariables, applyVariables } from "./appearanceVariables";
import { ProjectBadge } from "./brand";
import { setBroadcastMask } from "./broadcastMask";
import { reopenClosedTab } from "./ClosedTabs";
import { CommandPalette } from "./CommandPalette";
import { Composer, COMPOSER_LANE, FileDropSection } from "./Composer";
import {
  FOCUS_OPEN_COMPOSER_EVENT,
  TOGGLE_DICTATION_EVENT,
  typeIntoComposer,
} from "./composerFocus";
import {
  pasteToFocusComposer,
  shouldRedirectInputToComposer,
  shouldTypeToFocusComposer,
} from "./composerFocusRedirect";
import { createComposerGlide } from "./composerGlide";
import { HomeView, NewThreadHeadline } from "./NewThreadHero";
import { DEFAULT_PANEL_ANIMATION_MS } from "./settingsPages";
import { openDevicePicker } from "./DeviceTabs";
import Dictation, { releaseDictation } from "./Dictation";
import { DictationIndicator } from "./DictationControls";
import { DICTATES } from "./dictationPresence";
import { holdDictation } from "./dictationShortcut";
import { createDetailsStage, StageDetails } from "./detailsStage";
import Environment from "./Environment";
import { saveFiles } from "./FileDrafts";
import { FloatingBrowser } from "./FloatingBrowser";
import { FolderCatalog } from "./FolderCatalog";
import { GuestShareDialogHost } from "./GuestShareControls";
import { ThreadMenu } from "./HeaderActions";
import type { IIssuesPage } from "./IssuesPage";
import { LayoutApprovalDialog } from "./ThreadDetailsWorkspace";
import {
  adjacentThread,
  isEditable,
  newThreadProject,
  pinShortcutAction,
  resolveShortcutCommand,
  shortcutLabel,
} from "./keybindings";
import {
  COMPOSER_SELECTOR,
  CONFIRM_UNPIN_EVENT,
  FIND_SELECTOR,
  type IComposerCommands,
  type INavigation,
  type IPaletteView,
  type ISettingPlace,
  NavigationContext,
  OPEN_SETTING_EVENT,
  OPEN_THREAD_EVENT,
  RENAME_THREAD_EVENT,
  scrollToSetting,
  SEARCH_SELECTOR,
  useNavigation,
} from "./navigation";
import { LinkedPromptDialog } from "./LinkedPromptDialog";
import { NoticeSignIns } from "./McpSignInNotice";
import { createOverlayStack, OverlayContext } from "./overlays";
import { CloneToasts } from "./ProjectClone";
import { RecentThreadSwitcher } from "./RecentThreadSwitcher";
import Root from "./Root";
import { PageFailed } from "./PageFailed";
import { SettingsView } from "./SettingsView";
import {
  createKeyDispatcher,
  inBrowserPanel,
  runConversationCommand,
  runIssuesPanelShortcut,
  runPanelShortcut,
  runPullsShortcut,
  terminalOwner,
} from "./shortcuts";
import { Sidebar, SidebarToggle } from "./Sidebar";
import { SidebarRail, SidebarRestoreHandle } from "./SidebarRail";
import { type ISidebarSize, shownSidebarWidth, sidebarMinWidth } from "./sidebarWidth";
import ThreadSession, {
  hideRightPanel,
  joinedGroup,
  openBrowserTab,
  openDiff,
  openTerminalTab,
  panels,
  projectId,
  projectName as projectNameSelector,
  searchRoot,
  startingThread,
  toggleRightPanel,
  type IThreadSession,
} from "./ThreadSession";
import { PanelRow, RightPanelFrame, usePanelLayout } from "./RightPanelFrame";
import { openFiles } from "./Files";
import { draftSurfaceActions, type ISurfaceKind } from "./surfaces";
import { TerminalPanel, useTerminalMenuItem } from "./TerminalPanel";
import { ThreadBanners } from "./ThreadBanners";
import { CHAT_STAGE, ThreadView } from "./ThreadView";
import { installMenuPress } from "./ui/menuPress";
import { Empty, EmptyDescription, EmptyHeader } from "./ui/Empty";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { BREADCRUMB, CRUMB_MUTED, CRUMB_SEPARATOR, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { Presence, usePresence } from "./ui/Presence";
import { SheetBackdrop } from "./ui/Sheet";
import { AnchoredToasts, Toasts } from "./ui/Toast";
import { TooltipHost } from "./ui/Tooltip";
import { draftCards } from "./Drafts";
import { undoLatest } from "./ThreadUndo";
import { createUndoKeys } from "./undoKeys";
import { UnpairedPage } from "./UnpairedPage";
import { usageShortcutView } from "./usageShortcuts";
import { UsageView } from "./UsageView";
import { ViewportDebug } from "./ViewportDebug";
import { loadInbox } from "./inboxLoader";
import { loadPulls } from "./pullsLoader";
import { togglePagePanel } from "./PagePanel";
import { showSidebar } from "./WorkflowsPage";
import {
  createMediaQuery,
  createSidebarSheet,
  PANEL_SHEET_QUERY,
  SIDEBAR_SHEET_QUERY,
  SidebarSheetContext,
  trackVisualViewport,
  useSidebarSheet,
} from "./viewport";
import type { IDictation } from "./Dictation";
import type { IRoot } from "./Root";
import { visibleThreadId } from "./checkout";
import { confirmThreadUnpin, openView } from "./Settings";
import { setAppearanceMode, setPreferences, sidebarLayout } from "./Preferences";
import { toggleThemeEditor } from "./ThemeEditor";
import type { IResultFind } from "./threadSearch";
import { APPEARANCE_MODES } from "./themePaletteItems";
import { toastManager } from "./ui/toastStore";
import {
  type IEnvironment,
  activeProjects,
  commandThreadId,
  currentProjectId,
  keybindings as keybindingsSelector,
  newThread,
  openSearchResult,
  panelShortcuts,
  regenerateTitles,
  selectThread,
  selectedDraftSession,
  selectedOpenThread,
  threadCommand,
  toggleSettleOpenThread,
} from "./Environment";

const ThemeEditorPanel = lazy(async () => ({
  default: (await import("./ThemeEditorPanel")).ThemeEditorPanel,
}));
const WorkflowsView = lazy(async () => {
  const [{ WorkflowsView: view }] = await Promise.all([import("./WorkflowsView"), loadInbox()]);
  return { default: view };
});

const IssuesView = lazy(async () => ({ default: (await import("./IssuesView")).IssuesView }));

const onScreen = (page: IIssuesPage | null) => (page?.Shown === true ? page : null);

const PullRequestsView = lazy(async () => {
  const [{ PullRequestsView: view }] = await Promise.all([
    import("./PullRequestsView"),
    loadPulls(),
  ]);
  return { default: view };
});

/**
 * What stands above a new thread's message box, which it holds near the middle of the page. It
 * gives its height up to a box that would run off the foot. The keyboard's rule uses the height the
 * page has without one, so the box stays put as it opens.
 */
const HEADROOM =
  "pointer-events-none! flex min-h-0 shrink! flex-col justify-end overflow-hidden pb-4 [--under-lane:calc(var(--composer-gap,21px)+var(--safe-bottom))] basis-[max(0px,calc(50%+var(--under-lane)/2-5rem))] [@media(max-height:34rem)]:basis-[max(0px,calc(100%+var(--under-lane)-12rem))] [:root[data-keyboard=open]_&]:basis-[calc(50dvh-var(--workspace-topbar-height)/2-5rem)]";

const NewThreadViewBody = () => {
  const session = useProvider(ThreadSession);
  const sessionProjectName = useSelect(projectNameSelector, session);
  const sessionProjectId = useSelect(projectId, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const projectName = () => sessionProjectName() ?? "Unknown project";
  const sessionState = useEntity(session);
  const sessionGroup = useSelect(joinedGroup, session);
  const details = createDetailsStage();
  const dispatch = useDispatch();
  const terminalItem = useTerminalMenuItem();
  const navigation = useNavigation();
  const layout = usePanelLayout();
  const sessionPanels = useSelect(panels, session);
  const filesRoot = useSelect(searchRoot, session);
  const launcher = () =>
    draftSurfaceActions({
      BrowserAvailable: sessionPanels().Browser,
      TerminalAvailable: sessionPanels().Details,
      FilesAvailable: filesRoot() !== null,
      DiffAvailable: sessionPanels().Diff,
    });
  const openSurface = (kind: ISurfaceKind) => {
    if (kind === "terminal") void dispatch(openTerminalTab, session);
    else if (kind === "browser") void dispatch(openBrowserTab, session);
    else if (kind === "files") void dispatch(openFiles, session);
    else if (kind === "diff") void dispatch(openDiff, session, null, null);
    else if (kind === "device") void dispatch(openDevicePicker, session);
  };
  const menuItems = () => [
    ...details.menuItems(),
    ...terminalItem(),
    {
      Label: "Right panel",
      On: layout.open(),
      Shortcut: navigation.shortcut("rightPanel.toggle"),
      Run: () => void dispatch(toggleRightPanel, session),
    },
  ];
  const sessionStarting = useSelect(startingThread, session);
  const centred = () => !sessionStarting();
  let lane: HTMLDivElement | undefined;
  createComposerGlide({
    lane: () => lane,
    centred,
    threadId: () => sessionState().ThreadId,
    duration: () =>
      environmentState().Local.Preferences.PanelAnimation ?? DEFAULT_PANEL_ANIMATION_MS,
  });
  let stage!: HTMLDivElement;
  onSettled(() => {
    const observer = new ResizeObserver(() =>
      details.measure({ Width: stage.clientWidth, Height: stage.clientHeight }),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  });
  return (
    <PanelRow layout={layout}>
      <FileDropSection away={layout.maximized()}>
        <PageHeader>
          <SidebarToggle />
          <div class={BREADCRUMB}>
            <ProjectBadge
              project={environmentState().Replica.Shell.Projects[sessionProjectId() ?? ""]}
              size={14}
            />
            <span class={CRUMB_MUTED}>
              <MiddleTruncate value={projectName()} />
            </span>
            <span class={CRUMB_SEPARATOR}>/</span>
            <h1 class={CRUMB_TITLE}>New thread</h1>
            <Show when={sessionGroup().Group}>
              {(group) => (
                <span class={CRUMB_MUTED}>
                  <MiddleTruncate value={`in ${group().name}`} />
                </span>
              )}
            </Show>
          </div>
          <div class="flex flex-none gap-1">
            <ThreadMenu
              ref={details.setAnchor}
              threadId={sessionState().ThreadId}
              items={menuItems()}
            />
          </div>
        </PageHeader>
        <div class={[CHAT_STAGE, details.stageClass()]} style={details.stageStyle()} ref={stage}>
          <ThreadBanners />
          <StageDetails
            stage={details}
            branch={sessionState().Workspace?.Branch ?? null}
            running={false}
          />
          <FloatingBrowser stage={details} />
          <div class="min-h-0 flex-1" />
          <div
            ref={(element) => (lane = element)}
            class={`${COMPOSER_LANE} data-hero:top-0 data-hero:flex data-hero:flex-col data-hero:*:shrink-0`}
            data-hero={centred() ? "" : undefined}
          >
            <Show when={centred()}>
              <div class={HEADROOM}>
                <NewThreadHeadline />
              </div>
            </Show>
            <Composer expanded={centred()} />
          </div>
        </div>
        <Show when={sessionState().Terminal.Open}>
          <TerminalPanel state={sessionState().Terminal} />
        </Show>
      </FileDropSection>
      <RightPanelFrame layout={layout} actions={launcher()} onAdd={openSurface} />
      <LayoutApprovalDialog />
    </PanelRow>
  );
};
const NewThreadView = (props: { state: IThreadSession }) => {
  return (
    <ThreadSession value={props.state}>
      <FolderCatalog>
        <NewThreadViewBody />
      </FolderCatalog>
    </ThreadSession>
  );
};

const nextFrame = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

const EnvironmentViewBody = () => {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentKeybindings = useSelect(keybindingsSelector, environment);
  const environmentActiveProjects = useSelect(activeProjects, environment);
  const environmentCurrentProjectId = useSelect(currentProjectId, environment);
  const environmentSidebarLayout = useSelect(sidebarLayout, environment);
  const environmentDraftCards = useSelect(draftCards, environment);
  const environmentConfirmThreadUnpin = useSelect(confirmThreadUnpin, environment);
  const environmentPanelShortcuts = useSelect(panelShortcuts, environment);
  const issuesPage = () => onScreen(environmentState().Local.IssuesPage);
  const environmentVisibleThreadId = useSelect(visibleThreadId, environment);
  const environmentCommandThreadId = useSelect(commandThreadId, environment);
  const environmentSelectedDraftSession = useSelect(selectedDraftSession, environment);
  const sidebar = createSidebarSheet(
    createMediaQuery(SIDEBAR_SHEET_QUERY),
    () => environmentState().Local.SelectedThreadId,
    {
      collapsed: () => {
        const { Preferences, WorkflowsPage } = environmentState().Local;
        return (
          Preferences.SidebarCollapsed || (WorkflowsPage !== null && !WorkflowsPage.SidebarShown)
        );
      },
      onChange: (collapsed) => {
        const { Preferences, WorkflowsPage } = environmentState().Local;
        if (WorkflowsPage !== null) void dispatch(showSidebar, WorkflowsPage.$Id, !collapsed);
        if (WorkflowsPage === null || Preferences.SidebarCollapsed)
          void dispatch(setPreferences, environment, { SidebarCollapsed: collapsed });
      },
    },
  );
  // Follows appInit.tsx: styles.css sizes --chat-content-max-width from this attribute.
  createEffect(
    () => environmentState().Local.ClientSettings?.chatWidth ?? "comfortable",
    (chatWidth) => {
      document.documentElement.dataset.chatWidth = chatWidth;
    },
  );
  createEffect(
    () => {
      const { ClientSettings, Preferences } = environmentState().Local;
      return appearanceVariables(
        Preferences.SeparateFonts,
        ClientSettings ?? DEFAULT_CLIENT_SETTINGS,
        Preferences.PanelAnimation,
      );
    },
    (variables) => applyVariables(document.documentElement, variables),
  );
  // styles.css sets the diff colors from this attribute.
  createEffect(
    () => environmentState().Local.ClientSettings?.diffColorScheme ?? "red-green",
    (scheme) => {
      document.documentElement.dataset.diffColorScheme = scheme;
    },
  );
  createEffect(
    () => environmentState().Local.ClientSettings?.broadcastMode,
    (on) => {
      if (on !== undefined) setBroadcastMask(on);
    },
  );
  const keybindings = () => environmentKeybindings();
  const platform = navigator.platform;
  const dispatch = useDispatch();
  const [palette, setPalette] = createSignal<IPaletteView | null>(null);
  // Each open is a new session with its own Presence, so a reopen mounts a fresh palette while
  // the closing one exits with its old content. The two latest are enough to cover an exit.
  // The commands and the file searches are one dialog, so moving between them keeps the session.
  const paletteSession = createMemo<{ View: IPaletteView } | null>((held = null) => {
    const view = palette();
    if (view === null) return null;
    return held !== null && held.View !== "add-project" && view !== "add-project"
      ? held
      : { View: view };
  });
  const paletteSessions = createMemo<ReadonlyArray<{ View: IPaletteView }>>((held = []) => {
    const session = paletteSession();
    return session === null || held.includes(session) ? held : [...held.slice(-1), session];
  });
  // The on-screen keyboard would cover a phone's thread, so the sheet layout leaves focus alone.
  const focusComposer = () => {
    if (sidebar.sheet()) return;
    nextFrame(() => document.querySelector<HTMLElement>(COMPOSER_SELECTOR)?.focus());
  };
  const focusSearch = () => {
    if (sidebar.sheet()) sidebar.setOpen(true);
    else if (sidebar.collapsed()) sidebar.toggle();
    nextFrame(() => document.querySelector<HTMLInputElement>(SEARCH_SELECTOR)?.focus());
  };
  const goToThread = (threadId: string, searchQuery?: string, find?: IResultFind) => {
    sidebar.choseThread();
    if (find === undefined) {
      void dispatch(selectThread, environment, threadId, searchQuery);
      focusComposer();
      return;
    }
    void dispatch(openSearchResult, environment, threadId, find, searchQuery);
    nextFrame(() => {
      const field = document.querySelector<HTMLInputElement>(FIND_SELECTOR);
      if (field === null) return focusComposer();
      field.focus({ preventScroll: true });
      field.select();
    });
  };
  const projectIds = () => environmentActiveProjects().map((project) => project.id);
  const newThreadHere = () => {
    const projectId = environmentCurrentProjectId() ?? projectIds()[0] ?? null;
    if (projectId === null) return setPalette("new-thread-in");
    void dispatch(newThread, environment, projectId);
    focusComposer();
  };
  const renameThread = () => {
    const threadId = environmentCommandThreadId();
    if (threadId === null || environmentState().Replica.Shell.Threads[threadId] === undefined)
      return false;
    if (sidebar.sheet()) sidebar.setOpen(true);
    else if (sidebar.collapsed()) sidebar.toggle();
    nextFrame(() =>
      window.dispatchEvent(new CustomEvent(RENAME_THREAD_EVENT, { detail: threadId })),
    );
    return true;
  };
  const pullsPage = () => {
    const page = environmentState().Local.PullRequestsPage;
    return page?.Shown === true ? page : null;
  };
  const pagePanel = () => (issuesPage() ?? pullsPage())?.Panel;
  const runCommand = (command: KeybindingCommand, event: KeyboardEvent): boolean => {
    switch (command) {
      case "commandPalette.toggle": {
        const view = palette();
        setPalette(view === null || view === "files" || view === "contents" ? "root" : null);
        return true;
      }
      case "filePicker.toggle":
        setPalette(palette() === "files" ? null : "files");
        return true;
      case "projectSearch.toggle":
        setPalette(palette() === "contents" ? null : "contents");
        return true;
      case "theme.select":
        setPalette("change-theme");
        return true;
      case "appearance.cycle": {
        const at = APPEARANCE_MODES.findIndex(
          ({ Mode }) => Mode === environmentState().Local.Preferences.AppearanceMode,
        );
        const next = APPEARANCE_MODES[(at + 1) % APPEARANCE_MODES.length]!;
        void dispatch(setAppearanceMode, environment, next.Mode);
        toastManager.add({
          id: "appearance-cycle",
          title: `Appearance: ${next.Label}`,
          timeout: 1500,
        });
        return true;
      }
      case "themeEditor.toggle":
        void dispatch(toggleThemeEditor, environment);
        return true;
      case "sidebar.toggle":
        sidebar.toggle();
        return true;
      case "chat.new": {
        const projectId = newThreadProject(
          environmentSidebarLayout().Scope,
          projectIds(),
          environmentCurrentProjectId(),
        );
        if (projectId === null) setPalette("new-thread-in");
        else {
          void dispatch(newThread, environment, projectId);
          focusComposer();
        }
        return true;
      }
      case "chat.newLocal":
        newThreadHere();
        return true;
      case "thread.previous":
      case "thread.next": {
        const target = adjacentThread(
          [
            ...environmentDraftCards().map((draft) => draft.ThreadId),
            ...environmentSidebarLayout().Order,
          ],
          environmentState().Local.SelectedThreadId,
          command === "thread.next" ? "next" : "previous",
        );
        if (target === null) return false;
        goToThread(target);
        return true;
      }
      case "workspace.focusNext":
      case "workspace.focusPrevious":
        if (document.activeElement?.closest("[data-sidebar]")) focusComposer();
        else focusSearch();
        return true;
      case "view.reopenClosed":
        if (environmentState().Local.ClosedTabs.length === 0) return false;
        void dispatch(reopenClosedTab, environment);
        return true;
      case "usage.open":
        void dispatch(
          openView,
          environment,
          environmentState().Local.View?.Kind === "usage" ? null : { Kind: "usage" },
        );
        return true;
      case "usage.cost":
      case "usage.tokens":
      case "usage.limits":
      case "usage.period.day":
      case "usage.period.week":
      case "usage.period.month":
      case "usage.period.quarter": {
        const view = usageShortcutView(command, environmentState().Local.Preferences.Usage);
        if (view === null) return false;
        void dispatch(setPreferences, environment, { Usage: view });
        return true;
      }
      case "composer.dictation":
        if (
          document.querySelector(COMPOSER_SELECTOR) === null &&
          !document.activeElement?.closest(DICTATES)
        )
          return false;
        window.dispatchEvent(new Event(TOGGLE_DICTATION_EVENT));
        holdDictation(
          event,
          environmentState().Local.Preferences.DictationShortcut ?? "toggle",
          () => void dispatch(releaseDictation, environmentState().Local.Dictation),
        );
        return true;
      case "thread.rename":
        renameThread();
        return true;
      case "thread.settle":
        if (environmentVisibleThreadId() === null) return false;
        void dispatch(toggleSettleOpenThread, environment);
        return true;
      case "thread.pin": {
        const threadId = environmentCommandThreadId();
        const action = pinShortcutAction(
          threadId === null ? undefined : environmentState().Replica.Shell.Threads[threadId],
          environmentConfirmThreadUnpin(),
        );
        if (threadId === null || action === null) return false;
        if (action === "confirm-unpin")
          window.dispatchEvent(new CustomEvent(CONFIRM_UNPIN_EVENT, { detail: threadId }));
        else void dispatch(threadCommand, environment, threadId, { Kind: action });
        return true;
      }
      case "thread.regenerateTitle": {
        const threadId = environmentCommandThreadId();
        if (threadId === null || environmentState().Replica.Shell.Threads[threadId] === undefined)
          return false;
        void dispatch(regenerateTitles, environment, [threadId]);
        return true;
      }
      case "thread.toggleRead":
      case "chat.find":
        return !overlays.open() && runConversationCommand(command);
      case "thread.previousTurn":
      case "thread.nextTurn":
        return !event.isComposing && event.keyCode !== 229 && runConversationCommand(command);
      default:
        return (
          runIssuesPanelShortcut(command, issuesPage(), dispatch) ||
          runPanelShortcut(
            command,
            environmentPanelShortcuts(),
            dispatch,
            terminalOwner(event.target),
          ) ||
          runPullsShortcut(command, pullsPage(), dispatch) ||
          activeComposer()?.run(command, event) === true
        );
    }
  };
  const composers = new Set<IComposerCommands>();
  // A side pane's open picker renders outside the pane, so focus there can't name its box.
  const activeComposer = () => {
    const held = [...composers];
    return (
      held.find((composer) => composer.context().modelPickerOpen) ??
      held.find((composer) => composer.owns())
    );
  };
  const overlays = createOverlayStack();
  const panelSheet = createMediaQuery(PANEL_SHEET_QUERY);
  const composerCovered = () =>
    overlays.open() ||
    palette() !== null ||
    sidebar.open() ||
    environmentPanelShortcuts()?.RightPanelMaximized === true ||
    (panelSheet() && environmentPanelShortcuts()?.RightPanelOpen === true);
  let pasteAsTextUntil = 0;
  const onPasteAsTextKey = (event: KeyboardEvent) => {
    if (
      shouldRedirectInputToComposer(event) &&
      isPasteAsTextShortcut(event, isMacPlatform(platform))
    )
      pasteAsTextUntil = event.timeStamp + 1_000;
  };
  const onPaste = (event: ClipboardEvent) => {
    if (composerCovered()) return;
    const data = pasteToFocusComposer(event);
    if (data === null) return;
    const bypass = event.timeStamp <= pasteAsTextUntil;
    pasteAsTextUntil = 0;
    const typed = { Text: data.getData("text/plain"), Paste: true, Bypass: bypass, Data: data };
    if (!typeIntoComposer(typed)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const resolveCommand = (
    event: KeyboardEvent,
    // The file editor's field is inside a shadow root, whose host is the event's target out here.
    editableFocus = isEditable(event.composedPath()[0] ?? event.target),
  ) => {
    if (event.target instanceof Element && event.target.closest("[data-keybinding-capture]"))
      return null;
    const terminalFocus = terminalOwner(event.target) !== null;
    const command = resolveShortcutCommand(
      event,
      keybindings(),
      {
        terminalFocus,
        previewFocus: inBrowserPanel(event.target),
        editableFocus,
        composerFocus: event.target instanceof Element && event.target.matches(COMPOSER_SELECTOR),
        draftThreadRoute:
          environmentState().Local.View === null && environmentSelectedDraftSession() !== null,
        rightPanelOpen:
          environmentPanelShortcuts()?.RightPanelOpen === true || pagePanel()?.Open === true,
        usagePageOpen:
          environmentState().Local.View?.Kind === "usage" && !editableFocus && !overlays.open(),
        ...activeComposer()?.context(),
      },
      platform,
    );
    // A focused terminal owns Ctrl chords, such as tmux's Ctrl+B prefix.
    return command === "sidebar.toggle" && event.ctrlKey && terminalFocus ? null : command;
  };
  const undoKeys = createUndoKeys({
    offer: () => {
      const undo = environmentState().Local.ThreadUndo;
      return undo.Entries.length === 0 ? null : undo.Offers;
    },
    sidebarShown: () => (sidebar.sheet() ? sidebar.open() : !sidebar.collapsed()),
    covered: () => environmentState().Local.View !== null || palette() !== null || overlays.modal(),
    matches: (event, claimed) =>
      resolveCommand(event, claimed ? false : undefined) === "thread.undo",
    undo: () => void dispatch(undoLatest, environment),
  });
  const keys = createKeyDispatcher({
    overlays,
    paletteOpen: () => palette() !== null,
    resolve: (event) => resolveCommand(event),
    run: runCommand,
    typeIntoComposer: (event) =>
      !inBrowserPanel(event.target) &&
      shouldTypeToFocusComposer(event, composerCovered()) &&
      typeIntoComposer({ Text: event.key, Paste: false, Bypass: false }),
    closeSurface: (event) => {
      const panels = environmentPanelShortcuts();
      if (panelSheet() && panels?.RightPanelOpen === true && !panels.RightPanelMaximized) {
        void dispatch(hideRightPanel, panels.SessionId);
        return true;
      }
      const panel = pagePanel();
      if (panelSheet() && panel?.Open === true && !panel.Maximized) {
        void dispatch(togglePagePanel, panel);
        return true;
      }
      if (sidebar.open()) {
        sidebar.setOpen(false);
        return true;
      }
      if (pullsPage() === null || event.repeat) return false;
      void dispatch(openView, environment, null);
      return true;
    },
  });
  const onPointerDown = (event: PointerEvent) => {
    if (event.target instanceof Node) overlays.press(event.target);
  };
  const onOpenThread = (event: Event) => goToThread((event as CustomEvent<string>).detail);
  const onOpenSetting = (event: Event) => {
    const { Page, SettingId } = (event as CustomEvent<ISettingPlace>).detail;
    void dispatch(openView, environment, { Kind: "settings", Page }).then(() =>
      scrollToSetting(SettingId),
    );
  };
  window.addEventListener(OPEN_THREAD_EVENT, onOpenThread);
  window.addEventListener(OPEN_SETTING_EVENT, onOpenSetting);
  window.addEventListener(FOCUS_OPEN_COMPOSER_EVENT, focusComposer);
  window.addEventListener("keydown", keys.onKeyDown);
  window.addEventListener("keydown", undoKeys.onKeyDown, true);
  window.addEventListener("input", undoKeys.onInput, true);
  window.addEventListener("keydown", onPasteAsTextKey, true);
  window.addEventListener("paste", onPaste, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  onCleanup(installMenuPress());
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    const { FileDrafts, WorkflowDrafts } = environmentState().Local;
    if (Object.values(WorkflowDrafts).some((edit) => edit.Text !== null)) event.preventDefault();
    if (Object.keys(FileDrafts).length === 0) return;
    void dispatch(saveFiles, environment);
    event.preventDefault();
  };
  // An iPhone ends a hidden page without `beforeunload`.
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") void dispatch(saveFiles, environment);
  };
  window.addEventListener("beforeunload", onBeforeUnload);
  document.addEventListener("visibilitychange", onVisibilityChange);
  onCleanup(() => {
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener(OPEN_THREAD_EVENT, onOpenThread);
    window.removeEventListener(OPEN_SETTING_EVENT, onOpenSetting);
    window.removeEventListener(FOCUS_OPEN_COMPOSER_EVENT, focusComposer);
    window.removeEventListener("keydown", keys.onKeyDown);
    window.removeEventListener("keydown", undoKeys.onKeyDown, true);
    window.removeEventListener("input", undoKeys.onInput, true);
    window.removeEventListener("keydown", onPasteAsTextKey, true);
    window.removeEventListener("paste", onPaste, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
  });
  const [viewportWidth, setViewportWidth] = createSignal(window.innerWidth);
  const onResize = () => setViewportWidth(window.innerWidth);
  window.addEventListener("resize", onResize);
  onCleanup(() => window.removeEventListener("resize", onResize));
  const [edgeDrag, setEdgeDrag] = createSignal<ISidebarSize | null>(null);
  const minSidebarWidth = () => {
    const settings = environmentState().Local.ClientSettings ?? DEFAULT_CLIENT_SETTINGS;
    return sidebarMinWidth(settings.fontSizeInterface);
  };
  const sidebarWidth = () =>
    edgeDrag()?.Width ??
    shownSidebarWidth(
      environmentState().Local.Preferences.SidebarWidth,
      viewportWidth(),
      minSidebarWidth(),
    );
  const onEdgeDragged = (size: ISidebarSize | null) => {
    if (size === null) return setEdgeDrag(null);
    if (size.Collapsed !== sidebar.collapsed()) sidebar.toggle();
    if (size.Collapsed) return setEdgeDrag(null);
    void dispatch(setPreferences, environment, { SidebarWidth: size.Width }).finally(() =>
      setEdgeDrag(null),
    );
  };
  const navigation: INavigation = {
    keybindings,
    shortcut: (command, context) => shortcutLabel(keybindings(), command, platform, context),
    palette,
    setPalette,
    goToThread,
    focusComposer,
    focusSearch,
    renameThread,
    takeLetters: keys.takeLetters,
    command: (event) => resolveCommand(event),
    addComposer: (composer) => {
      composers.add(composer);
      return () => composers.delete(composer);
    },
  };
  return (
    <div
      class={[
        "layout fixed inset-x-0 top-0 grid h-[var(--viewport-height,100%)] grid-cols-[calc(var(--sidebar-width)+env(safe-area-inset-left))_minmax(0,1fr)] pt-[env(safe-area-inset-top)] [&:is(.sidebar-sheet,.sidebar-collapsed)]:grid-cols-[minmax(0,1fr)]",
        {
          "sidebar-sheet": sidebar.sheet(),
          "sidebar-open": sidebar.open(),
          "sidebar-collapsed": edgeDrag()?.Collapsed ?? sidebar.collapsed(),
        },
      ]}
      style={{ "--sidebar-width": `${sidebarWidth()}px` }}
    >
      <SidebarSheetContext value={sidebar}>
        <OverlayContext value={overlays}>
          <NavigationContext value={navigation}>
            <Presence when={sidebar.open()}>
              {() => (
                <SheetBackdrop ref={usePresence().track} onClick={() => sidebar.setOpen(false)} />
              )}
            </Presence>
            <Sidebar state={environmentState().Replica.Shell} />
            <Show when={!sidebar.sheet() && !sidebar.collapsed()}>
              <SidebarRail
                width={sidebarWidth()}
                minWidth={minSidebarWidth()}
                onDrag={setEdgeDrag}
                onDone={onEdgeDragged}
                onReset={() => void dispatch(setPreferences, environment, { SidebarWidth: null })}
              />
            </Show>
            <Show when={sidebar.collapsed()}>
              <SidebarRestoreHandle
                minWidth={minSidebarWidth()}
                onDrag={setEdgeDrag}
                onDone={onEdgeDragged}
                onShow={() => sidebar.toggle()}
              />
            </Show>
            <EnvironmentMain state={environmentState().Local.Dictation} />
            <GuestShareDialogHost />
            <RecentThreadSwitcher state={environmentState().Replica.Shell} />
            <CloneToasts />
            <LinkedPromptDialog />
            <Show when={environmentState().Local.Themes.Draft?.Session} keyed>
              {(_session) => (
                <Loading>
                  <ThemeEditorPanel />
                </Loading>
              )}
            </Show>
            <For each={paletteSessions()}>
              {(session) => (
                <Presence when={paletteSession() === session}>
                  {() =>
                    session.View === "add-project" ? (
                      <AddProjectPalette onClose={() => setPalette(null)} />
                    ) : (
                      <CommandPalette
                        state={environmentState().Replica.Shell}
                        view={session.View}
                      />
                    )
                  }
                </Presence>
              )}
            </For>
          </NavigationContext>
        </OverlayContext>
      </SidebarSheetContext>
    </div>
  );
};
const EnvironmentView = (props: { state: IEnvironment }) => {
  return (
    <Environment value={props.state}>
      <EnvironmentViewBody />
    </Environment>
  );
};

const EnvironmentMainBody = () => {
  const dispatch = useDispatch();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentSelectedOpenThread = useSelect(selectedOpenThread, environment);
  const environmentSelectedDraftSession = useSelect(selectedDraftSession, environment);
  const sidebar = useSidebarSheet();
  return (
    <main class="h-full min-h-0 min-w-0 bg-background" inert={sidebar.open()}>
      <Switch fallback={<HomeView />}>
        <Match
          when={(() => {
            const view = environmentState().Local.View;
            return view?.Kind === "settings" ? view : null;
          })()}
        >
          {(view) => <SettingsView page={view().Page} />}
        </Match>
        <Match when={environmentState().Local.UsagePage} keyed>
          {(page) => <UsageView state={page} />}
        </Match>
        <Match when={environmentState().Local.WorkflowsPage} keyed>
          {(page) => (
            <Errored
              fallback={(error) => (
                <PageFailed
                  name="Workflows"
                  error={error()}
                  onClose={() => void dispatch(openView, environment, null)}
                />
              )}
            >
              <Loading>
                <WorkflowsView state={page} />
              </Loading>
            </Errored>
          )}
        </Match>
        <Match when={onScreen(environmentState().Local.IssuesPage)} keyed>
          {(page) => (
            <Errored
              fallback={(error) => (
                <PageFailed
                  name="Issues"
                  error={error()}
                  onClose={() => void dispatch(openView, environment, null)}
                />
              )}
            >
              <Loading>
                <IssuesView state={page} />
              </Loading>
            </Errored>
          )}
        </Match>
        <Match
          when={
            environmentState().Local.View?.Kind === "pulls" &&
            environmentState().Local.PullRequestsPage
          }
          keyed
        >
          {(page) => (
            <Errored
              fallback={(error) => (
                <PageFailed
                  name="Pull requests"
                  error={error()}
                  onClose={() => void dispatch(openView, environment, null)}
                />
              )}
            >
              <Loading>
                <PullRequestsView state={page} />
              </Loading>
            </Errored>
          )}
        </Match>
        <Match when={environmentSelectedOpenThread()} keyed>
          {(thread) => <ThreadView state={thread} />}
        </Match>
        <Match when={environmentSelectedDraftSession()} keyed>
          {(session) => <NewThreadView state={session} />}
        </Match>
      </Switch>
      <Show when={environmentState().Local.ViewportDebug}>
        <ViewportDebug />
      </Show>
      <DictationIndicator />
    </main>
  );
};
const EnvironmentMain = (props: { state: IDictation }) => {
  return (
    <Dictation value={props.state}>
      <NoticeSignIns>
        <EnvironmentMainBody />
      </NoticeSignIns>
    </Dictation>
  );
};

const AppBody = () => {
  const root = useProvider(Root);
  const rootState = useEntity(root);
  const owner = getOwner();
  // trackVisualViewport registers onCleanup, which onSettled's own scope refuses.
  onSettled(() => {
    runWithOwner(owner, () => trackVisualViewport(document.documentElement));
  });
  const activeThread = createMemo(() => {
    const environment = rootState().Environments.find((entry) => entry.Local.SelectedThreadId);
    const threadId = environment?.Local.SelectedThreadId;
    return environment && threadId ? { environmentId: environment.EnvironmentId, threadId } : null;
  });
  return (
    <>
      <Switch>
        <Match when={rootState().Phase === "loading"}>
          <Empty>
            <EmptyHeader>
              <EmptyDescription>Loading…</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Match>
        <Match when={rootState().Phase === "unpaired"}>
          <UnpairedPage />
        </Match>
        <Match when={rootState().Phase === "connected"}>
          <For each={rootState().Environments}>
            {(environment) => <EnvironmentView state={environment} />}
          </For>
        </Match>
      </Switch>
      <Toasts activeThread={activeThread()} />
      <AnchoredToasts activeThread={activeThread()} />
      <TooltipHost />
    </>
  );
};
export const App = (props: { state: IRoot }) => {
  return (
    <Root value={props.state}>
      <AppBody />
    </Root>
  );
};
