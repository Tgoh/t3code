// Follows apps/web/src/components/usage/UsageShareBar.tsx.
import type { JSX } from "@solidjs/web";
import { formatPercent, formatUsd } from "@t3tools/shared/usageFormat";
import { For, Show } from "solid-js";

import type { IShareSegment } from "./usageChart";

export function ShareBar(props: {
  label: string;
  segments: IShareSegment[];
  format: (value: number) => string;
  aside?: JSX.Element;
}) {
  const visible = () => props.segments.filter((segment) => segment.Value > 0);
  const total = () => visible().reduce((sum, segment) => sum + segment.Value, 0);
  return (
    <Show when={total() > 0}>
      <div class="flex min-w-0 flex-col gap-2.5">
        <div class="flex items-baseline justify-between gap-3">
          <h3 class="m-0 flex items-center gap-2 text-[0.875rem] font-medium">{props.label}</h3>
          {props.aside}
        </div>
        <div class="flex h-2 gap-0.5" aria-hidden="true">
          <For each={visible()}>
            {(segment) => (
              <span
                class="h-full min-w-1 rounded-xs first:rounded-l-full last:rounded-r-full"
                // By share, as flex-grow values that sum to under 1 leave part of the track empty.
                style={{
                  flex: `${(segment.Value / total()) * 100} 1 0`,
                  "background-color": segment.Color,
                }}
                data-tip={`${segment.Label} · ${props.format(segment.Value)} · ${formatPercent(segment.Value / total())}`}
              />
            )}
          </For>
        </div>
        <ul
          class="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.75rem] tabular-nums"
          aria-label={props.label}
        >
          <For each={visible()}>
            {(segment) => (
              <li class="flex items-center gap-1.5">
                <span class="size-2 rounded-xs" style={{ "background-color": segment.Color }} />
                <span class="text-muted-foreground">{segment.Label}</span>
                <span>{props.format(segment.Value)}</span>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  );
}

export function SpeedPremium(props: { premiumUsd: number }) {
  return (
    <span class="text-xs text-muted-foreground">
      Premium <span class="text-foreground tabular-nums">{formatUsd(props.premiumUsd)}</span>
    </span>
  );
}
