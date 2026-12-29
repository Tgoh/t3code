// Follows apps/web/src/components/PageEmptyState.tsx.
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { EmptyMedia } from "./ui/Empty";

export function PageEmptyState(props: {
  icon: JSX.Element;
  title: string;
  description: string;
  class?: string;
  children?: JSX.Element;
}) {
  return (
    <div
      class={`mx-auto flex w-full max-w-150 flex-col items-center gap-7 text-center [&_[data-slot=empty-media]]:mb-0 ${props.class ?? ""}`}
    >
      <EmptyMedia variant="icon">{props.icon}</EmptyMedia>
      <div class="flex max-w-120 flex-col gap-1.5">
        <h2 class="text-sm font-semibold text-foreground">{props.title}</h2>
        <p class="text-balance text-sm text-muted-foreground">{props.description}</p>
      </div>
      {props.children}
    </div>
  );
}

/** Equal hint tiles in a row under an empty state. */
export function PageEmptyTiles(props: { title?: string; class?: string; children: JSX.Element }) {
  return (
    <div class={`flex w-full flex-col gap-2 text-left ${props.class ?? ""}`}>
      <Show when={props.title}>
        <h3 class="flex min-h-7 items-center text-sm font-normal text-muted-foreground">
          {props.title}
        </h3>
      </Show>
      <div class="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">{props.children}</div>
    </div>
  );
}

/** `aside` sits at the tile's top right, and `action` pins to its bottom. */
export function PageEmptyTile(props: {
  icon: JSX.Element;
  title: string;
  description: string;
  aside?: JSX.Element;
  action?: JSX.Element;
}) {
  return (
    <div class="flex min-w-0 flex-col gap-1 rounded-xl border border-border/60 bg-card/40 p-3 shadow-xs/5">
      <Show
        when={props.aside}
        fallback={
          <span class="flex items-center gap-2 text-sm text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
            {props.icon}
            {props.title}
          </span>
        }
      >
        <span class="mb-1 flex items-center justify-between gap-2 text-muted-foreground [&>svg]:size-3.5 [&>svg]:shrink-0">
          {props.icon}
          {props.aside}
        </span>
        <span class="text-sm text-foreground">{props.title}</span>
      </Show>
      <span class="text-xs text-muted-foreground">{props.description}</span>
      <Show when={props.action}>
        {/* A ghost button inside starts on the text edge. */}
        <div class="mt-auto -ml-2 flex pt-2">{props.action}</div>
      </Show>
    </div>
  );
}
