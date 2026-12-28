// Follows IssueListFilterPickers.tsx, issueSavedViews.ts and the options of IssuesPage.tsx in
// apps/web/src/components/issue, for one environment.
import { issueTrackerKey } from "@t3tools/client-runtime/issue-list";
import { pullRequestFilterProjects } from "@t3tools/client-runtime/pull-request-project-filter";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import type {
  IssueInvolvement,
  IssueListSort,
  IssueListState,
  IssueTrackerSummary,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { ProjectBadge } from "./brand";
import Environment, { activeProjects } from "./Environment";
import {
  AtSign,
  CalendarArrowDown,
  CircleCheck,
  CircleDot,
  Clock,
  FolderGit2,
  Layers,
  PenLine,
  Plug2,
  Tag,
  UserCheck,
  UserRound,
  Users,
} from "./icons";
import { FilterChoices, getDefaultFilterChoices, readChoices, searchPeople } from "./issueChoices";
import { IssueTrackerIcon, trackerName } from "./issueLook";
import IssuesPage, {
  changeIssueView,
  deleteIssueView,
  hiddenProjects,
  type IIssuesPatch,
  issueScopes,
  saveIssueView,
  setIssuePreferences,
} from "./IssuesPage";
import {
  FILTER_ROW,
  FiltersMenu,
  type IFilterOption,
  LabelItem,
  OptionSub,
  SearchSub,
} from "./ListFilters";
import { type ISavedViewsKind, SavedViewsMenu } from "./SavedViews";
import {
  issueFilterAssigneeChoices,
  issueFilterLabelChoices,
  issueListPreferences,
  type IssueListPreferences,
  matchesIssueFilterQuery,
} from "./stockFiles";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "./ui/Menu";

const STATES: IFilterOption<IssueListState>[] = [
  { Value: "open", Label: "Open", Icon: CircleDot },
  { Value: "closed", Label: "Closed", Icon: CircleCheck },
  { Value: "all", Label: "All", Icon: Layers },
];

const INVOLVEMENTS: IFilterOption<IssueInvolvement>[] = [
  { Value: "all", Label: "Everyone", Icon: Users },
  { Value: "assigned", Label: "Assigned to me", Icon: UserCheck },
  { Value: "authored", Label: "Opened by me", Icon: PenLine },
  { Value: "mentioned", Label: "Mentioning me", Icon: AtSign },
];

export const ISSUE_SORTS: IFilterOption<IssueListSort>[] = [
  { Value: "updated", Label: "Recently updated", Icon: Clock },
  { Value: "created", Label: "Newest", Icon: CalendarArrowDown },
];

/** The hosts to filter by, and one chosen earlier that no project is on any more. */
export function trackerOptions(
  trackers: ReadonlyArray<IssueTrackerSummary>,
  chosen: string | undefined,
): IFilterOption[] {
  const hosts = new Map<string, IssueTrackerSummary>();
  const ordered = trackers.toSorted((left, right) =>
    issueTrackerKey(left).localeCompare(issueTrackerKey(right)),
  );
  for (const tracker of ordered) {
    const held = hosts.get(tracker.host);
    if (held === undefined || (!held.configured && tracker.configured))
      hosts.set(tracker.host, tracker);
  }
  return [
    { Value: "", Label: "All", Icon: Plug2 },
    ...(chosen !== undefined && !hosts.has(chosen)
      ? [{ Value: chosen, Label: chosen, Icon: Plug2 }]
      : []),
    ...[...hosts.values()].map(({ tracker, host, configured, detail }) => {
      const name = trackerName(tracker);
      return {
        Value: host,
        Label: hosts.size > 1 && name === host ? host : `${name} (${host})`,
        Icon: (props: { class: string }) => (
          <IssueTrackerIcon tracker={tracker} class={props.class} />
        ),
        Unavailable: configured
          ? undefined
          : detail === null
            ? "Unavailable"
            : issueTrackerDetailText(detail),
      };
    }),
  ];
}

function useChange() {
  const page = useProvider(IssuesPage);
  const dispatch = useDispatch();
  return (patch: IIssuesPatch) => void dispatch(setIssuePreferences, page, patch);
}

/** The server's projects as the Projects filter lists them. */
export function useFilterProjects() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const projects = useSelect(activeProjects, environment);
  return createMemo(() => {
    const { EnvironmentId: id, Label } = environmentState();
    const listed = projects().map((project) => ({
      ...project,
      environmentId: id,
      repositoryIdentity: null,
    }));
    const titled = pullRequestFilterProjects(
      listed as unknown as Parameters<typeof pullRequestFilterProjects>[0],
      new Map([[id, Label]]) as never,
    );
    return titled.map(({ id: projectId, title }) => ({ Id: projectId as string, Title: title }));
  });
}

const PROJECT_SEARCH_THRESHOLD = 8;

