import { openFirstPullRequestListLines } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { createMemo, For, Show } from "solid-js";

import { Layers } from "./icons";
import { copyLinks } from "./LinkedPullRequests";
import { changeRequestTerms, PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import { Button } from "./ui/Button";

// Follows ThreadPullRequestsMiniList in apps/web/src/components/ThreadStatusIndicators.tsx.
const SHOWN = 8;

/** The card a sidebar badge lists its links in. */
export const LINK_CARD = "-mx-1 w-77.5 max-w-[calc(100vw-3rem)]";

type ILine = ReturnType<typeof openFirstPullRequestListLines>[number];

/** Runs of lines from one stack, in the order they're listed. */
export function pullRequestStacks(links: ReadonlyArray<ThreadPullRequestLink>) {
  const lines = openFirstPullRequestListLines(links);
  const stacks: ILine[][] = [];
  for (const line of lines.slice(0, SHOWN)) {
    const last = stacks.at(-1);
    if (last?.[0]?.chainKey === line.chainKey) last.push(line);
    else stacks.push([line]);
  }
  return { Stacks: stacks, Hidden: Math.max(0, lines.length - SHOWN) };
}

const stackLabel = (lines: ILine[]) =>
  `${lines.length} ${changeRequestTerms(lines[0]!.link.url).plural}`;

interface IOpens {
  Link: (event: MouseEvent, url: string) => void;
  List: () => void;
}

function PullRequestLine(props: { link: ThreadPullRequestLink; opens: IOpens | undefined }) {
  const line = () => (
    <>
      <PullRequestIcon look={pullRequestLook(props.link.snapshot)} class="size-3" />
      <span class="shrink-0 font-mono tabular-nums">#{props.link.number}</span>
      <span class="min-w-0 truncate text-foreground/75">
        {props.link.snapshot?.title ?? props.link.repository}
      </span>
    </>
  );
  return (
    <li class="min-w-0">
      <Show
        when={props.opens}
        fallback={<div class="flex min-w-0 items-center gap-2">{line()}</div>}
      >
        {(opens) => (
          <a
            href={props.link.url}
            target="_blank"
            rel="noopener noreferrer"
            class="flex min-w-0 items-center gap-2 rounded-sm px-1 py-1 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            onClick={(event) => opens().Link(event, props.link.url)}
          >
            {line()}
          </a>
        )}
      </Show>
    </li>
  );
}

/**
 * The pull requests linked to a thread, open ones first, with each stack boxed together. With
 * `opens`, each is a link, and the count of those left out opens the full list.
 */
export function PullRequestLines(props: {
  links: ReadonlyArray<ThreadPullRequestLink>;
  opens?: IOpens;
}) {
  const listed = createMemo(() => pullRequestStacks(copyLinks(props.links)));
  const linked = () => props.opens !== undefined;
  const list = () => `m-0 flex list-none flex-col p-0 ${linked() ? "gap-1" : "gap-1.5"}`;
  return (
    <div class={linked() ? LINK_CARD : "contents"}>
      <ul class={list()}>
        <For each={listed().Stacks}>
          {(lines) => (
            <Show
              when={lines.length > 1}
              fallback={<PullRequestLine link={lines[0]!.link} opens={props.opens} />}
            >
              <li
                class={`rounded-md outline outline-border/60 ${linked() ? "py-0.5" : "-mx-1.5 px-1.5 py-1"}`}
              >
                <div
                  class={`flex min-w-0 items-center gap-2 text-muted-foreground ${linked() ? "px-1" : ""}`}
                >
                  <Layers class="size-3 shrink-0" />
                  <span class="shrink-0 text-foreground">Stack</span>
                  <span class="min-w-0 truncate">{stackLabel(lines)}</span>
                </div>
                <ul class={`${list()} ${linked() ? "mt-1" : "mt-1.5"}`}>
                  <For each={lines}>
                    {(line) => <PullRequestLine link={line.link} opens={props.opens} />}
                  </For>
                </ul>
              </li>
            </Show>
          )}
        </For>
      </ul>
      <Show when={listed().Hidden > 0}>
        <Show when={linked()} fallback={<div class="pt-1">+{listed().Hidden} more</div>}>
          <Button variant="ghost-muted" size="xs" onClick={() => props.opens?.List()}>
            +{listed().Hidden} more in Linked items
          </Button>
        </Show>
      </Show>
    </div>
  );
}
