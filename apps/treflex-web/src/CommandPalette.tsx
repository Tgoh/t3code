import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { getLatestThreadForProject } from "@t3tools/client-runtime/state/thread-sort";
import { leadFor } from "@t3tools/client-runtime/state/thread-search";
import { visibleThreadPullRequests } from "@t3tools/client-runtime/thread-pull-requests";
import type { KeybindingCommand } from "@t3tools/contracts";
import {
  findSearchTokenRanges,
  isMessageWordMatch,
  type SearchRange,
} from "@t3tools/shared/paletteSearch";
import { markdownProseDirection, textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";
import type { JSX } from "@solidjs/web";

import {
  CommandPaletteContent,
  ITEM_ICON_CLASS,
  PaletteBackButton,
  PaletteEmptyState,
  PaletteResultRow,
  PaletteTitle,
  PrefixedTitle,
} from "./CommandPaletteContent";
import {
  filterPalette,
  type IPaletteGroup,
  type IPaletteIcon,
  type IPaletteItem,
  paletteRows,
  rootGroups,
} from "./paletteRanking";
import { ProjectBadge, ProviderIcon } from "./brand";
import Environment from "./Environment";
import { arrowStep, stepHighlight } from "./listNavigation";
import { paletteKey } from "./paletteKeys";
import { Highlighted } from "./Highlighted";
import { shortcutContextForCommand, shortcutLabel } from "./keybindings";
import { Folder, FolderGit2 } from "./icons";
import { shownStatus, STATUS_TONE, statusLabel } from "./ThreadCard";
import { modelDisplay, openSubagents } from "./ThreadSession";
import {
  Bot,
  CircleDot,
  FileSearch,
  FolderOpen,
  FolderPlus,
  GitPullRequestArrow,
  Link2,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  PenLine,
  Search,
  Settings,
  SquarePen,
  Sun,
  TextSearch,
  UserPlus,
  Workflow,
} from "./icons";
import { offersGuestLink, openGuestShare } from "./guestShare";
import { issuesOn, openView, workflowsOn, writeSetting } from "./Settings";
import { workflowsView } from "./Infrastructure/address";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { openPullRequests } from "./LinkedPullRequests";
import { openLinkDialog } from "./LinkPullRequestDialog";
import { useMessageSearch } from "./messageSearch";
import { orderProjects, toSortableThread } from "./projectOrder";
import { type IPaletteView, useNavigation } from "./navigation";
import Shell, {
  activityAt,
  backgroundRows,
  isSnoozed,
  sidebarStatus,
  sidebarThreads,
  subagentRequests,
  type IShell,
} from "./Shell";
import { ThemeCircle } from "./ThemePreview";
import { CHANGE_THEME, useThemePaletteItems } from "./themePaletteItems";
import { runConversationCommand } from "./shortcuts";
import { findForMatch, rankMessages, threadSubject } from "./threadSearch";
import { relativeTimeAgo } from "./timestamps";
import { CommandDialog, CommandDialogPopup, CommandGroup, CommandList } from "./ui/Command";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import {
  activeProjects,
  commandThreadId,
  currentProjectId,
  newThread,
  subagentsHost,
} from "./Environment";
import { visibleThreadId } from "./checkout";
import { FilePicker } from "./FilePicker";
import { projectSort } from "./Preferences";
import { ProjectSearch } from "./ProjectSearch";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

const META_TEXT = "min-w-0 truncate";
const MATCH_LINE = "flex min-w-0 gap-1 text-xs text-muted-foreground/85";
const MATCH_TEXT = "min-w-0 truncate";
const MATCH_MARK = "bg-transparent font-semibold text-foreground";
const DESCRIPTION = "min-w-0 text-muted-foreground/70 text-xs";

function rangesWithin(ranges: ReadonlyArray<SearchRange>, start: number, end: number) {
  return ranges.flatMap((range) => {
    const from = Math.max(range.start, start);
    const to = Math.min(range.end, end);
    return to > from ? [{ start: from - start, end: to - start }] : [];
  });
}

const ICONS: Record<IPaletteIcon, () => JSX.Element> = {
  "new-thread": () => <SquarePen class={ITEM_ICON_CLASS} />,
  "add-project": () => <FolderPlus class={ITEM_ICON_CLASS} />,
  project: () => <FolderOpen class={ITEM_ICON_CLASS} />,
  thread: () => <MessageSquare class={ITEM_ICON_CLASS} />,
  files: () => <FileSearch class={ITEM_ICON_CLASS} />,
  contents: () => <TextSearch class={ITEM_ICON_CLASS} />,
  focus: () => <Search class={ITEM_ICON_CLASS} />,
  rename: () => <PenLine class={ITEM_ICON_CLASS} />,
  link: () => <Link2 class={ITEM_ICON_CLASS} />,
  guest: () => <UserPlus class={ITEM_ICON_CLASS} />,
  subagents: () => <Bot class={ITEM_ICON_CLASS} />,
  workflows: () => <Workflow class={ITEM_ICON_CLASS} />,
  issues: () => <CircleDot class={ITEM_ICON_CLASS} />,
  "pull-requests": () => <GitPullRequestArrow class={ITEM_ICON_CLASS} />,
  settings: () => <Settings class={ITEM_ICON_CLASS} />,
  folder: () => <Folder class={ITEM_ICON_CLASS} />,
  theme: () => <Palette class={ITEM_ICON_CLASS} />,
  appearance: () => <Monitor class={ITEM_ICON_CLASS} />,
  light: () => <Sun class={ITEM_ICON_CLASS} />,
  dark: () => <Moon class={ITEM_ICON_CLASS} />,
};

const PROJECT_SETTINGS_TERMS = [
  "project",
  "settings",
  "name",
  "icon",
  "scripts",
  "model",
  "workspace",
  "grouping",
  "checkout",
  "remove",
  "t3.json",
];

const PULL_REQUEST_TERMS = [
  ...new Set(
    sourceControlClients.definitions.flatMap(({ changeRequest, label }) => {
      const short = changeRequest.shortLabel.toLowerCase();
      const words = label.toLowerCase().split(/[^a-z0-9]+/u);
      return [changeRequest.plural, `${short}s`, short, ...words].filter(Boolean);
    }),
  ),
  "review",
  "merge",
  "branch",
];

const NEW_THREAD_IN = "action:new-thread-in";

const OPENED_LISTS: readonly { View: IPaletteView; Item: IPaletteItem }[] = [
  {
    View: "new-thread-in",
    Item: {
      Value: NEW_THREAD_IN,
      Title: "New thread in...",
      SearchTerms: [],
      Icon: "new-thread",
    },
  },
  {
    View: "change-theme",
    Item: { Value: CHANGE_THEME, Title: "Change theme", SearchTerms: [], Icon: "theme" },
  },
];

const CommandPaletteBody = (props: { view: IPaletteView }) => {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentActiveProjects = useSelect(activeProjects, environment);
  const environmentProjectSort = useSelect(projectSort, environment);
  const environmentCurrentProjectId = useSelect(currentProjectId, environment);
  const environmentWorkflowsOn = useSelect(workflowsOn, environment);
  const environmentIssuesOn = useSelect(issuesOn, environment);
  const environmentSubagentsHost = useSelect(subagentsHost, environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellSidebarThreads = useSelect(sidebarThreads, shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const navigation = useNavigation();
  const listId = createUniqueId();
  const now = Date.now();
  const close = () => navigation.setPalette(null);

  const projects = createMemo(() =>
    orderProjects(
      environmentActiveProjects(),
      environmentProjectSort(),
      environmentState().Local.Preferences.ProjectOrder,
      shellSidebarThreads(),
    ),
  );
  const projectTitle = (projectId: string) => shellState().Projects[projectId]?.title ?? null;
  const threads = createMemo(() =>
    shellSidebarThreads().filter((thread) => thread.archivedAt == null),
  );
  const selected = useSelect(commandThreadId, environment);
  const visibleThread = useSelect(visibleThreadId, environment);

  const runs = new Map<string, () => void>();
  const keepsOpen = new Set<string>();
  const run = (value: string, action: () => void, keepOpen = false) => {
    runs.set(value, action);
    if (keepOpen) keepsOpen.add(value);
  };

  const openProject = (projectId: string) => {
    const at = now;
    const openable = threads().filter(
      (thread) =>
        thread.settledOverride !== "settled" &&
        !isSnoozed(thread, at, shellSubagentRequests()[thread.id]),
    );
    const latest = getLatestThreadForProject(
      openable.map(toSortableThread),
      shellState().Projects[projectId]!.id,
      "updated_at",
    );
    if (latest) navigation.goToThread(latest.id);
    else dispatch(newThread, environment, projectId);
  };

  const threadItem = (thread: IWireThreadShell): IPaletteItem => {
    const title = projectTitle(thread.projectId);
    const current = thread.id === selected();
    const value = `thread:${thread.id}`;
    run(value, () => navigation.goToThread(thread.id, query().trim() || undefined));
    const activity = activityAt(thread);
    return {
      Value: value,
      Title: thread.title,
      SearchTerms: [thread.title],
      Thread: threadSubject(thread, environmentState().EnvironmentId, title),
      ThreadId: thread.id,
      Icon: "thread",
      ...(activity === null ? {} : { Timestamp: relativeTimeAgo(activity, now) }),
      ...(current ? { Secondary: true } : {}),
    };
  };
  const threadItems = createMemo(() => threads().map(threadItem));

  const projectItems = createMemo(() =>
    projects().map((project): IPaletteItem => {
      const value = `project:${project.id}`;
      run(value, () => openProject(project.id));
      return {
        Value: value,
        Title: project.title,
        Description: project.workspaceRoot,
        SearchTerms: [project.title, project.workspaceRoot],
        Icon: "project",
      };
    }),
  );
  const newThreadInItems = createMemo(() =>
    projects().map((project): IPaletteItem => {
      const value = `new-thread-in:${project.id}`;
      run(value, () => dispatch(newThread, environment, project.id));
      return {
        Value: value,
        Title: project.title,
        Description: project.workspaceRoot,
        SearchTerms: [project.title, project.workspaceRoot],
        Icon: "project",
        ...(project.id === environmentCurrentProjectId() ? { Shortcut: "chat.newLocal" } : {}),
      };
    }),
  );
  const newThreadInGroups = (): IPaletteGroup[] => [
    { Value: "new-thread-in", Label: "Projects", Items: newThreadInItems() },
  ];

  const themeItems = useThemePaletteItems(run);
  /** The nested lists a shortcut can open straight into. */
  const listed: Record<string, () => IPaletteGroup[]> = {
    [NEW_THREAD_IN]: newThreadInGroups,
    [CHANGE_THEME]: themeItems.themeGroups,
  };

  const actionItems = createMemo((): IPaletteItem[] => {
    const items: IPaletteItem[] = [];
    const target = environmentCurrentProjectId();
    const targetTitle = target === null ? null : projectTitle(target);
    if (target !== null && targetTitle !== null) {
      run("action:new-thread", () => dispatch(newThread, environment, target));
      items.push({
        Value: "action:new-thread",
        Title: `New thread in ${targetTitle}`,
        Emphasis: targetTitle,
        SearchTerms: ["new thread", "chat", "create", "draft"],
        Icon: "new-thread",
        Shortcut: "chat.newLocal",
      });
    }
    if (projects().length > 0) {
      items.push({
        Value: NEW_THREAD_IN,
        Title: "New thread in...",
        SearchTerms: ["new thread", "project", "pick", "choose", "select"],
        Icon: "new-thread",
        Submenu: newThreadInGroups(),
      });
    }
    run("action:open-file-picker", () => navigation.setPalette("files"), true);
    items.push({
      Value: "action:open-file-picker",
      Title: "Go to file",
      SearchTerms: ["go to file", "open file", "file picker", "find file", "quick open"],
      Icon: "files",
      Shortcut: "filePicker.toggle",
    });
    run("action:search-project-contents", () => navigation.setPalette("contents"), true);
    items.push({
      Value: "action:search-project-contents",
      Title: "Search project contents",
      SearchTerms: ["search project", "find in files", "grep", "content search", "text search"],
      Icon: "contents",
      Shortcut: "projectSearch.toggle",
    });
    run("action:add-project", () => navigation.setPalette("add-project"), true);
    items.push({
      Value: "action:add-project",
      Title: "Add project",
      SearchTerms: [
        "add project",
        "folder",
        "directory",
        "browse",
        "clone",
        "remote",
        "repository",
        "repo",
        "git",
        "url",
      ],
      Icon: "add-project",
    });
    items.push(...themeItems.actions());
    if (shellState().Threads[selected() ?? ""] !== undefined) {
      run("action:rename-thread", () => navigation.renameThread());
      items.push({
        Value: "action:rename-thread",
        Title: "Rename thread",
        SearchTerms: ["rename", "title", "thread"],
        Icon: "rename",
        Shortcut: "thread.rename",
      });
    }
    const thread = shellState().Threads[selected() ?? ""];
    const session = environmentState().Local.ThreadSessions[selected() ?? ""];
    if (
      thread !== undefined &&
      session !== undefined &&
      environmentState().Replica.Config !== null
    ) {
      run("action:link-pull-request", openLinkDialog);
      items.push({
        Value: "action:link-pull-request",
        Title: "Link pull request to thread",
        SearchTerms: ["link", "pull request", "pr", "attach", "stack"],
        Icon: "link",
      });
      if (
        visibleThreadPullRequests(thread.pullRequests ?? []).length > 0 ||
        (thread.issues?.length ?? 0) > 0
      ) {
        run("action:open-thread-pull-requests", () => dispatch(openPullRequests, session.$Id));
        items.push({
          Value: "action:open-thread-pull-requests",
          Title: "Show linked items",
          SearchTerms: ["pull requests", "issues", "linked", "stack", "prs"],
          Icon: "link",
        });
      }
    }
    if (
      visibleThread() !== null &&
      thread !== undefined &&
      environmentState().Replica.Config?.threadFind === true
    ) {
      run("action:find-in-thread", () =>
        // The palette gives the focus back as it closes, and the find bar's field takes it after.
        requestAnimationFrame(() => runConversationCommand("chat.find")),
      );
      items.push({
        Value: "action:find-in-thread",
        Title: "Find in current thread",
        SearchTerms: ["find", "search", "messages", "plans"],
        Icon: "contents",
        Shortcut: "chat.find",
      });
    }
    if (thread !== undefined && offersGuestLink(environmentState())) {
      run("action:share-thread-with-guest", () => openGuestShare(thread.id));
      items.push({
        Value: "action:share-thread-with-guest",
        Title: "Share with guest",
        SearchTerms: ["share", "guest", "invite", "link", "teammate"],
        Icon: "guest",
      });
    }
    const host = environmentSubagentsHost();
    if (host !== null) {
      run("action:open-thread-subagents", () => void dispatch(openSubagents, host));
      items.push({
        Value: "action:open-thread-subagents",
        Title: "Show subagents",
        SearchTerms: ["subagents", "agents", "lineage", "delegated", "children", "panel"],
        Icon: "subagents",
      });
    }
    if (environmentWorkflowsOn() === true) {
      run("action:workflows", () => dispatch(openView, environment, workflowsView()));
      items.push({
        Value: "action:workflows",
        Title: "Open workflows",
        SearchTerms: ["workflows", "workflow", "runs", "automation", "definitions", "schedule"],
        Icon: "workflows",
      });
    }
    if (environmentIssuesOn() === true) {
      run("action:issues", () =>
        dispatch(openView, environment, { Kind: "issues", Selected: null }),
      );
      items.push({
        Value: "action:issues",
        Title: "Open issues",
        SearchTerms: ["issues", "issue", "bugs", "tracker", "github", "triage"],
        Icon: "issues",
      });
    }
    run("action:pull-requests", () =>
      dispatch(openView, environment, { Kind: "pulls", Selected: null }),
    );
    items.push({
      Value: "action:pull-requests",
      Title: "Open pull requests",
      SearchTerms: PULL_REQUEST_TERMS,
      Icon: "pull-requests",
    });
    run("action:search-threads", () => navigation.focusSearch());
    items.push({
      Value: "action:search-threads",
      Title: "Search threads",
      SearchTerms: ["search", "find", "filter", "threads", "sidebar"],
      Icon: "focus",
    });
    run("action:settings", () =>
      dispatch(openView, environment, { Kind: "settings", Page: "general" }),
    );
    items.push({
      Value: "action:settings",
      Title: "Open settings",
      SearchTerms: ["settings", "preferences", "configuration", "keybindings"],
      Icon: "settings",
    });
    if (targetTitle !== null) {
      run("action:project-settings", () =>
        dispatch(openView, environment, { Kind: "settings", Page: "projects" }),
      );
      items.push({
        Value: "action:project-settings",
        Title: "Project settings",
        Aside: targetTitle,
        SearchTerms: PROJECT_SETTINGS_TERMS,
        Icon: "folder",
      });
    }
    const boring = environmentState().Local.ClientSettings?.boringSidebarEnabled === true;
    run("action:toggle-boring-sidebar", () =>
      dispatch(writeSetting, environment, {
        Store: "client",
        Patch: { boringSidebarEnabled: !boring },
      }),
    );
    items.push({
      Value: "action:toggle-boring-sidebar",
      Title: boring ? "Turn off boring sidebar" : "Turn on boring sidebar",
      SearchTerms: [
        "toggle boring sidebar",
        "group by project",
        "project folders",
        "Boring sidebar (group by project)",
      ],
      Icon: "folder",
    });
    return items;
  });

  const [stack, setStack] = createSignal<Array<{ Item: IPaletteItem; ParentQuery: string }>>(
    OPENED_LISTS.flatMap(({ View, Item }) =>
      View === props.view ? [{ Item, ParentQuery: "" }] : [],
    ),
  );
  const submenu = () => stack().at(-1) ?? null;
  const [query, setQuery] = createSignal("");
  const [highlight, setHighlight] = createSignal(0);
  const [list, setList] = createSignal<HTMLElement>();

  const searchesThreadsFor = (inSubmenu: boolean, text: string) =>
    !inSubmenu && !text.startsWith(">");
  const searchesThreads = () => searchesThreadsFor(submenu() !== null, query());
  const messageSearch = useMessageSearch(() => (searchesThreads() ? query() : ""));
  const changeQuery = (next: string, inSubmenu = submenu() !== null) => {
    setQuery(next);
    if (searchesThreadsFor(inSubmenu, next)) messageSearch.search(next);
  };
  let shown: ReturnType<typeof rankMessages> | null = null;
  const messageItems = createMemo(() => {
    const matches = messageSearch.matches();
    if (matches.length === 0) return [];
    shown = rankMessages({
      threads: threads(),
      environmentId: environmentState().EnvironmentId,
      query: messageSearch.query(),
      matches,
      shown,
      now,
      projectTitleOf: projectTitle,
      canLead: (match) => match.threadId !== selected() && isMessageWordMatch(match.quality),
    });
    const byId = new Map<string, IPaletteItem>(threadItems().map((item) => [item.Value, item]));
    const matchById = new Map<string, (typeof matches)[number]>(
      matches.map((match) => [match.threadId, match]),
    );
    return shown.keys.flatMap((threadId): IPaletteItem[] => {
      const item = byId.get(`thread:${threadId}`);
      const match = matchById.get(threadId);
      if (item === undefined || match === undefined) return [];
      const { Description: _description, ...rest } = item;
      return [
        {
          ...rest,
          Snippet: match.snippet,
          MessageMatch: { Query: messageSearch.query(), Quality: match.quality },
          Find: findForMatch(match, messageSearch.query()),
          ...(match.messageCreatedAt
            ? { Timestamp: relativeTimeAgo(match.messageCreatedAt, now) }
            : {}),
        },
      ];
    });
  });

  const messageLead = () => {
    if (messageItems().length === 0 || shown === null) return null;
    const lead = leadFor(shown, query());
    return lead === null ? null : `thread:${lead}`;
  };
  const groups = createMemo(() => {
    const held = submenu();
    const current = held === null ? null : (listed[held.Item.Value]?.() ?? held.Item.Submenu ?? []);
    return filterPalette({
      groups: current ?? rootGroups(actionItems(), threadItems(), `thread:${selected() ?? ""}`),
      query: query(),
      inSubmenu: current !== null,
      actions: actionItems(),
      projects: projectItems(),
      threads: threadItems(),
      messages: messageItems(),
      leadingMessageValue: messageLead(),
      now,
    });
  });
  const rows = createMemo(() => paletteRows(groups()));
  createEffect(
    query,
    () => {
      setHighlight(0);
    },
    { defer: true },
  );
  createEffect(highlight, (held) => {
    untrack(list)?.querySelector(`[data-row="${held}"]`)?.scrollIntoView({ block: "nearest" });
  });

  const enter = (item: IPaletteItem) => {
    setStack([...stack(), { Item: item, ParentQuery: query() }]);
    setQuery("");
    setHighlight(0);
  };
  const back = () => {
    const held = submenu();
    if (held === null) return;
    const parents = stack().slice(0, -1);
    setStack(parents);
    changeQuery(held.ParentQuery, parents.length > 0);
    setHighlight(0);
  };
  const choose = (item: IPaletteItem | undefined) => {
    if (item === undefined) return;
    if (item.Submenu !== undefined || item.Value === NEW_THREAD_IN) return enter(item);
    if (!keepsOpen.has(item.Value)) close();
    if (item.Find !== undefined && item.ThreadId !== undefined)
      navigation.goToThread(item.ThreadId, query().trim() || undefined, item.Find);
    else runs.get(item.Value)?.();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    const action = paletteKey(event, { InSubmenu: submenu() !== null, Query: query() });
    if (action !== null) {
      // Also keeps the key from the dialog's own Escape and the app's dispatcher.
      event.preventDefault();
      event.stopPropagation();
      if (action === "back") back();
    } else if (arrowStep(event.key) !== null) {
      event.preventDefault();
      const step = arrowStep(event.key)!;
      if (rows().length === 0) return;
      setHighlight((held) => stepHighlight(held, rows().length, step) ?? 0);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(rows()[highlight()]);
    }
  };

  const rowShortcut = (command: KeybindingCommand) => {
    const keybindings = navigation.keybindings();
    const platform = navigator.platform;
    const context = shortcutContextForCommand(keybindings, command, platform);
    return shortcutLabel(keybindings, command, platform, context);
  };
  const rowIndex = (item: IPaletteItem) => rows().indexOf(item);
  const rowId = (index: number) => `${listId}-${index}`;
  const emptyMessage = () => {
    if (messageSearch.pending()) return "Searching thread messages…";
    if (messageSearch.failed()) return "Couldn't search thread messages.";
    return "No matching commands, projects, or threads.";
  };

  // The palette plays its exit in the view it closed from.
  const view = createMemo<IPaletteView>((held = props.view) => navigation.palette() ?? held);
  const popupLabel = () => {
    if (view() === "files") return "File picker";
    return view() === "contents" ? "Search project contents" : "Command palette";
  };
  const fileSession = () => {
    const threadId = visibleThread();
    return threadId === null ? null : (environmentState().Local.ThreadSessions[threadId] ?? null);
  };

  return (
    <CommandDialog onClose={close}>
      <CommandDialogPopup
        aria-label={popupLabel()}
        class={view() === "contents" ? "h-105 overflow-hidden" : "overflow-hidden"}
      >
        <Switch>
          <Match when={view() === "files"}>
            <FilePicker
              session={fileSession()}
              onBack={() => navigation.setPalette("root")}
              onClose={close}
            />
          </Match>
          <Match when={view() === "contents"}>
            <ProjectSearch
              session={fileSession()}
              onBack={() => navigation.setPalette("root")}
              onClose={close}
            />
          </Match>
          <Match when={true}>
            <CommandPaletteContent
              inputProps={{
                "aria-label": "Search commands, projects, and threads",
                placeholder:
                  submenu() === null ? "Search commands, projects, and threads..." : "Search...",
                "aria-controls": rows().length > 0 ? listId : undefined,
                "aria-activedescendant": rows().length > 0 ? rowId(highlight()) : undefined,
                value: query(),
                onInput: (event) => changeQuery(event.currentTarget.value),
                onKeyDown,
              }}
              startAddon={
                <Show when={submenu() !== null}>
                  <PaletteBackButton onClick={back} />
                </Show>
              }
              footerActionLabel="Select"
              footerTrailing={
                <Show when={messageSearch.pending()}>
                  <span class="text-muted-foreground text-xs">Searching messages…</span>
                </Show>
              }
              showBackHint={submenu() !== null}
              escapeLabel={submenu() === null ? "Close" : "Back"}
            >
              <Show
                when={rows().length > 0}
                fallback={<PaletteEmptyState message={emptyMessage()} />}
              >
                <CommandList id={listId} ref={setList} nativeScrollbars>
                  <For each={groups()}>
                    {(group) => (
                      <CommandGroup label={group.Label}>
                        <For each={group.Items}>
                          {(item) => (
                            <PaletteRow
                              item={item}
                              id={rowId(rowIndex(item))}
                              index={rowIndex(item)}
                              highlighted={highlight() === rowIndex(item)}
                              query={messageSearch.query()}
                              shortcut={item.Shortcut ? rowShortcut(item.Shortcut) : null}
                              submenu={item.Submenu !== undefined || item.Value === NEW_THREAD_IN}
                              onHover={() => setHighlight(rowIndex(item))}
                              onChoose={() => choose(item)}
                            />
                          )}
                        </For>
                      </CommandGroup>
                    )}
                  </For>
                </CommandList>
              </Show>
            </CommandPaletteContent>
          </Match>
        </Switch>
      </CommandDialogPopup>
    </CommandDialog>
  );
};
export const CommandPalette = (props: { view: IPaletteView } & { state: IShell }) => {
  return (
    <Shell value={props.state}>
      <CommandPaletteBody {...props} />
    </Shell>
  );
};

function ThreadStatusLabel(props: { threadId: string }) {
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const shellBackgroundRows = useSelect(backgroundRows, shell);
  const shown = () => {
    const thread = shellState().Threads[props.threadId];
    if (thread === undefined) return null;
    const status = shownStatus(
      sidebarStatus(
        thread,
        shellSubagentRequests()[props.threadId],
        undefined,
        shellBackgroundRows()[props.threadId],
      ),
    );
    return status === null
      ? null
      : { Tone: STATUS_TONE[status], Label: statusLabel(status, thread) };
  };
  return (
    <Show when={shown()}>
      {(held) => (
        <span
          class={`inline-flex flex-none items-center gap-1 text-[0.625rem] leading-4 font-medium ${held().Tone}`}
        >
          <span class="size-1.5 rounded-full bg-current" />
          {held().Label}
        </span>
      )}
    </Show>
  );
}

const MetaDot = () => <span class="flex-none opacity-50">·</span>;

function ThreadMeta(props: { threadId: string }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const thread = () => shellState().Threads[props.threadId];
  return (
    <Show when={thread()}>
      {(held) => {
        const project = () => shellState().Projects[held().projectId];
        const branch = () => held().branch?.trim() || null;
        return (
          <span class="flex min-w-0 items-center gap-1 [&_img]:size-3 [&_img]:flex-none [&_svg]:size-3 [&_svg]:flex-none">
            <Show when={project()}>
              {(shown) => (
                <>
                  <ProjectBadge project={shown()} size={12} />
                  <span class={META_TEXT}>{shown().title}</span>
                  <MetaDot />
                  <span>Local</span>
                </>
              )}
            </Show>
            <Show when={branch()}>
              {(shown) => (
                <>
                  <MetaDot />
                  <Show when={held().worktreePath} fallback={<Folder />}>
                    <FolderGit2 />
                  </Show>
                  <span class="flex max-w-max min-w-0 flex-1">
                    <MiddleTruncate value={shown()} />
                  </span>
                </>
              )}
            </Show>
            <MetaDot />
            <ProviderIcon
              driver={
                modelDisplay(environmentState().Replica.Providers, held().modelSelection).Driver
              }
              size={12}
            />
          </span>
        );
      }}
    </Show>
  );
}

function PaletteRow(props: {
  item: IPaletteItem;
  id: string;
  index: number;
  highlighted: boolean;
  query: string;
  shortcut: string | null;
  submenu: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const marked = (text: string, ranges: ReadonlyArray<SearchRange> | undefined) =>
    ranges === undefined ? undefined : (
      <Highlighted text={text} ranges={ranges} markClass={MATCH_MARK} />
    );
  const title = () => {
    const item = props.item;
    const prefix = item.TitlePrefix;
    if (prefix !== undefined && item.Title.startsWith(prefix)) {
      const name = item.Title.slice(prefix.length);
      return (
        <PrefixedTitle
          prefix={prefix}
          name={name}
          prefixContent={marked(prefix, item.Ranges && rangesWithin(item.Ranges, 0, prefix.length))}
          nameContent={marked(
            name,
            item.Ranges && rangesWithin(item.Ranges, prefix.length, item.Title.length),
          )}
        />
      );
    }
    if (item.Ranges !== undefined)
      return <PaletteTitle text={item.Title}>{marked(item.Title, item.Ranges)}</PaletteTitle>;
    if (item.Emphasis !== undefined && item.Title.endsWith(item.Emphasis)) {
      return (
        <PaletteTitle text={item.Title}>
          {item.Title.slice(0, -item.Emphasis.length)}
          <strong>{item.Emphasis}</strong>
        </PaletteTitle>
      );
    }
    return <PaletteTitle text={item.Title} />;
  };
  const detail = () => {
    const item = props.item;
    if (item.Snippet !== undefined)
      return (
        <span class={MATCH_LINE}>
          <bdi class={MATCH_TEXT} dir={markdownProseDirection(item.Snippet)}>
            {marked(item.Snippet, findSearchTokenRanges(item.Snippet, props.query))}
          </bdi>
        </span>
      );
    if (item.Hint !== undefined)
      return (
        <span class={MATCH_LINE}>
          <span class="shrink-0 text-muted-foreground/70">{item.Hint.label}:</span>
          <bdi class={MATCH_TEXT} dir={textDirection(item.Hint.text)}>
            {marked(item.Hint.text, item.Hint.ranges)}
          </bdi>
        </span>
      );
    if (item.ThreadId !== undefined)
      return (
        <span class={DESCRIPTION}>
          <ThreadMeta threadId={item.ThreadId} />
        </span>
      );
    if (item.Description === undefined || item.Description === "") return undefined;
    return <span class={DESCRIPTION}>{item.Description}</span>;
  };
  return (
    <PaletteResultRow
      id={props.id}
      index={props.index}
      active={props.highlighted}
      icon={ICONS[props.item.Icon]()}
      title={
        <>
          {title()}
          <Show when={props.item.Hint === undefined ? props.item.Aside : undefined}>
            {(aside) => (
              <span
                class="max-w-[45%] min-w-0 shrink-0 truncate text-xs text-muted-foreground/70"
                dir={textDirection(aside())}
              >
                {aside()}
              </span>
            )}
          </Show>
        </>
      }
      trailing={
        <Show when={props.item.Current === true || props.item.Swatches}>
          <span class="flex shrink-0 items-center gap-2">
            <Show when={props.item.Current === true}>
              <span class="text-xs text-muted-foreground/70">Current</span>
            </Show>
            <Show when={props.item.Swatches}>
              {(swatches) => (
                <span class="flex items-center gap-1" aria-hidden="true">
                  <For each={swatches()}>{(preview) => <ThemeCircle preview={preview} dot />}</For>
                </span>
              )}
            </Show>
          </span>
        </Show>
      }
      titleLeading={
        <Show when={props.item.ThreadId}>
          {(threadId) => <ThreadStatusLabel threadId={threadId()} />}
        </Show>
      }
      detail={detail()}
      timestamp={props.item.Timestamp}
      shortcut={props.shortcut}
      submenu={props.submenu}
      onHover={props.onHover}
      onChoose={props.onChoose}
    />
  );
}