function ProjectSub() {
  const environmentState = useEntity(useProvider(Environment));
  const pageState = useEntity(useProvider(IssuesPage));
  const change = useChange();
  const projects = useFilterProjects();
  const [query, setQuery] = createSignal("");
  const hidden = createMemo(() => new Set<string>(hiddenProjects(pageState())));
  const visible = () =>
    projects().filter(({ Title }) => matchesIssueFilterQuery(query().trim().toLowerCase(), Title));
  // Another server's hidden projects are its own, and stay as they are.
  const hide = (ids: Iterable<string>) => {
    const { EnvironmentId, Preferences } = pageState();
    const others = (Preferences.hideProjects ?? []).filter(([id]) => id !== EnvironmentId);
    change({
      hideProjects: [
        ...others,
        ...[...ids].map((id) => [EnvironmentId, id]),
      ] as unknown as NonNullable<IssueListPreferences["hideProjects"]>,
    });
  };
  return (
    <Show when={projects().length > 0 || hidden().size > 0}>
      <SearchSub
        icon={FolderGit2}
        label="Projects"
        hint={hidden().size === 0 ? "All projects" : `${hidden().size} hidden`}
        search={
          projects().length <= PROJECT_SEARCH_THRESHOLD
            ? null
            : { Label: "Search projects", Query: query(), Busy: false, onQuery: setQuery }
        }
        onOpen={() => setQuery("")}
      >
        <MenuCheckboxItem
          checked={hidden().size === 0}
          onCheckedChange={(shown) => hide(shown ? [] : projects().map(({ Id }) => Id))}
        >
          <span class={FILTER_ROW}>
            <Layers aria-hidden="true" class="size-3.5" />
            <span class="min-w-0 flex-1 truncate">Show all</span>
          </span>
        </MenuCheckboxItem>
        <MenuSeparator />
        <Show when={visible().length === 0}>
          <MenuItem disabled>No matching projects.</MenuItem>
        </Show>
        <For each={visible()} keyed={(project) => project.Id}>
          {(project) => (
            <MenuCheckboxItem
              checked={!hidden().has(project().Id)}
              onCheckedChange={(shown) =>
                hide(
                  shown
                    ? [...hidden()].filter((id) => id !== project().Id)
                    : [...hidden(), project().Id],
                )
              }
            >
              <span class={FILTER_ROW}>
                <ProjectBadge
                  project={environmentState().Replica.Shell.Projects[project().Id]}
                  size={14}
                />
                <span class="min-w-0 flex-1 truncate" dir={textDirection(project().Title)}>
                  {project().Title}
                </span>
              </span>
            </MenuCheckboxItem>
          )}
        </For>
      </SearchSub>
    </Show>
  );
}

const LABELS_MAX = 20;

function LabelSub() {
  const pageState = useEntity(useProvider(IssuesPage));
  const change = useChange();
  const choices = useProvider(FilterChoices);
  const choicesState = useEntity(choices);
  const reading = useInFlight(readChoices, choices);
  const [query, setQuery] = createSignal("");
  const value = () => pageState().Preferences.label ?? [];
  const visible = () =>
    issueFilterLabelChoices(choicesState().Known?.labels ?? [], value(), query());
  return (
    <SearchSub
      icon={Tag}
      label="Labels"
      hint={
        value().length === 0
          ? "Any"
          : value().length === 1
            ? value()[0]!
            : `${value().length} labels`
      }
      search={{ Label: "Search labels", Query: query(), Busy: reading(), onQuery: setQuery }}
      onOpen={() => setQuery("")}
    >
      <Show when={visible().length === 0 && !reading()}>
        <MenuItem disabled>
          {choicesState().Known?.Error == null ? "No labels found" : "The labels could not be read"}
        </MenuItem>
      </Show>
      <For each={visible()} keyed={(label) => label.name}>
        {(label) => (
          <LabelItem
            name={label().name}
            color={label().color}
            checked={value().includes(label().name)}
            onCheckedChange={(next) =>
              change({
                label: next
                  ? [...value(), label().name].slice(0, LABELS_MAX)
                  : value().filter((name) => name !== label().name),
              })
            }
          />
        )}
      </For>
      <Show when={choicesState().Known?.truncated}>
        <MenuItem disabled>More labels exist than are listed here.</MenuItem>
      </Show>
    </SearchSub>
  );
}

