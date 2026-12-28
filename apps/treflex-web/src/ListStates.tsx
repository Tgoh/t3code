// Follows PullRequestListGhost in PullRequestGhosts.tsx and PullRequestsUnavailableState.tsx in
// apps/web/src/components/pullRequest, which the Issues page shares.
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import { Button } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";
import { RefreshIcon } from "./ui/RefreshIcon";

const GHOSTS = [
  ["w-3/5", "w-2/5"],
  ["w-2/5", "w-1/3"],
  ["w-1/2", "w-2/5"],
  ["w-2/3", "w-1/4"],
  ["w-2/5", "w-1/3"],
  ["w-3/5", "w-2/5"],
  ["w-1/2", "w-1/3"],
] as const;

const Bar = (props: { class: string }) => (
  <span aria-hidden="true" class={`block rounded bg-muted-foreground/15 ${props.class}`} />
);

/** Stands in for a list's rows while they're read, up to seven of them. */
export const ListGhost = (props: {
  /** Read out in place of a `caption`. */
  label: string;
  rows?: number;
  caption?: string;
}) => (
  <div role="status" aria-label={props.caption ?? props.label} class="space-y-0.5">
    <Show when={props.caption}>
      <p class="px-3 pb-1 text-xs font-medium text-muted-foreground">{props.caption}</p>
    </Show>
    <div class="motion-safe:animate-skeleton space-y-0.5">
      <For each={GHOSTS.slice(0, props.rows ?? GHOSTS.length)}>
        {([title, meta]) => (
          <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-3 py-2.5">
            <span aria-hidden="true" class="size-4 rounded-full bg-muted-foreground/15" />
            <div class="min-w-0 space-y-1.5">
              <Bar class={`h-4 ${title}`} />
              <Bar class={`h-3.5 ${meta}`} />
            </div>
            <div class="flex flex-col items-end gap-1.5">
              <Bar class="h-3 w-12" />
              <Bar class="h-3 w-16" />
            </div>
          </div>
        )}
      </For>
    </div>
  </div>
);

/** Why a list couldn't be read. */
export const ListUnavailable = (props: {
  icon: JSX.Element;
  title: string;
  error: string;
  refreshing: boolean;
  /** Set when reading again could help. */
  onRetry: (() => void) | null;
  /** Set when the settings can put it right. */
  onSettings: (() => void) | null;
}) => (
  <Empty class="min-h-0">
    <EmptyMedia variant="icon">{props.icon}</EmptyMedia>
    <EmptyHeader>
      <EmptyTitle>{props.title}</EmptyTitle>
      <EmptyDescription>{props.error}</EmptyDescription>
    </EmptyHeader>
    <Show when={props.onSettings || props.onRetry}>
      <div class="flex flex-wrap justify-center gap-2">
        <Show when={props.onSettings}>
          <Button size="sm" variant="outline" onClick={() => props.onSettings?.()}>
            Open settings
          </Button>
        </Show>
        <Show when={props.onRetry}>
          <Button
            size="sm"
            variant="outline"
            disabled={props.refreshing}
            onClick={() => props.onRetry?.()}
          >
            <RefreshIcon size="sm" refreshing={props.refreshing} />
            Retry
          </Button>
        </Show>
      </div>
    </Show>
  </Empty>
);
