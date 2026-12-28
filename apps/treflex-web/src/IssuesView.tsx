// Follows apps/web/src/components/issue/IssuesPage.tsx, for one environment.
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import Environment, { activeProjects } from "./Environment";
import { ArrowDownUp, CircleDot, PanelRight, Plug2 } from "./icons";
import { issueKey } from "./Issue";
import {
  ISSUE_SORTS,
  IssueFiltersMenu,
  IssueViewsMenu,
  trackerOptions,
  useFilterProjects,
} from "./IssueFilters";
import { IssueOpener, IssuePanel } from "./IssuePanel";
import { entryReference, IssueRows } from "./IssueRows";
import IssuesPage, {
  closeIssueTabs,
  hiddenProjects,
  type IIssuesPage,
  type IIssuesPatch,
  issueGroups,
  issueListOf,
  loadMoreIssues,
  maximizeIssuesPanel,
  moveIssueTabs,
  openPageIssue,
  openPagePullRequest,
  readIssues,
  refreshIssues,
  resizeIssuesPanel,
  setIssuePreferences,
  shownIssue,
  showIssueTab,
  submitIssueSearch,
  toggleIssuesPanel,
} from "./IssuesPage";
import { OptionMenu } from "./ListFilters";
import { ListSearchField } from "./ListSearchField";
import { ListGhost, ListUnavailable } from "./ListStates";
import { useNavigation } from "./navigation";
import { PullRequestPanel } from "./PullRequestPanel";
import { Threadless } from "./PullRequestParts";
import { shownSurface } from "./RightPanel";
import { RIGHT_PANEL_COLUMN, RIGHT_PANEL_MAXIMIZED, RIGHT_PANEL_SHEET } from "./RightPanelFrame";
import { RightPanelRail } from "./RightPanelRail";
import { PanelTabs, PULL_REQUEST_TABS } from "./RightPanelTabs";
import { panelBasis } from "./rightPanelWidth";
import { issuesOn } from "./Settings";
import { withShortcut } from "./keybindings";
import { SidebarToggle } from "./Sidebar";
import { Button } from "./ui/Button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/Empty";
import { BREADCRUMB, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { RefreshIcon } from "./ui/RefreshIcon";
import { SheetBackdrop } from "./ui/Sheet";
import { Toggle } from "./ui/Toggle";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";

const TABS: typeof PULL_REQUEST_TABS = {
  ...PULL_REQUEST_TABS,
  title: (surface) =>
    surface.Kind === "issue"
      ? (surface.Panel.Detail?.displayKey ?? surface.Panel.DisplayKey)
      : PULL_REQUEST_TABS.title(surface),
};

const Notice = (props: { title: string; detail?: string; children?: JSX.Element }) => (
  <Empty>
    <EmptyMedia variant="icon">
      <CircleDot />
    </EmptyMedia>
    <EmptyHeader>
      <EmptyTitle>{props.title}</EmptyTitle>
      <Show when={props.detail}>
        <EmptyDescription>{props.detail}</EmptyDescription>
      </Show>
    </EmptyHeader>
    <Show when={props.children}>
      <EmptyContent>{props.children}</EmptyContent>
    </Show>
  </Empty>
);

function List() {
  const environment = useProvider(Environment);
  const on = useSelect(issuesOn, environment);
  const projects = useSelect(activeProjects, environment);
  const listed = useFilterProjects();
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const reading = useInFlight(readIssues, page);
  const list = createMemo(() => issueListOf(pageState()));
  const groups = createMemo(() => issueGroups(pageState(), projects()));
  const retry = () => void dispatch(readIssues, page, false);
  const everyHidden = () => {
    const hidden = new Set<string>(hiddenProjects(pageState()));
    return listed().length > 0 && listed().every(({ Id }) => hidden.has(Id));
  };
  const selected = () => {
    const shown = shownIssue(pageState());
    return shown === null ? null : issueKey(shown.Reference);
  };
  return (
    <Switch>
      <Match when={on() === false}>
        <Notice
          title="Issues unavailable"
          detail="Update this environment's T3 Code server to browse issues."
        />
      </Match>
      <Match when={everyHidden()}>
        <Notice title="Every project is hidden">
          <Button
            variant="outline"
            onClick={() => void dispatch(setIssuePreferences, page, { hideProjects: null })}
          >
            Show all projects
          </Button>
        </Notice>
      </Match>
      <Match when={list() === null && pageState().Error !== null}>
        <ListUnavailable
          icon={<CircleDot />}
          title="Could not load issues"
          error={pageState().Error ?? ""}
          refreshing={reading()}
          onRetry={retry}
          onSettings={null}
        />
      </Match>
      <Match when={list() === null}>
        <ListGhost label="Loading issues" />
      </Match>
      <Match when={groups().length === 0}>
        <Notice
          title="No trackers to read"
          detail="Add a project whose remote is on a supported tracker."
        />
      </Match>
      <Match when={list()}>
        {(held) => (
          <div class="flex flex-col gap-6">
            <Show when={pageState().Error}>
              {(error) => (
                <div class="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
                  <span>{error()} Showing the issues that loaded.</span>
                  <Button size="xs" variant="outline" onClick={retry}>
                    Retry
                  </Button>
                </div>
              )}
            </Show>
            <IssueRows
              groups={groups()}
              page={held()}
              searching={pageState().Sent !== ""}
              selected={selected()}
              loadingMore={pageState().LoadingMore}
              onSelect={(entry) =>
                void dispatch(
                  openPageIssue,
                  page,
                  entryReference(entry),
                  entry.url,
                  entry.displayKey,
                )
              }
              onLoadMore={(host) => void dispatch(loadMoreIssues, page, host)}
            />
          </div>
        )}
      </Match>
    </Switch>
  );
}

function Toolbar() {
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const reading = useInFlight(readIssues, page);
  const preferences = () => pageState().Preferences;
  const change = (patch: IIssuesPatch) => void dispatch(setIssuePreferences, page, patch);
  const trackers = createMemo(() =>
    trackerOptions(issueListOf(pageState())?.answer.trackers ?? [], preferences().host),
  );
  return (
    <div class="flex flex-wrap items-center gap-2">
      <div class="min-w-0 basis-full @lg/issue-list:min-w-48 @lg/issue-list:flex-1 @lg/issue-list:basis-0">
        <ListSearchField
          value={preferences().q ?? ""}
          label="Search issues"
          placeholder="Search issues"
          busy={
            (preferences().q ?? "").trim() !== pageState().Sent ||
            (pageState().Sent !== "" && reading())
          }
          onChange={(q) => change({ q: q || null })}
          onSubmit={() => void dispatch(submitIssueSearch, page)}
        />
      </div>
      <OptionMenu
        label="Sort issues"
        outlined={{ Icon: ArrowDownUp, Text: "Sort" }}
        value={preferences().order ?? "updated"}
        options={ISSUE_SORTS}
        onChange={(order) => change({ order: order === "created" ? order : null })}
      />
      <IssueFiltersMenu />
      <IssueViewsMenu />
      <Show when={trackers().length > 1}>
        <OptionMenu
          label="Filter by tracker"
          outlined={{ Icon: Plug2, Text: "All" }}
          iconOnly={preferences().host !== undefined}
          value={preferences().host ?? ""}
          options={trackers()}
          onChange={(host) => change({ host: host || null })}
        />
      </Show>
      <Button
        size="icon"
        variant="outline"
        aria-label="Refresh issues"
        disabled={reading()}
        onClick={() => void dispatch(refreshIssues, page)}
      >
        <RefreshIcon size="md" refreshing={reading()} />
      </Button>
    </div>
  );
}

function ListColumn() {
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const panel = () => pageState().Panel;
  const away = () => panel().Open && panel().Maximized;
  return (
    <div
      inert={away()}
      class={`@container/issue-list flex min-h-0 min-w-0 flex-col overflow-x-hidden bg-background ${away() ? "w-0 flex-none" : "flex-1"}`}
    >
      <PageHeader variant="page">
        <SidebarToggle />
        <div class={BREADCRUMB}>
          <h1 class={CRUMB_TITLE}>Issues</h1>
        </div>
        <Show when={!panel().Open}>
          <span
            class="inline-flex shrink-0"
            data-tip={
              panel().FrontId === null
                ? "Select an issue first"
                : withShortcut("Toggle right panel", navigation.shortcut("rightPanel.toggle"))
            }
            data-tip-side="bottom"
          >
            <Toggle
              variant="ghost"
              size="sm"
              pressed={false}
              aria-label="Toggle right panel"
              disabled={panel().FrontId === null}
              onClick={() => void dispatch(toggleIssuesPanel, page)}
            >
              <PanelRight class="size-4" />
            </Toggle>
          </span>
        </Show>
      </PageHeader>
      <div class="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
        <div class="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-4 px-5 pt-6 pb-12 sm:px-6">
          <Toolbar />
          <List />
        </div>
      </div>
    </div>
  );
}

/** The issues open beside the list, in tabs, with the pull requests they led to. */
function IssuesPanel(props: { sheet: boolean }) {
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const panel = () => pageState().Panel;
  const half = Math.floor(window.innerWidth / 2);
  const column = () => !panel().Maximized && !props.sheet;
  const pullRequest = () => {
    const shown = shownSurface(panel());
    return shown?.Kind === "pullRequest" ? shown.Panel : null;
  };
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    void dispatch(resizeIssuesPanel, page, next).finally(() => setDragWidth(null));
  };
  return (
    <aside
      ref={enterPanel}
      aria-label={pullRequest() === null ? "Issue" : "Pull request"}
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
        info={TABS}
        sheet={props.sheet}
        onShow={(id) => void dispatch(showIssueTab, page, id)}
        onClose={(ids) => void dispatch(closeIssueTabs, page, ids)}
        onKeep={() => {}}
        onMove={(ids, targetId) => dispatch(moveIssueTabs, page, ids, targetId)}
        onMaximize={() => void dispatch(maximizeIssuesPanel, page)}
        onHide={() => void dispatch(toggleIssuesPanel, page)}
      />
      <Show when={shownIssue(pageState())} keyed>
        {(shown) => <IssuePanel panel={shown} />}
      </Show>
      <Show when={pullRequest()} keyed>
        {(shown) => <PullRequestPanel panel={shown} />}
      </Show>
    </aside>
  );
}

function PageBody() {
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const narrow = createMediaQuery(PANEL_SHEET_QUERY);
  const sheet = () => narrow() && !pageState().Panel.Maximized;
  const [motion, setMotion] = createSignal(false);
  onSettled(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setMotion(true)));
  });
  return (
    <Threadless value={true}>
      <IssueOpener
        value={{
          Issue: (reference, url, displayKey) =>
            void dispatch(openPageIssue, page, reference, url, displayKey),
          PullRequest: (reference, url) => void dispatch(openPagePullRequest, page, reference, url),
        }}
      >
        <div class={["relative flex h-full min-h-0", { "panel-motion": motion() }]}>
          <Show when={sheet() && pageState().Panel.Open}>
            <SheetBackdrop
              contained
              ref={enterPanel}
              onClick={() => void dispatch(toggleIssuesPanel, page)}
            />
          </Show>
          <ListColumn />
          <Show when={pageState().Panel.Open}>
            <IssuesPanel sheet={sheet()} />
          </Show>
        </div>
      </IssueOpener>
    </Threadless>
  );
}

export const IssuesView = (props: { state: IIssuesPage }) => (
  <IssuesPage value={props.state}>
    <PageBody />
  </IssuesPage>
);
