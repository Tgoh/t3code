import {
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestBadge,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { createMemo, Show } from "solid-js";

import { Layers } from "./icons";
import { copyLinks } from "./LinkedPullRequests";
import { PullRequestLines } from "./PullRequestLines";
import { useOpenRowPullRequest } from "./pullRequestLinks";
import {
  changeRequestTerms,
  type IPullRequestLook,
  lookLabel,
  lookTone,
  PullRequestGlyph,
  pullRequestLook,
} from "./pullRequestLook";
import { hoverCard } from "./ui/Tooltip";

export interface IPullRequestBadge {
  Look: IPullRequestLook;
  Stacked: boolean;
  Text: string;
  Label: string;
  /** The one pull request the badge stands for, or null when it opens their list. */
  Url: string | null;
}

// Follows resolveThreadPullRequestBadgePresentation in
// apps/web/src/components/ThreadStatusIndicators.tsx.
export function pullRequestBadge(
  links: ReadonlyArray<ThreadPullRequestLink>,
): IPullRequestBadge | null {
  const badge = resolveThreadPullRequestBadge(links);
  const current = resolveThreadCurrentPullRequestLink(links);
  if (badge === null || current === null) return null;
  const terms = changeRequestTerms(current.url);
  const overall = lookLabel(badge.state).toLowerCase();
  if (badge.kind === "stack") {
    return {
      Look: badge.state,
      Stacked: true,
      Text: String(badge.layers),
      Label: `Stack of ${badge.layers} ${terms.plural}, ${overall}`,
      Url: null,
    };
  }
  const look = pullRequestLook(current.snapshot);
  const name = `${terms.shortLabel} #${current.number}`;
  const label =
    current.snapshot === null
      ? `${name}, status pending`
      : `${name} - ${lookLabel(look)}: ${current.snapshot.title}`;
  if (badge.others > 0) {
    return {
      Look: badge.state,
      Stacked: false,
      Text: `+${badge.others + 1}`,
      Label: `${label}, and ${badge.others} more linked; overall ${overall}`,
      Url: null,
    };
  }
  return {
    Look: look,
    Stacked: false,
    Text: String(current.number),
    Label: label,
    Url: current.url,
  };
}

export const LINK_BADGE =
  "inline-flex h-5 cursor-pointer items-center gap-0.5 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";

/** A sidebar row's linked pull requests: a link to the only one, or a button that lists them. */
export function ThreadPullRequestBadge(props: {
  links: ReadonlyArray<ThreadPullRequestLink>;
  threadId: string;
  onOpenList: () => void;
  onSelect: () => void;
}) {
  const badge = createMemo(() => pullRequestBadge(copyLinks(props.links)));
  const openLink = useOpenRowPullRequest(
    () => props.threadId,
    () => props.onSelect(),
  );
  const card = {
    get links() {
      return props.links;
    },
    opens: { Link: openLink, List: () => props.onOpenList() },
  };
  const stay = (event: Event) => event.stopPropagation();
  const face = (held: IPullRequestBadge) => (
    <span class={`contents text-xs font-normal tabular-nums ${lookTone(held.Look)}`}>
      <Show
        when={held.Stacked}
        fallback={<PullRequestGlyph look={held.Look} class="size-3 shrink-0" />}
      >
        <Layers class="size-3 shrink-0" />
      </Show>
      <span class="max-w-16 truncate">{held.Text}</span>
    </span>
  );
  return (
    <Show when={badge()}>
      {(held) => (
        <Show
          when={held().Url}
          fallback={
            <button
              type="button"
              class={`${LINK_BADGE} shrink-0`}
              aria-label={held().Label}
              data-tip=""
              data-tip-side="right"
              data-tip-align="start"
              data-tip-offset="0"
              data-tip-hoverable
              ref={hoverCard(PullRequestLines, card)}
              onPointerDown={stay}
              onClick={(event) => {
                event.stopPropagation();
                props.onOpenList();
              }}
            >
              {face(held())}
            </button>
          }
        >
          {(url) => (
            <a
              class={`${LINK_BADGE} shrink-0`}
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={held().Label}
              data-tip=""
              data-tip-side="right"
              data-tip-align="start"
              data-tip-offset="0"
              data-tip-hoverable
              ref={hoverCard(PullRequestLines, card)}
              onPointerDown={stay}
              onClick={(event) => openLink(event, url())}
            >
              {face(held())}
            </a>
          )}
        </Show>
      )}
    </Show>
  );
}
