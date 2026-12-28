// Follows IssueRow.tsx and the tracker groups of IssuesPage.tsx in apps/web/src/components/issue.
import {
  type HeldIssuePage,
  issueMoreFailureForHost,
  issueTrackerKey,
} from "@t3tools/client-runtime/issue-list";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import type { IssueLabel } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { formatCount } from "@t3tools/shared/usageFormat";
import { For, Show } from "solid-js";

import { MessageSquare } from "./icons";
import type { IIssueReference } from "./Infrastructure/issues";
import { issueKey } from "./Issue";
import { IssueStateIcon, IssueTrackerIcon, trackerName } from "./issueLook";
import type { issueGroups } from "./IssuesPage";
import { ActorAvatar, actorLogin, actorName, LabelChip } from "./pullRequestLook";
import { RelativeTime } from "./PullRequestParts";
import { Button } from "./ui/Button";

type IGroup = ReturnType<typeof issueGroups>[number];
type IEntry = IGroup["rows"][number];

export const entryReference = (entry: IEntry): IIssueReference => ({
  ProjectId: entry.projectId,
  Tracker: entry.tracker,
  Host: entry.host,
  Scope: entry.scope,
  Key: entry.key,
});

const LABELS_SHOWN = 3;
const ASSIGNEES_SHOWN = 3;

const RowLabels = (props: { labels: ReadonlyArray<IssueLabel> }) => (
  <span class="hidden min-w-0 items-center gap-1 @xl/issue-row-meta:flex">
    <For each={props.labels.slice(0, LABELS_SHOWN)}>
      {(label, index) => (
        <LabelChip label={label} inRow>
          <Show when={index() === LABELS_SHOWN - 1 && props.labels.length > LABELS_SHOWN}>
            <span class="shrink-0">+{props.labels.length - LABELS_SHOWN}</span>
          </Show>
        </LabelChip>
      )}
    </For>
  </span>
);

function Row(props: {
  entry: IEntry;
  selected: boolean;
  /** Only when the list spans more than one, where the key alone is ambiguous. */
  showScope: boolean;
  showTracker: boolean;
  onSelect: (entry: IEntry) => void;
}) {
  return (
    <div
      class={`flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px] ${
        props.selected
          ? // The browser anchors scrolling on the selected row; a write that moves it to the top
            // would drag the list there with it.
            "bg-accent [overflow-anchor:none] forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-accent/60"
      }`}
    >
      <button
        type="button"
        aria-current={props.selected ? "true" : undefined}
        class="@container/issue-row-meta flex w-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-3 py-2.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
        onClick={() => props.onSelect(props.entry)}
      >
        <span class="inline-flex shrink-0" data-tip={props.entry.state.name}>
          <IssueStateIcon state={props.entry.state} class="size-4" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex min-w-0 items-center gap-1.5 @max-md/issue-list:flex-wrap @max-md/issue-list:gap-y-1">
            <span
              class="min-w-0 truncate text-sm @max-md/issue-list:line-clamp-2 @max-md/issue-list:w-full @max-md/issue-list:wrap-anywhere @max-md/issue-list:whitespace-normal"
              dir={textDirection(props.entry.title)}
            >
              {props.entry.title}
            </span>
            <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {props.entry.displayKey}
            </span>
            <span class="ml-auto flex shrink-0 items-center gap-1.5 text-2xs">
              <Show when={props.entry.assignees.length > 0}>
                <span class="flex items-center -space-x-1">
                  <For each={props.entry.assignees.slice(0, ASSIGNEES_SHOWN)}>
                    {(assignee) => (
                      <span
                        class="inline-flex rounded-full ring-1 ring-background"
                        data-tip={actorName(assignee)}
                      >
                        <ActorAvatar actor={assignee} />
                      </span>
                    )}
                  </For>
                </span>
              </Show>
              <Show when={props.entry.commentCount > 0}>
                <span class="inline-flex items-center gap-0.5 tabular-nums">
                  <MessageSquare aria-hidden="true" class="size-3" />
                  {formatCount(props.entry.commentCount)}
                </span>
              </Show>
            </span>
          </span>
          <span class="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
            <span
              class="inline-flex max-w-40 min-w-3.5 items-center gap-1"
              data-tip={actorName(props.entry.author)}
            >
              <ActorAvatar actor={props.entry.author} />
              <span class="truncate">{actorLogin(props.entry.author)}</span>
            </span>
            <Show when={props.showTracker}>
              <span class="inline-flex shrink-0 items-center gap-1">
                <IssueTrackerIcon tracker={props.entry.tracker} class="size-3" />
                <span class="sr-only">{trackerName(props.entry.tracker)}</span>
              </span>
            </Show>
            <Show when={props.showScope}>
              <span class="truncate">{props.entry.scope}</span>
            </Show>
            <Show when={props.entry.labels.length > 0}>
              <RowLabels labels={props.entry.labels} />
            </Show>
            <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums">
              <RelativeTime at={props.entry.updatedAt} />
            </span>
          </span>
        </span>
      </button>
    </div>
  );
}