function AssigneeSub() {
  const pageState = useEntity(useProvider(IssuesPage));
  const change = useChange();
  const dispatch = useDispatch();
  const choices = useProvider(FilterChoices);
  const choicesState = useEntity(choices);
  const reading = useInFlight(readChoices, choices);
  const [query, setQuery] = createSignal("");
  const value = () => pageState().Preferences.assignee;
  const type = (typed: string) => {
    setQuery(typed);
    void dispatch(searchPeople, choices, typed);
  };
  const found = () => {
    const { Query, Found } = choicesState().Search;
    return Query === query().trim() ? Found : null;
  };
  const searching = () => query().trim() !== "" && found() === null;
  const visible = () =>
    issueFilterAssigneeChoices(
      choicesState().Known?.assignees ?? [],
      value(),
      query(),
      found()?.assignees ?? [],
    );
  const failed = () => (choicesState().Known?.Error ?? found()?.Error ?? null) !== null;
  return (
    <SearchSub
      icon={UserRound}
      label="Assignee"
      hint={value() ?? "Anyone"}
      search={{
        Label: "Search people",
        Query: query(),
        Busy: reading() || searching(),
        onQuery: type,
      }}
      onOpen={() => type("")}
    >
      <MenuRadioGroup
        value={value() ?? ""}
        onValueChange={(next) => change({ assignee: next || null })}
      >
        <MenuRadioItem value="">
          <span class={FILTER_ROW}>
            <Layers aria-hidden="true" class="size-3.5" />
            Anyone
          </span>
        </MenuRadioItem>
        <For each={visible()} keyed={(actor) => actor.login}>
          {(actor) => (
            <MenuRadioItem value={actor().login}>
              <span class="min-w-0 flex-1 truncate">
                {actor().login}
                <Show when={actor().name}>
                  {(name) => <span class="text-muted-foreground"> · {name()}</span>}
                </Show>
              </span>
            </MenuRadioItem>
          )}
        </For>
      </MenuRadioGroup>
      <Show when={visible().length === 0 && !reading() && !searching() && failed()}>
        <MenuItem disabled>The people could not be read</MenuItem>
      </Show>
      <Show when={choicesState().Known?.truncated}>
        <MenuItem disabled>More people exist than are listed here.</MenuItem>
      </Show>
    </SearchSub>
  );
}

export function IssueFiltersMenu() {
  const environment = useProvider(Environment);
  const projects = useSelect(activeProjects, environment);
  const pageState = useEntity(useProvider(IssuesPage));
  const dispatch = useDispatch();
  const change = useChange();
  const choices = useProvider(FilterChoices, () =>
    untrack(() => getDefaultFilterChoices(pageState().EnvironmentId)),
  );
  const count = () => {
    const { status, who, assignee, label } = pageState().Preferences;
    const single = [status !== "open", who !== "all", hiddenProjects(pageState()).length > 0];
    return [...single, assignee, ...(label ?? [])].filter(Boolean).length;
  };
  return (
    <FilterChoices value={choices}>
      <FiltersMenu
        count={count()}
        onOpen={() => void dispatch(readChoices, choices, issueScopes(pageState(), projects()))}
      >
        <OptionSub
          label="State"
          value={pageState().Preferences.status}
          options={STATES}
          onChange={(status) => change({ status })}
        />
        <OptionSub
          label="Involvement"
          value={pageState().Preferences.who}
          options={INVOLVEMENTS}
          onChange={(who) => change({ who })}
        />
        <ProjectSub />
        <MenuSeparator />
        <LabelSub />
        <AssigneeSub />
      </FiltersMenu>
    </FilterChoices>
  );
}

const EXAMPLE_NAME = "Issues Assigned to Me";

const KIND: ISavedViewsKind<IssueListPreferences> = {
  MenuLabel: "Saved issue views",
  SaveTitle: "Save issue view",
  RenameTitle: "Rename issue view",
  Placeholder: EXAMPLE_NAME,
  suggestedName: ({ who }) => (who === "assigned" ? EXAMPLE_NAME : ""),
  keyOf: (held) => {
    const kept = issueListPreferences(held);
    return JSON.stringify({
      ...kept,
      label: kept.label?.toSorted(),
      hideProjects: kept.hideProjects?.map((pair) => JSON.stringify(pair)).toSorted(),
    });
  },
};

/** Clears what the view doesn't say, so that nothing of the filters before it stays. */
const patchTo = (held: IssueListPreferences): IIssuesPatch => ({
  who: held.who,
  status: held.status,
  hideProjects: held.hideProjects ?? null,
  host: held.host ?? null,
  q: held.q ?? null,
  label: held.label ?? null,
  assignee: held.assignee ?? null,
  order: held.order ?? null,
});

export function IssueViewsMenu() {
  const page = useProvider(IssuesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  return (
    <SavedViewsMenu
      kind={KIND}
      views={pageState().Views}
      preferences={pageState().Preferences}
      onApply={(held) => void dispatch(setIssuePreferences, page, patchTo(held))}
      onSave={(name) => dispatch(saveIssueView, page, name)}
      onRename={(id, name) => dispatch(changeIssueView, page, id, name)}
      onUpdate={(id) => void dispatch(changeIssueView, page, id, null)}
      onDelete={(id) => void dispatch(deleteIssueView, page, id)}
    />
  );
}
