// Follows apps/web/src/components/usage/UsageProviderChart.tsx.
import type { UsageProviderKind } from "@t3tools/contracts";
import {
  enumerateDays,
  enumerateHourStarts,
  formatDayShort,
  formatHourShort,
  formatRelativeHourShort,
  formatTokens,
  formatUsd,
} from "@t3tools/shared/usageFormat";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { ChartNoAxesColumn } from "./icons";
import type { IWireUsageInput } from "./Infrastructure/settings";
import { timestampFormat } from "./Settings";
import { usesHour12 } from "./timestamps";
import { cleanupRef } from "./ui/cleanupRef";
import { type IPoint, niceScale, smoothPath, tooltipCorner } from "./usageChart";
import { figureClass, metricField, PROVIDERS } from "./usageProviders";

const CHART_WIDTH = 960;
const CHART_HEIGHT = 260;
const CHART_TOP = 8;
const CHART_TICKS = 4;
const PLACEHOLDER_TICKS = Array.from({ length: CHART_TICKS + 1 }, (_, index) => index);

type IRow = MergedUsage["daily"][number];

interface ISlot {
  Slot: string;
  Row: IRow | undefined;
}

export function UsageChart(props: {
  usage: MergedUsage;
  providers: readonly UsageProviderKind[];
  isLoading: (provider: UsageProviderKind) => boolean;
  emptyText: string;
  metric: "cost" | "tokens";
  input: IWireUsageInput;
}) {
  const timeFormat = useSelect(timestampFormat, useProvider(Environment));
  const field = () => metricField(props.metric);
  const hourly = () => props.input.resolution === "hour";
  const points = createMemo((): ISlot[] => {
    const slots = hourly()
      ? enumerateHourStarts(props.input.sinceTime ?? "", props.input.untilTime ?? "")
      : enumerateDays(props.input.sinceDay, props.input.untilDay);
    const rows = new Map<string, IRow>(
      hourly()
        ? props.usage.hourly.map((row) => [row.hourStart, row])
        : props.usage.daily.map((row) => [row.day, row]),
    );
    return slots.map((slot) => ({ Slot: slot, Row: rows.get(slot) }));
  });
  const valueOf = (row: IRow | undefined, provider: UsageProviderKind) =>
    row?.byProvider.get(provider)?.[field()] ?? 0;
  const scale = createMemo(() => {
    const peak = Math.max(
      0,
      ...points().flatMap((point) =>
        props.providers.map((provider) => valueOf(point.Row, provider)),
      ),
    );
    return peak === 0 && props.providers.some(props.isLoading)
      ? { Max: CHART_TICKS, Ticks: PLACEHOLDER_TICKS, Labeled: false }
      : { ...niceScale(peak, CHART_TICKS), Labeled: true };
  });
  const x = (index: number) =>
    points().length < 2 ? 0 : (index * CHART_WIDTH) / (points().length - 1);
  const y = (value: number) =>
    scale().Max === 0
      ? CHART_HEIGHT
      : CHART_HEIGHT - (value / scale().Max) * (CHART_HEIGHT - CHART_TOP);
  const line = (provider: UsageProviderKind) =>
    smoothPath(
      points().map((point, index) => ({ X: x(index), Y: y(valueOf(point.Row, provider)) })),
    );
  const format = (value: number) =>
    props.metric === "tokens" ? formatTokens(value) : formatUsd(value);
  const label = (slot: string) =>
    hourly()
      ? formatHourShort(slot, props.input.timeZone, usesHour12(timeFormat()))
      : formatDayShort(slot);
  const fullLabel = (slot: string) =>
    hourly() && props.input.untilTime !== undefined
      ? formatRelativeHourShort(
          slot,
          props.input.untilTime,
          props.input.timeZone,
          usesHour12(timeFormat()),
        )
      : label(slot);
  const ticks = () => {
    const count = points().length;
    if (count === 0) return [];
    return [...new Set([0, Math.floor(count / 2), count - 1])];
  };

  // The pointer's place along the plot, so a new period finds its own slot under a still pointer.
  const [along, setAlong] = createSignal<number | null>(null);
  const hovered = createMemo((): { Index: number; Point: ISlot } | null => {
    const at = along();
    if (at === null) return null;
    const index = Math.round(at * (points().length - 1));
    const point = points()[index];
    return point === undefined ? null : { Index: index, Point: point };
  });
  let plot: HTMLDivElement | undefined;
  let tooltip: HTMLDivElement | undefined;
  let pointer: IPoint | null = null;
  const placeTooltip = () => {
    if (plot === undefined || tooltip === undefined || pointer === null) return;
    const corner = tooltipCorner(
      pointer,
      { X: tooltip.offsetWidth, Y: tooltip.offsetHeight },
      { X: plot.clientWidth, Y: plot.clientHeight },
    );
    tooltip.style.left = `${corner.X}px`;
    tooltip.style.top = `${corner.Y}px`;
  };
  const onMouseMove = (event: MouseEvent) => {
    if (plot === undefined) return;
    const bounds = plot.getBoundingClientRect();
    if (bounds.width === 0) return;
    pointer = {
      X: Math.min(bounds.width, Math.max(0, event.clientX - bounds.left)),
      Y: Math.min(bounds.height, Math.max(0, event.clientY - bounds.top)),
    };
    placeTooltip();
    setAlong(pointer.X / bounds.width);
  };

  return (
    <Show
      when={props.providers.length > 0}
      fallback={
        <div class="flex h-[260px] flex-col items-center justify-center gap-2 text-[0.8125rem] text-muted-foreground">
          <ChartNoAxesColumn />
          {props.emptyText}
        </div>
      }
    >
      <div class="flex h-56 gap-2">
        <div class="relative w-14 flex-none" aria-hidden="true">
          <For each={scale().Ticks}>
            {(tick) => (
              <span
                class="absolute right-0 -translate-y-1/2 text-[0.625rem] text-muted-foreground tabular-nums"
                style={{ top: `${(y(tick) / CHART_HEIGHT) * 100}%` }}
              >
                {!scale().Labeled ? "" : tick === 0 ? "0" : format(tick)}
              </span>
            )}
          </For>
        </div>
        <div
          ref={(element) => (plot = element)}
          class="relative h-full min-w-0 flex-1"
          onMouseMove={onMouseMove}
          onMouseLeave={() => {
            pointer = null;
            setAlong(null);
          }}
        >
          <svg
            class="block size-full overflow-visible"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <For each={scale().Ticks}>
              {(tick) => (
                <line
                  class="stroke-border stroke-1"
                  x1={0}
                  x2={CHART_WIDTH}
                  y1={y(tick)}
                  y2={y(tick)}
                  vector-effect="non-scaling-stroke"
                />
              )}
            </For>
            <For each={props.providers}>
              {(provider) => (
                <path
                  d={`${line(provider)} L${CHART_WIDTH},${CHART_HEIGHT} L0,${CHART_HEIGHT} Z`}
                  class={figureClass(props.isLoading(provider))}
                  fill={PROVIDERS[provider].Color}
                  fill-opacity="0.12"
                />
              )}
            </For>
            <For each={props.providers}>
              {(provider) => (
                <path
                  d={line(provider)}
                  class={figureClass(props.isLoading(provider))}
                  fill="none"
                  stroke={PROVIDERS[provider].Color}
                  stroke-width="2"
                  vector-effect="non-scaling-stroke"
                />
              )}
            </For>
            <Show when={hovered()}>
              {(slot) => (
                <line
                  class="stroke-muted-foreground stroke-1"
                  x1={x(slot().Index)}
                  x2={x(slot().Index)}
                  y1={CHART_TOP}
                  y2={CHART_HEIGHT}
                  vector-effect="non-scaling-stroke"
                />
              )}
            </Show>
          </svg>
          <Show when={hovered()}>
            {(slot) => {
              const partial = () => props.providers.some(props.isLoading);
              const ink = (loading: boolean) =>
                `tabular-nums ${loading ? "text-muted-foreground" : "text-foreground"}`;
              const track = cleanupRef((element: HTMLDivElement) => {
                tooltip = element;
                const observer = new ResizeObserver(placeTooltip);
                observer.observe(element);
                if (plot !== undefined) observer.observe(plot);
                return () => {
                  observer.disconnect();
                  if (tooltip === element) tooltip = undefined;
                };
              });
              return (
                <div
                  ref={track}
                  data-slot="usage-chart-tooltip"
                  class="surface-glass pointer-events-none absolute z-10 min-w-36 max-w-full rounded-xl border border-border/50 px-2.5 py-2 text-xs shadow-lg"
                >
                  <div class="mb-1 text-muted-foreground">{fullLabel(slot().Point.Slot)}</div>
                  <For each={props.providers}>
                    {(provider) => (
                      <div class="flex items-center justify-between gap-3">
                        <span class="flex items-center gap-1.5 text-muted-foreground">
                          <ProviderIcon driver={PROVIDERS[provider].Driver} size={12} />
                          {PROVIDERS[provider].Label}
                        </span>
                        <span class={ink(props.isLoading(provider))}>
                          {format(valueOf(slot().Point.Row, provider))}
                        </span>
                      </div>
                    )}
                  </For>
                  <div class="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1">
                    <span class="text-muted-foreground">Total</span>
                    <span class={ink(partial())}>{format(slot().Point.Row?.[field()] ?? 0)}</span>
                  </div>
                </div>
              );
            }}
          </Show>
        </div>
      </div>
      <div
        class="flex justify-between pl-16 text-[0.625rem] text-muted-foreground uppercase"
        aria-hidden="true"
      >
        <For each={ticks()}>{(index) => <span>{label(points()[index]?.Slot ?? "")}</span>}</For>
      </div>
      {/* On a wrapper, as Firefox doesn't clip a table's caption by the table's own box. */}
      <div class="sr-only">
        <table>
          <caption>
            {`${hourly() ? "Hourly" : "Daily"} ${props.metric === "tokens" ? "processed tokens" : "cost"} by provider`}
          </caption>
          <thead>
            <tr>
              <th scope="col">{hourly() ? "Hour" : "Day"}</th>
              <For each={props.providers}>
                {(provider) => <th scope="col">{PROVIDERS[provider].Label}</th>}
              </For>
              <Show when={props.providers.length > 1}>
                <th scope="col">Total</th>
              </Show>
            </tr>
          </thead>
          <tbody>
            <For each={points()}>
              {(point) => (
                <tr>
                  <th scope="row">{fullLabel(point.Slot)}</th>
                  <For each={props.providers}>
                    {(provider) => <td>{format(valueOf(point.Row, provider))}</td>}
                  </For>
                  <Show when={props.providers.length > 1}>
                    <td>{format(point.Row?.[field()] ?? 0)}</td>
                  </Show>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  );
}
