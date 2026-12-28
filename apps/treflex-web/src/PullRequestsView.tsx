// Follows PullRequestsPage.tsx and PullRequestsColumn.tsx in apps/web/src/components/pullRequest,
// for one environment.
import { parsePullRequestReference } from "@t3tools/client-runtime/pull-request-link-input";
import { AuthSourceControlWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { activeProjects } from "./Environment";
import { ArrowDownUp, PanelRight, Plug2, Search } from "./icons";
import { withShortcut } from "./keybindings";
import { previewReference } from "./LinkedPullRequests";
import { OptionMenu } from "./ListFilters";
import { ListSearchField } from "./ListSearchField";
import { ListGhost, ListUnavailable } from "./ListStates";
import { useNavigation } from "./navigation";
import { projectSort } from "./Preferences";
import { orderProjects } from "./projectOrder";
import { pullRequestKey } from "./PullRequest";
import { hostOptions, INVOLVEMENTS, listedHosts, SORTS, STATES } from "./pullRequestFilterOptions";
import { PullRequestFiltersMenu } from "./PullRequestFilters";
import { PullRequestListEmpty } from "./PullRequestListStates";
import { PullRequestGlyph } from "./pullRequestLook";
import { PullRequestPanel } from "./PullRequestPanel";
import { PullRequestOpener, Threadless } from "./PullRequestParts";
import { getDefaultPullRequestPeeks, PullRequestPeeks } from "./pullRequestPeeks";
import { PullRequestRows } from "./PullRequestRows";
import { PullRequestViewsMenu } from "./PullRequestSavedViews";
import { actOnPull, closeListed } from "./PullRequestsActions";
import PullRequestsPage, {
  closePulls,
  type IPullsPage,
  type IPullsPatch,
  loadMorePulls,
  maximizePulls,
  movePulls,
  openPull,
  pullOf,
  pullsShown,
  refreshPulls,
  resizePulls,
  retryPulls,
  scopeOf,
  setPullsPreferences,
  showPull,
  submitPullsSearch,
  togglePulls,
} from "./PullRequestsPage";
import { RIGHT_PANEL_COLUMN, RIGHT_PANEL_MAXIMIZED, RIGHT_PANEL_SHEET } from "./RightPanelFrame";
import { RightPanelRail } from "./RightPanelRail";
import { PanelTabs, PULL_REQUEST_TABS } from "./RightPanelTabs";
import { panelBasis } from "./rightPanelWidth";
import { createRowSweep } from "./rowSweep";
import { openView } from "./Settings";
import Shell, { sidebarThreads } from "./Shell";
import { createShiftHeld } from "./shiftHeld";
import { SidebarToggle } from "./Sidebar";
import { isPullRequestSearchShortcut } from "./stockPullRequests";
import { Button } from "./ui/Button";
import { BREADCRUMB, CRUMB_SEPARATOR, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { RefreshIcon } from "./ui/RefreshIcon";
import { SheetBackdrop } from "./ui/Sheet";
import { Spinner } from "./ui/Spinner";
import { Toggle } from "./ui/Toggle";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";

const FIND_BLOCKERS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open], [data-keybinding-capture]';

const RefreshButton = (props: {
  compact?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}) => (
  <Button
    size={props.compact ? "icon-sm" : "icon"}
    variant={props.compact ? "ghost" : "outline"}
    aria-label="Refresh pull requests"
    disabled={props.refreshing}
    onClick={() => props.onRefresh()}
  >
    <RefreshIcon size="md" refreshing={props.refreshing} />
  </Button>
);

/** The page's list with its filters, whose header takes them over once they scroll away. */
function ListColumn() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const projects = useSelect(activeProjects, environment);
  const sort = useSelect(projectSort, environment);
  const shell = useProvider(Shell);
  const threads = useSelect(sidebarThreads, shell);
  const shellState = useEntity(shell);
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const shown = useSelect(pullsShown, page);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const shiftHeld = createShiftHeld();
  const preferences = () => pageState().Preferences;
  const typed = () => (preferences().q ?? "").trim();
  const change = (patch: IPullsPatch) => void dispatch(setPullsPreferences, page, patch);
  const refresh = () => void dispatch(refreshPulls, page);
  const refreshing = () => pageState().Refreshing || shown().Reading;
  const away = () => pageState().Panel.Open && pageState().Panel.Maximized;

  const ordered = createMemo(() =>
    orderProjects(projects(), sort(), environmentState().Local.Preferences.ProjectOrder, threads()),
  );
  const hosts = createMemo(() => {
    const { projectId, host } = preferences();
    const scoped = projectId ? projects().filter(({ id }) => id === projectId) : projects();
    const answered = !host && !shown().Reading && !shown().Carried;
    return listedHosts(scoped, shown().Providers, answered);
  });
  const hostChoices = createMemo(() => hostOptions(hosts()));

  const openReference = (text: string): boolean => {
    const url = parsePullRequestReference(text);
    if (url === null) return false;
    const reference = previewReference(
      environmentState().EnvironmentId,
      shellState().Projects,
      preferences().projectId ?? null,
      url,
    );
    if (reference === null) return false;
    void dispatch(openPull, page, reference, url);
    change({ q: null });
    return true;
  };
  const search = () => (
    <ListSearchField
      label="Search pull requests"
      placeholder="Search pull requests, or label:bug"
      value={preferences().q ?? ""}
      busy={shown().Searching}
      onChange={(q) => change({ q: q || null })}
      onSubmit={(text) => {
        if (openReference(text)) return true;
        void dispatch(submitPullsSearch, page);
        return false;
      }}
    />
  );

  let scroller!: HTMLDivElement;
  let marker!: HTMLDivElement;
  let topSearch: HTMLDivElement | undefined;
  let flowSearch!: HTMLDivElement;
  const [condensed, setCondensed] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const searchExpanded = () => searchOpen() || (preferences().q ?? "") !== "";
  // A search in the header can shorten the list until the page no longer scrolls, which takes the
  // field away from under the typing.
  let typingAbove = false;
  onSettled(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        const next = entry?.isIntersecting === false;
        typingAbove = !next && topSearch?.contains(document.activeElement) === true;
        if (!next) setSearchOpen(false);
        setCondensed(next);
      },
      { root: scroller },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  });
  createEffect(condensed, (on) => {
    if (on || !typingAbove) return;
    typingAbove = false;
    const input = flowSearch.querySelector("input");
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  });
  createEffect(searchOpen, (open) => {
    if (open) topSearch?.querySelector("input")?.focus();
  });
  const onFind = (event: KeyboardEvent) => {
    if (event.defaultPrevented || away() || !isPullRequestSearchShortcut(event)) return;
    if (event.target instanceof Element && event.target.closest(FIND_BLOCKERS)) return;
    event.preventDefault();
    if (condensed()) setSearchOpen(true);
    const input = (condensed() ? topSearch : flowSearch)?.querySelector("input");
    input?.focus();
    input?.select();
  };
  onSettled(() => {
    window.addEventListener("keydown", onFind);
    return () => window.removeEventListener("keydown", onFind);
  });

  let list: HTMLElement | undefined;
  const isActing = (key: string) => pageState().Acting[key] !== undefined;
  const sweep = createRowSweep<"close">({
    list: () => list,
    attribute: "data-pull-request-key",
    canApply: (key, origin) => {
      const row = shown().Rows.get(key);
      return (
        row !== undefined &&
        row.Group === shown().Rows.get(origin)?.Group &&
        row.Entry.state === "open" &&
        row.Actions.has("close") &&
        !isActing(key)
      );
    },
    onApply: (_action, keys) => void dispatch(closeListed, page, keys),
  });
  createEffect(
    () => JSON.stringify([scopeOf(preferences()), preferences().q, preferences().sort]),
    () => sweep.cancel(),
    { defer: true },
  );

  const selected = () => {
    const front = pageState().Panel.Open ? pullOf(pageState()) : null;
    return front === null ? null : pullRequestKey(front.Reference);
  };
  const settings = () =>
    pageState().Error?.Settings === true
      ? () => void dispatch(openView, environment, { Kind: "settings", Page: "source-control" })
      : null;
  const retry = () => void dispatch(retryPulls, page);
  const [paging, setPaging] = createSignal(false);
  createEffect(
    () => shown().Reading,
    (reading) => {
      if (!reading) setPaging(false);
    },
  );
  const loadMore = () => {
    setPaging(Object.keys(pageState().List?.nextCursors ?? {}).length > 0);
    void dispatch(loadMorePulls, page);
  };

  return (
    <div
      inert={away()}
      class={`@container/pr-list flex min-h-0 min-w-0 flex-col overflow-x-hidden bg-background ${away() ? "w-0 flex-none" : "flex-1"}`}
    >
      <PageHeader variant="page">
        <SidebarToggle />
        <Show
          when={condensed()}
          fallback={
            <div class={BREADCRUMB}>
              <h1 class={CRUMB_TITLE}>Pull requests</h1>
            </div>
          }
        >
          <div class={`${BREADCRUMB} overflow-hidden`}>
            <h1 class={searchExpanded() ? "sr-only" : CRUMB_TITLE}>Pull requests</h1>
            <Show when={!searchExpanded()}>
              <span aria-hidden="true" class={CRUMB_SEPARATOR}>
                /
              </span>
            </Show>
            <OptionMenu
              label="Filter by state"
              value={preferences().state}
              options={STATES}
              onChange={(state) => change({ state })}
              class="shrink-0"
            />
            <OptionMenu
              label="Filter by involvement"
              value={preferences().involvement}
              options={INVOLVEMENTS}
              onChange={(involvement) => change({ involvement })}
            />
            <Show when={hostChoices().length > 2}>
              <OptionMenu
                label="Filter by host"
                value={preferences().host ?? ""}
                options={hostChoices()}
                onChange={(host) => change({ host: host || null })}
              />
            </Show>
          </div>
          <div ref={(element) => (topSearch = element)} class="flex shrink items-center gap-1.5">
            <Show
              when={searchExpanded()}
              fallback={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Search pull requests"
                  onClick={() => setSearchOpen(true)}
                >
                  <Search class="size-4" />
                </Button>
              }
            >
              <div
                class="w-56 min-w-24 shrink"
                // Open while it has focus, so that Escape clearing the text leaves the field.
                onFocusIn={() => setSearchOpen(true)}
                onFocusOut={() => setSearchOpen(false)}
              >
                {search()}
              </div>
            </Show>
            <RefreshButton compact refreshing={refreshing()} onRefresh={refresh} />
          </div>
        </Show>
        <Show when={!pageState().Panel.Open}>
          <span
            class="inline-flex shrink-0"
            data-tip={
              pageState().Panel.FrontId === null
                ? "Select a pull request first"
                : withShortcut("Toggle right panel", navigation.shortcut("rightPanel.toggle"))
            }
            data-tip-side="bottom"
          >
            <Toggle
              variant="ghost"
              size="sm"
              pressed={false}
              aria-label="Toggle right panel"
              disabled={pageState().Panel.FrontId === null}
              onClick={() => void dispatch(togglePulls, page)}
            >
              <PanelRight class="size-4" />
            </Toggle>
          </span>
        </Show>
      </PageHeader>
      <div
        ref={scroller}
        data-sweep-viewport=""
        class="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]"
      >
        <div class="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-4 px-5 pt-6 pb-12 sm:px-6">
          <div class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <div
                ref={flowSearch}
                class="min-w-0 basis-full @lg/pr-list:flex-1 @lg/pr-list:basis-0"
              >
                {search()}
              </div>
              <OptionMenu
                label="Sort pull requests"
                outlined={{ Icon: ArrowDownUp, Text: "Sort" }}
                value={preferences().sort ?? "ready"}
                options={SORTS}
                onChange={(next) => change({ sort: next })}
              />
              <PullRequestFiltersMenu
                projects={ordered()}
                hosts={hostChoices()}
                errors={shown().Errors}
              />
              <PullRequestViewsMenu />
              <OptionMenu
                label="Filter by provider"
                outlined={{ Icon: Plug2, Text: "All" }}
                iconOnly={preferences().host !== undefined}
                value={preferences().host ?? ""}
                options={hostChoices()}
                onChange={(host) => change({ host: host || null })}
              />
              <Show when={!condensed()}>
                <RefreshButton refreshing={refreshing()} onRefresh={refresh} />
              </Show>
            </div>
            <div ref={marker} aria-hidden="true" class="-mt-3 h-px w-full" />
          </div>
          <Switch>
            <Match when={shown().State === "loading"}>
              <ListGhost label="Loading pull requests" caption="Loading pull requests…" />
            </Match>
            <Match when={shown().State === "waiting"}>
              <ListGhost label="Loading pull requests" />
            </Match>
            <Match when={shown().State === "failed"}>
              <ListUnavailable
                icon={<PullRequestGlyph look="open" />}
                title="Could not load pull requests"
                error={pageState().Error?.Text ?? ""}
                refreshing={shown().Reading}
                onRetry={retry}
                onSettings={settings()}
              />
            </Match>
            <Match when={shown().State === "rows"}>
              <PullRequestRows
                ref={(element) => (list = element)}
                shown={shown()}
                selected={selected()}
                showProvider={hosts().length > 1}
                shiftHeld={shiftHeld()}
                allowed={sessionGrantsScope(
                  environmentState().Session,
                  AuthSourceControlWriteScope,
                )}
                isBusy={(key) => isActing(key) || sweep.sweep()?.Ids.has(key) === true}
                sweeping={sweep.sweep() !== null}
                actions={{
                  onSelect: ({ projectId, host, repository, number }) =>
                    void dispatch(
                      openPull,
                      page,
                      { ProjectId: projectId, Host: host, Repository: repository, Number: number },
                      null,
                    ),
                  onAct: (key, acting) =>
                    void dispatch(
                      actOnPull,
                      page,
                      key,
                      acting,
                      environmentState().Local.Preferences.MergeMethod,
                    ),
                  onSweep: (press, key) => {
                    if (!isActing(key)) sweep.begin(press, key, "close");
                  },
                }}
              />
            </Match>
            <Match when={true}>
              <PullRequestListEmpty
                query={typed()}
                filtered={shown().Filtered}
                searching={shown().Searching}
                hasProjects={projects().length > 0}
                canLoadMore={shown().Truncated && shown().More}
                loadingMore={shown().Reading}
                refreshing={refreshing()}
                onClearQuery={() => change({ q: null })}
                onLoadMore={loadMore}
                onRefresh={refresh}
              />
            </Match>
          </Switch>
          <Show when={shown().State === "rows" && pageState().Error}>
            {(error) => (
              <div class="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
                <span>{error().Text} Showing the last pull requests loaded.</span>
                <div class="flex shrink-0 items-center gap-2">
                  <Show when={settings()}>
                    <Button size="xs" variant="outline" onClick={() => settings()?.()}>
                      Open settings
                    </Button>
                  </Show>
                  <Button size="xs" variant="outline" onClick={retry}>
                    Retry
                  </Button>
                </div>
              </div>
            )}
          </Show>
          <Show when={shown().Truncated && (pageState().List?.Entries.length ?? 0) > 0}>
            <div class="flex justify-center py-3 text-xs text-muted-foreground">
              <Switch fallback={<span>Narrow your search to find more pull requests.</span>}>
                <Match when={shown().Reading}>
                  <span class="flex items-center gap-2">
                    <Spinner aria-hidden="true" size="sm" />
                    {paging() ? "Loading more" : "Updating pull requests"}
                  </span>
                </Match>
                <Match when={shown().More || shown().Carried}>
                  <Button size="sm" variant="outline" disabled={shown().Carried} onClick={loadMore}>
                    Load more pull requests
                  </Button>
                </Match>
              </Switch>
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}

