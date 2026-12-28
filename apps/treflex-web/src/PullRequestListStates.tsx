// Follows apps/web/src/components/pullRequest/PullRequestListEmptyState.tsx.
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { Match, Show, Switch } from "solid-js";

import { Plus, Search } from "./icons";
import { ListGhost } from "./ListStates";
import { useNavigation } from "./navigation";
import { Button } from "./ui/Button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";
import { RefreshIcon } from "./ui/RefreshIcon";

const QUERY_SHOWN = 48;

const shortQuery = (query: string) =>
  query.length <= QUERY_SHOWN ? query : `${graphemePrefix(query, QUERY_SHOWN).trimEnd()}…`;

/** Two branches that don't meet. */
const BranchMark = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 120 72"
    class="h-20 w-32 text-muted-foreground/60"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d="M10 58h100" class="text-muted-foreground/30" stroke="currentColor" />
    <circle cx="10" cy="58" r="5" fill="currentColor" fill-opacity="0.25" />
    <circle cx="110" cy="58" r="5" fill="currentColor" fill-opacity="0.25" />
    <path d="M30 58c0-18 8-26 24-26h4" />
    <path d="M90 58c0-18-8-26-24-26h-4" stroke-dasharray="2 7" class="text-muted-foreground/50" />
    <circle cx="60" cy="32" r="4" fill="none" class="text-muted-foreground/45" />
  </svg>
);

const CheckAgain = (props: { refreshing: boolean; onRefresh: () => void }) => (
  <Button size="sm" variant="outline" disabled={props.refreshing} onClick={() => props.onRefresh()}>
    <RefreshIcon size="sm" refreshing={props.refreshing} />
    {props.refreshing ? "Checking..." : "Check again"}
  </Button>
);

/** Why the list has no rows. */
export function PullRequestListEmpty(props: {
  query: string;
  filtered: boolean;
  searching: boolean;
  hasProjects: boolean;
  canLoadMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  onClearQuery: () => void;
  onLoadMore: () => void;
  onRefresh: () => void;
}) {
  const navigation = useNavigation();
  const query = () => shortQuery(props.query);
  return (
    <Switch
      fallback={
        <Empty>
          <BranchMark />
          <EmptyHeader>
            <EmptyTitle>
              {props.filtered ? "Nothing under these filters" : "No pull requests"}
            </EmptyTitle>
            <EmptyDescription>
              {props.filtered
                ? "Widen the state, involvement or project filter to see more."
                : "Pull requests from every project in this workspace appear here."}
            </EmptyDescription>
          </EmptyHeader>
          <div class="flex flex-wrap justify-center gap-2">
            <Show when={props.canLoadMore}>
              <Button
                size="sm"
                variant="outline"
                disabled={props.loadingMore}
                onClick={() => props.onLoadMore()}
              >
                {props.loadingMore ? "Loading..." : "Load more pull requests"}
              </Button>
            </Show>
            <CheckAgain refreshing={props.refreshing} onRefresh={props.onRefresh} />
          </div>
        </Empty>
      }
    >
      <Match when={!props.hasProjects}>
        <Empty>
          <BranchMark />
          <EmptyHeader>
            <EmptyTitle>No projects in this workspace</EmptyTitle>
            <EmptyDescription>
              Add a project, and the pull requests from its repository appear here.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => navigation.setPalette("add-project")}>
              <Plus class="size-3.5" />
              Add project
            </Button>
          </EmptyContent>
        </Empty>
      </Match>
      <Match when={props.searching}>
        <ListGhost
          rows={5}
          label="Loading pull requests"
          caption={`Searching every host for “${query()}”`}
        />
      </Match>
      <Match when={props.query !== ""}>
        <Empty>
          <BranchMark />
          <EmptyHeader>
            <EmptyTitle>Nothing matches “{query()}”</EmptyTitle>
            <EmptyDescription>
              The hosts were searched for it. Try fewer words, or search by number, author or
              branch.
            </EmptyDescription>
          </EmptyHeader>
          <div class="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => props.onClearQuery()}>
              <Search class="size-3.5" />
              Clear search
            </Button>
            <CheckAgain refreshing={props.refreshing} onRefresh={props.onRefresh} />
          </div>
        </Empty>
      </Match>
    </Switch>
  );
}
