// Follows ThreadLinkedIssueBadgeControl in apps/web/src/components/ThreadStatusIndicators.tsx.
import type { ThreadIssueLink } from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import Environment from "./Environment";
import { issueStateLook } from "./issueLook";
import { IssueRow } from "./LinkedIssueRows";
import {
  followIssueSum,
  issueLinkKey,
  issueReference,
  IssueSum,
  openThreadIssue,
} from "./LinkedIssues";
import { isPlainClick } from "./Markdown";
import { LINK_CARD } from "./PullRequestLines";
import { LINK_BADGE } from "./ThreadPullRequestBadge";
import { Button } from "./ui/Button";
import { hoverCard } from "./ui/Tooltip";

const SHOWN = 8;

interface IThreadIssues {
  links: ReadonlyArray<ThreadIssueLink>;
  threadId: string;
  onOpenList: () => void;
  onSelect: () => void;
}

function IssueCard(props: IThreadIssues) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const open = (event: MouseEvent, link: ThreadIssueLink) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    props.onSelect();
    void dispatch(openThreadIssue, environment, props.threadId, link);
  };
  return (
    <div class={LINK_CARD}>
      <For each={props.links.slice(0, SHOWN)} keyed={issueLinkKey}>
        {(link) => <IssueRow link={link()} onClick={(event) => open(event, link())} />}
      </For>
      <Show when={props.links.length > SHOWN}>
        <Button variant="ghost-muted" size="xs" onClick={() => props.onOpenList()}>
          +{props.links.length - SHOWN} more in Linked items
        </Button>
      </Show>
    </div>
  );
}

function Badge(props: IThreadIssues) {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const sum = useProvider(IssueSum, () =>
    untrack(() => ({
      EnvironmentId: environmentState().EnvironmentId,
      References: props.links.map(issueReference),
    })),
  );
  const sumState = useEntity(sum);
  const read = useResource(() => sumState(), "IssueSum/State");
  const state = () => read.value() ?? null;
  const [seen, setSeen] = createSignal(typeof IntersectionObserver === "undefined");
  let badge: HTMLButtonElement | undefined;
  onSettled(() => {
    if (untrack(seen) || badge === undefined) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setSeen(true);
    });
    observer.observe(badge);
    return () => observer.disconnect();
  });
  createEffect(
    () => {
      const capabilities = environmentState().Replica.Config?.environment?.capabilities;
      if (!seen() || capabilities?.issues !== true) return null;
      return capabilities.gitLabIssueSummaries === true ? "summaries" : "details";
    },
    (reads) => {
      if (reads !== null) void dispatch(followIssueSum, sum, reads === "summaries");
    },
  );
  const first = () => props.links[0]!;
  const label = () => {
    if (props.links.length > 1) return `${props.links.length} linked issues`;
    const held = state();
    return `Issue ${first().displayKey}: ${first().title}${held === null ? "" : `, ${held.name}`}`;
  };
  const card = hoverCard(IssueCard, props);
  return (
    <button
      type="button"
      class={`${LINK_BADGE} max-w-max min-w-0 shrink grow basis-[4.875rem]`}
      aria-label={label()}
      data-tip=""
      data-tip-side="right"
      data-tip-align="start"
      data-tip-offset="0"
      data-tip-hoverable
      ref={(element) => {
        badge = element;
        card(element);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        props.onOpenList();
      }}
    >
      <span class={`contents text-xs font-normal tabular-nums ${issueStateLook(state()).Tone}`}>
        <Dynamic
          component={issueStateLook(state()).Icon}
          aria-hidden="true"
          class="size-3 shrink-0"
        />
        <span class="truncate">
          {props.links.length === 1
            ? first().displayKey.replace(/^#/, "")
            : `+${props.links.length}`}
        </span>
      </span>
    </button>
  );
}

/** A sidebar row's linked issues: the one's key, or how many, coloured by an open one's state. */
export function ThreadIssueBadge(props: IThreadIssues) {
  return (
    <Show when={props.links.map(issueLinkKey).join("\n")} keyed>
      <Badge {...props} />
    </Show>
  );
}