/** The pull requests open beside the list, in tabs. */
function PullsPanel(props: { sheet: boolean }) {
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const panel = () => pageState().Panel;
  const half = Math.floor(window.innerWidth / 2);
  const column = () => !panel().Maximized && !props.sheet;
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    void dispatch(resizePulls, page, next).finally(() => setDragWidth(null));
  };
  return (
    <aside
      ref={enterPanel}
      aria-label="Pull request"
      class={
        panel().Maximized
          ? RIGHT_PANEL_MAXIMIZED
          : props.sheet
            ? RIGHT_PANEL_SHEET
            : RIGHT_PANEL_COLUMN
      }
      style={{
        "flex-basis": column() ? panelBasis(dragWidth() ?? panel().Width ?? half) : undefined,
      }}
    >
      <Show when={column()}>
        <RightPanelRail onResize={setDragWidth} onDone={resized} />
      </Show>
      <PanelTabs
        owner={page.$Id}
        panel={panel()}
        info={PULL_REQUEST_TABS}
        sheet={props.sheet}
        onShow={(id) => void dispatch(showPull, page, id)}
        onClose={(ids) => void dispatch(closePulls, page, ids)}
        onKeep={() => {}}
        onMove={(ids, targetId) => dispatch(movePulls, page, ids, targetId)}
        onMaximize={() => void dispatch(maximizePulls, page)}
        onHide={() => void dispatch(togglePulls, page)}
      />
      <Show when={pullOf(pageState())} keyed>
        {(shown) => <PullRequestPanel panel={shown} />}
      </Show>
    </aside>
  );
}

