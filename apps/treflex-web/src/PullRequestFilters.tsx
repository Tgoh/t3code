// Follows PullRequestFiltersMenu in
// apps/web/src/components/pullRequest/PullRequestListFilters.tsx, for one environment.
import {
  applyPullRequestFilterChange,
  parsePullRequestQuery,
  pullRequestMenuFilters,
} from "@t3tools/client-runtime/pull-request-query";
import type { PullRequestListFilters } from "@t3tools/contracts";
import { createMemo, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ProjectBadge } from "./brand";
import {
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  EyeOff,
  Layers,
  Tag,
  UserRound,
} from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import {
  FILTER_COUNT,
  FILTER_ROW,
  FiltersMenu,
  type IFilterOption,
  LabelItem,
  OptionSub,
  SearchSub,
} from "./ListFilters";
import { INVOLVEMENTS, lookIcon, STATES } from "./pullRequestFilterOptions";
import {
  FilterSearch,
  getDefaultFilterSearch,
  searchFilterOptions,
} from "./pullRequestFilterSearch";
import { ActorAvatar } from "./pullRequestLook";
import PullRequestsPage, {
  type IPullsPatch,
  menuFilters,
  readFacets,
  setPullsPreferences,
} from "./PullRequestsPage";
import { pullsLogic } from "./pullsLoader";
import type { IPullsShown } from "./pullsLogic";
import {
  pullRequestAuthorChoices,
  type PullRequestAuthorFacet,
  pullRequestLabelChoices,
  type PullRequestLabelFacet,
  selectedPullRequestAuthor,
  selectedPullRequestLabels,
} from "./stockPullRequests";
import { MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "./ui/Menu";

const ANY = "all";

const DRAFTS: IFilterOption[] = [
  { Value: ANY, Label: "All", Icon: Layers },
  { Value: "only", Label: "Drafts only", Icon: lookIcon("draft") },
  { Value: "hide", Label: "Hide drafts", Icon: EyeOff },
];

const REVIEWS: IFilterOption[] = [
  { Value: ANY, Label: "All", Icon: Layers },
  { Value: "approved", Label: "Approved", Icon: CircleCheck },
  { Value: "changes-requested", Label: "Changes requested", Icon: CircleX },
  { Value: "review-required", Label: "Review required", Icon: CircleDashed },
  { Value: "none", Label: "No reviews", Icon: CircleSlash },
];

const CHECKS: IFilterOption[] = [
  { Value: ANY, Label: "All", Icon: Layers },
  { Value: "passing", Label: "Passing", Icon: CircleCheck },
  { Value: "failing", Label: "Failing", Icon: CircleX },
];

const AUTHORS_MAX = 30;
const LABELS_MAX = 10;

function useFilterSearch(kind: "authors" | "labels") {
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const search = useProvider(FilterSearch, () =>
    untrack(() => getDefaultFilterSearch(pageState().EnvironmentId, kind)),
  );
  const held = useEntity(search);
  const ask = (query: string, typing: boolean) => {
    const { projectId, host } = pageState().Preferences;
    const place = { ...(projectId ? { projectId } : {}), ...(host ? { host } : {}) };
    void dispatch(searchFilterOptions, search, query, place, typing);
  };
  const busy = () => held().Found === null && held().Error === null;
  return {
    held,
    busy,
    begin: () => ask("", false),
    field: () => ({
      Label: `Search ${kind}`,
      Query: held().Query,
      Busy: busy(),
      onQuery: (query: string) => ask(query, true),
    }),
  };
}

function AuthorSub(props: {
  value: string | undefined;
  options: PullRequestAuthorFacet[];
  onChange: (author: string | undefined) => void;
}) {
  const search = useFilterSearch("authors");
  const selected = () =>
    selectedPullRequestAuthor(props.options, search.held().Authors, props.value);
  const visible = createMemo(() => {
    const { Found, Query } = search.held();
    const chosen = selected();
    const login = props.value?.toLowerCase() ?? "";
    return [
      ...(chosen === undefined ? [] : [chosen]),
      ...pullRequestAuthorChoices(props.options, Found?.authors ?? [], Query).filter(
        (option) => option.actor.login.toLowerCase() !== login,
      ),
    ].slice(0, AUTHORS_MAX);
  });
  return (
    <SearchSub
      icon={UserRound}
      label="Author"
      hint={props.value ?? "Anyone"}
      search={search.field()}
      onOpen={search.begin}
    >
      <MenuRadioGroup
        value={selected()?.actor.login ?? ""}
        onValueChange={(next) => props.onChange(next || undefined)}
      >
        <MenuRadioItem value="">
          <span class={FILTER_ROW}>
            <Layers aria-hidden="true" class="size-3.5" />
            Anyone
          </span>
        </MenuRadioItem>
        <For each={visible()} keyed={(option) => option.actor.login.toLowerCase()}>
          {(option) => (
            <MenuRadioItem value={option().actor.login}>
              <span class={FILTER_ROW}>
                <ActorAvatar actor={option().actor} />
                <span class="min-w-0 flex-1 truncate">{option().actor.login}</span>
                <Show when={option().mergedCount > 0}>
                  <span class={FILTER_COUNT}>
                    {`${option().mergedCount} ${option().mergedCount === 1 ? "merge" : "merges"} loaded`}
                  </span>
                </Show>
              </span>
            </MenuRadioItem>
          )}
        </For>
        <Show when={visible().length === 0 && !search.busy()}>
          <MenuItem disabled>
            {search.held().Error === null
              ? "No authors found"
              : "Couldn't search authors on the host"}
          </MenuItem>
        </Show>
      </MenuRadioGroup>
    </SearchSub>
  );
}

function LabelSub(props: {
  value: ReadonlyArray<string>;
  options: PullRequestLabelFacet[];
  onChange: (labels: string[]) => void;
}) {
  const search = useFilterSearch("labels");
  const chosen = createMemo(() => new Set(props.value.map((name) => name.toLowerCase())));
  const visible = createMemo(() => {
    const { Found, Labels, Query } = search.held();
    const choices = pullRequestLabelChoices(props.options, Found?.labels ?? [], Query);
    const listed = new Set(choices.map(({ name }) => name.toLowerCase()));
    return [
      ...selectedPullRequestLabels(props.options, Labels, props.value).filter(
        ({ name }) => !listed.has(name.toLowerCase()),
      ),
      ...choices,
    ];
  });
  return (
    <SearchSub
      icon={Tag}
      label="Labels"
      hint={props.value.length === 0 ? "Any" : `${props.value.length} selected`}
      search={search.field()}
      onOpen={search.begin}
    >
      <Show when={visible().length === 0 && !search.busy()}>
        <MenuItem disabled>
          {search.held().Error === null ? "No labels found" : "Couldn't search labels on the host"}
        </MenuItem>
      </Show>
      <For each={visible()} keyed={(option) => option.name.toLowerCase()}>
        {(option) => (
          <LabelItem
            name={option().name}
            color={option().color}
            count={option().count}
            checked={chosen().has(option().name.toLowerCase())}
            onCheckedChange={(next) =>
              props.onChange(
                next
                  ? [...props.value, option().name]
                  : props.value.filter(
                      (name) => name.toLowerCase() !== option().name.toLowerCase(),
                    ),
              )
            }
          />
        )}
      </For>
    </SearchSub>
  );
}

/** What a change in the menu does to the page's filters, and to the same filter in its search text. */
export function menuPatch(
  query: string,
  held: PullRequestListFilters,
  next: PullRequestListFilters,
): IPullsPatch {
  const { query: left, filters } = applyPullRequestFilterChange(query, held, next);
  return {
    ...(left === query ? {} : { q: left || null }),
    draft: filters.draft ?? null,
    review: filters.review ?? null,
    checks: filters.checks ?? null,
    author: (filters.author as string | undefined) ?? null,
    labels: filters.labels?.flat() ?? null,
  } as IPullsPatch;
}

export function PullRequestFiltersMenu(props: {
  projects: ReadonlyArray<IWireProject>;
  hosts: ReadonlyArray<IFilterOption>;
  errors: IPullsShown["Errors"];
}) {
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const change = (patch: IPullsPatch) => void dispatch(setPullsPreferences, page, patch);
  const query = () => (pageState().Preferences.q ?? "").trim();
  const own = () => menuFilters(pageState().Preferences);
  const filters = createMemo(() =>
    pullRequestMenuFilters(parsePullRequestQuery(query()).filters, own()),
  );
  const labels = () => (filters().labels ?? []).flat();
  const facets = createMemo(() => pullsLogic().pullsFacets(pageState()));
  const update = (next: { [Key in keyof PullRequestListFilters]?: unknown }) => {
    const merged = Object.entries({ ...filters(), ...next }).filter(
      ([, value]) => value !== undefined,
    );
    change(menuPatch(query(), own(), Object.fromEntries(merged)));
  };
  const pick = (key: "draft" | "review" | "checks") => (value: string) =>
    update({ [key]: value === ANY ? undefined : value });
  const count = () => {
    const { state, involvement, host, projectId } = pageState().Preferences;
    const { draft, review, checks, author } = filters();
    const single = [state !== "open", involvement !== "all", host, projectId];
    return [...single, draft, review, checks, author, ...labels()].filter(Boolean).length;
  };
  const projects = createMemo((): IFilterOption[] => {
    const refused = new Map(
      props.errors.map((error) => [error.projectId as string, error.message]),
    );
    return [
      { Value: ANY, Label: "All projects", Icon: Layers },
      ...props.projects
        .toSorted((left, right) => Number(refused.has(left.id)) - Number(refused.has(right.id)))
        .map((project) => ({
          Value: project.id,
          Label: project.title,
          Icon: () => <ProjectBadge project={project} size={14} />,
          Unavailable: refused.get(project.id),
        })),
    ];
  });
  return (
    <FiltersMenu count={count()} onOpen={() => void dispatch(readFacets, page)}>
      <OptionSub
        label="State"
        value={pageState().Preferences.state}
        options={STATES}
        onChange={(state) => change({ state })}
      />
      <OptionSub
        label="Involvement"
        value={pageState().Preferences.involvement}
        options={INVOLVEMENTS}
        onChange={(involvement) => change({ involvement })}
      />
      <MenuSeparator />
      <AuthorSub
        value={filters().author as string | undefined}
        options={facets().authors}
        onChange={(author) => update({ author })}
      />
      <LabelSub
        value={labels()}
        options={facets().labels}
        onChange={(next) =>
          update({
            labels:
              next.length === 0 ? undefined : next.slice(0, LABELS_MAX).map((label) => [label]),
          })
        }
      />
      <OptionSub
        label="Draft"
        value={filters().draft ?? ANY}
        options={DRAFTS}
        onChange={pick("draft")}
      />
      <OptionSub
        label="Review"
        value={filters().review ?? ANY}
        options={REVIEWS}
        onChange={pick("review")}
      />
      <OptionSub
        label="Checks"
        value={filters().checks ?? ANY}
        options={CHECKS}
        onChange={pick("checks")}
      />
      <Show when={props.hosts.length > 2}>
        <MenuSeparator />
        <OptionSub
          label="Host"
          value={pageState().Preferences.host ?? ""}
          options={props.hosts}
          onChange={(host) => change({ host: host || null })}
        />
      </Show>
      <MenuSeparator />
      <OptionSub
        label="Project"
        value={pageState().Preferences.projectId ?? ANY}
        options={projects()}
        onChange={(id) => change({ projectId: id === ANY ? null : id } as IPullsPatch)}
      />
    </FiltersMenu>
  );
}
