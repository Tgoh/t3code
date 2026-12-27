import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { openFirstPullRequestListLines } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { createMemo, For, Match, Show, Switch } from "solid-js";

import {
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Layers,
} from "./icons";

// Follows ThreadPullRequestsMiniList in apps/web/src/components/ThreadStatusIndicators.tsx and
// PULL_REQUEST_STATE_PRESENTATION in apps/web/src/components/pullRequest/pullRequestIcons.tsx.
const SHOWN = 8;

type ILine = ReturnType<typeof openFirstPullRequestListLines>[number];
type ILook = "unknown" | "open" | "draft" | "closed" | "merged";

const TONE: Record<ILook, string> = {
  unknown: "text-muted-foreground",
  open: "text-emerald-600 dark:text-emerald-300/90",
  draft: "text-zinc-500 dark:text-zinc-400/80",
  closed: "text-red-600 dark:text-red-300/90",
  merged: "text-violet-600 dark:text-violet-300/90",
};

export const pullRequestLook = (
  held: { state: "open" | "closed" | "merged"; isDraft?: boolean | undefined } | null,
): ILook => {
  if (held === null) return "unknown";
  return held.state === "open" && held.isDraft ? "draft" : held.state;
};

export function PullRequestIcon(props: { look: ILook }) {
  return (
    <Switch fallback={<GitPullRequestArrow />}>
      <Match when={props.look === "draft"}>
        <GitPullRequestDraft />
      </Match>
      <Match when={props.look === "closed"}>
        <GitPullRequestClosed />
      </Match>
      <Match when={props.look === "merged"}>
        <GitMerge />
      </Match>
    </Switch>
  );
}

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

const stackLabel = (lines: ILine[]) => {
  const { changeRequest } =
    sourceControlClients.findByChangeRequestUrl(lines[0]!.link.url) ??
    sourceControlClients.get(undefined);
  return `${lines.length} ${changeRequest.plural}`;
};

export function PullRequestLine(props: { link: ThreadPullRequestLink }) {
  const look = () => pullRequestLook(props.link.snapshot);
  return (
    <li class="flex min-w-0 items-center gap-2">
      <span class={`flex shrink-0 [&_svg]:size-3 ${TONE[look()]}`}>
        <PullRequestIcon look={look()} />
      </span>
      <span class="shrink-0 font-mono tabular-nums">#{props.link.number}</span>
      <span class="min-w-0 truncate text-foreground/75">
        {props.link.snapshot?.title ?? props.link.repository}
      </span>
    </li>
  );
}

/** The pull requests linked to a thread, open ones first, with each stack boxed together. */
export function PullRequestLines(props: { links: ReadonlyArray<ThreadPullRequestLink> }) {
  const listed = createMemo(() => pullRequestStacks(props.links));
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