const projectCount = (count: number) => `${count} ${count === 1 ? "project" : "projects"}`;

function TrackerGroup(props: {
  group: IGroup;
  page: HeldIssuePage;
  searching: boolean;
  selected: string | null;
  showTracker: boolean;
  loadingMore: string | null;
  onSelect: (entry: IEntry) => void;
  onLoadMore: (host: string) => void;
}) {
  const tracker = () => props.group.tracker;
  const name = () => trackerName(tracker().tracker);
  const showScope = () => new Set(props.group.rows.map((row) => row.scope.toLowerCase())).size > 1;
  const failure = () => issueMoreFailureForHost(props.page, tracker().host);
  return (
    <section class="flex flex-col gap-1">
      <h2 class="flex min-w-0 items-center gap-1.5 px-3 text-xs font-medium whitespace-nowrap text-muted-foreground">
        <IssueTrackerIcon tracker={tracker().tracker} class="size-3.5 shrink-0" />
        <span class="shrink-0">{name()}</span>
        <span class="min-w-0 truncate font-normal">
          {name().toLowerCase() === tracker().host ? "" : `· ${tracker().host} `}·{" "}
          {projectCount(tracker().projectCount)}
        </span>
      </h2>
      <Show when={!tracker().configured}>
        <p class="px-3 text-sm text-muted-foreground">
          {tracker().detail === null
            ? "This tracker cannot be read right now."
            : issueTrackerDetailText(tracker().detail!)}
        </p>
      </Show>
      <For each={props.group.errors}>
        {(error) => (
          <p class="px-3 text-xs text-destructive">
            {error.projectTitle}: {error.message}
          </p>
        )}
      </For>
      <Show
        when={
          tracker().configured && props.group.rows.length === 0 && props.group.errors.length === 0
        }
      >
        <p class="px-3 text-sm text-muted-foreground">
          {props.searching ? "Nothing matches that." : "No issues under these filters."}
        </p>
      </Show>
      <ul class="flex flex-col gap-1">
        <For each={props.group.rows} keyed={(row) => issueKey(entryReference(row))}>
          {(row, index) => (
            <li class="flex flex-col gap-1">
              <Show when={index() > 0}>
                <div
                  aria-hidden="true"
                  class="h-px shrink-0 bg-border forced-colors:bg-[GrayText]"
                />
              </Show>
              <Row
                entry={row()}
                selected={props.selected === issueKey(entryReference(row()))}
                showScope={showScope()}
                showTracker={props.showTracker}
                onSelect={props.onSelect}
              />
            </li>
          )}
        </For>
      </ul>
      <Show when={props.group.more.length > 0}>
        <Show when={failure()}>
          {(text) => <p class="px-3 text-xs text-destructive">{text()}</p>}
        </Show>
        <Button
          size="sm"
          variant="ghost-muted"
          class="self-start"
          disabled={props.loadingMore !== null}
          onClick={() => props.onLoadMore(tracker().host)}
        >
          {props.loadingMore === tracker().host
            ? "Loading…"
            : failure() === null
              ? "Load more"
              : "Retry"}
        </Button>
      </Show>
    </section>
  );
}

/** The list, under the tracker each row is from. */
export const IssueRows = (props: {
  groups: ReadonlyArray<IGroup>;
  page: HeldIssuePage;
  searching: boolean;
  /** The key of the issue open beside the list. */
  selected: string | null;
  /** The host whose next rows are on their way. */
  loadingMore: string | null;
  onSelect: (entry: IEntry) => void;
  onLoadMore: (host: string) => void;
}) => (
  <For each={props.groups} keyed={(group) => issueTrackerKey(group.tracker)}>
    {(group) => (
      <TrackerGroup
        group={group()}
        page={props.page}
        searching={props.searching}
        selected={props.selected}
        showTracker={props.groups.length > 1}
        loadingMore={props.loadingMore}
        onSelect={props.onSelect}
        onLoadMore={props.onLoadMore}
      />
    )}
  </For>
);
