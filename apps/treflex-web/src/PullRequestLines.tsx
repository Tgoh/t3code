import { openFirstPullRequestListLines } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { createMemo, For, Show } from "solid-js";

import { Layers } from "./icons";
import { copyLinks } from "./LinkedPullRequests";
import { changeRequestTerms, PullRequestIcon, pullRequestLook } from "./pullRequestLook";

// Follows ThreadPullRequestsMiniList in apps/web/src/components/ThreadStatusIndicators.tsx.
const SHOWN = 8;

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

function PullRequestLine(props: { link: ThreadPullRequestLink }) {
  return (
    <li class="flex min-w-0 items-center gap-2">
      <PullRequestIcon look={pullRequestLook(props.link.snapshot)} class="size-3" />
      <span class="shrink-0 font-mono tabular-nums">#{props.link.number}</span>
      <span class="min-w-0 truncate text-foreground/75">
        {props.link.snapshot?.title ?? props.link.repository}
      </span>
    </li>
  );
}

/** The pull requests linked to a thread, open ones first, with each stack boxed together. */
export function PullRequestLines(props: { links: ReadonlyArray<ThreadPullRequestLink> }) {
  const listed = createMemo(() => pullRequestStacks(copyLinks(props.links)));
  return (
    <>
      <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
        <For each={listed().Stacks}>
          {(lines) => (
            <Show when={lines.length > 1} fallback={<PullRequestLine link={lines[0]!.link} />}>
              <li class="-mx-1.5 rounded-md px-1.5 py-1 outline outline-border/60">
                <div class="flex min-w-0 items-center gap-2">
                  <Layers class="size-3 shrink-0" />
                  <span class="shrink-0 text-foreground">Stack</span>
                  <span class="min-w-0 truncate">{stackLabel(lines)}</span>
                </div>
                <ul class="m-0 mt-1.5 flex list-none flex-col gap-1.5 p-0">
                  <For each={lines}>{(line) => <PullRequestLine link={line.link} />}</For>
                </ul>
              </li>
            </Show>
          )}
        </For>
      </ul>
      <Show when={listed().Hidden > 0}>
        <div class="pt-1">+{listed().Hidden} more</div>
      </Show>
    </>
  );
}