function PageBody(): JSX.Element {
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const peeks = useProvider(PullRequestPeeks, () =>
    untrack(() => getDefaultPullRequestPeeks(pageState().EnvironmentId)),
  );
  const narrow = createMediaQuery(PANEL_SHEET_QUERY);
  const sheet = () => narrow() && !pageState().Panel.Maximized;
  const [motion, setMotion] = createSignal(false);
  onSettled(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setMotion(true)));
  });
  return (
    <Threadless value={true}>
      <PullRequestOpener
        value={(reference) => void dispatch(openPull, page, { ...reference }, null)}
      >
        <PullRequestPeeks value={peeks}>
          <div class={["relative flex h-full min-h-0", { "panel-motion": motion() }]}>
            <Show when={sheet() && pageState().Panel.Open}>
              <SheetBackdrop
                contained
                ref={enterPanel}
                onClick={() => void dispatch(togglePulls, page)}
              />
            </Show>
            <ListColumn />
            <Show when={pageState().Panel.Open}>
              <PullsPanel sheet={sheet()} />
            </Show>
          </div>
        </PullRequestPeeks>
      </PullRequestOpener>
    </Threadless>
  );
}

export const PullRequestsView = (props: { state: IPullsPage }) => {
  const environment = useEntity(useProvider(Environment));
  return (
    <Shell value={environment().Replica.Shell}>
      <PullRequestsPage value={props.state}>
        <PageBody />
      </PullRequestsPage>
    </Shell>
  );
};
