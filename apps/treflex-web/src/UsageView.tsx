import { updatingProvidersLabel } from "@t3tools/client-runtime/state/usage-progress";
import {
  EnvironmentId,
  USAGE_CONTRACT_VERSION,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatDayShort,
  formatHourShort,
  formatPercent,
  formatTokens,
  formatUsd,
  usageSourceMessages,
} from "@t3tools/shared/usageFormat";
import {
  displayLimitWindows,
  type LimitPace,
  type LimitPoolWindow,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { collectLimitNotices, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import {
  type DailyTotals,
  type HourlyTotals,
  isModelCostUnknown,
  type MergedUsage,
  mergeUsage,
} from "@t3tools/shared/usageMerge";
import { useInFlight, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import { createMemo, createSignal, For, Show } from "solid-js";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { ChartNoAxesColumn, TriangleAlert, X } from "./icons";
import type { IWireUsageInput } from "./Infrastructure/settings";
import {
  type ILimitInstance,
  type ILimitSources,
  instanceLimitPools,
  limitPresentations,
  limitShare,
  usedOrLeft,
} from "./limits";
import UsagePage, {
  type IUsageLoading,
  usageLoading,
  type IUsageMetric,
  type IUsagePage,
  METRICS as USAGE_METRICS,
  RefreshingUsage,
  usageDays,
  usageMetric,
  WINDOW_DAYS,
  refreshUsage,
} from "./UsagePage";
import { SidebarToggle } from "./Sidebar";
import { UsageAccessQuestion } from "./UsageAccess";
import { clockNow } from "./timestamps";
import { Alert, AlertTitle } from "./ui/Alert";
import { Button } from "./ui/Button";
import { BREADCRUMB, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { RefreshIcon } from "./ui/RefreshIcon";
import { ScrollArea } from "./ui/ScrollArea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Skeleton } from "./ui/Skeleton";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";
import {
  costTypeSegments,
  type IShareSegment,
  niceScale,
  smoothPath,
  speedCostSegments,
  tokenTypeSegments,
} from "./usageChart";
import { minute } from "./Infrastructure/clock";
import { openView, usageAccessRequests } from "./Settings";
import { setPreferences } from "./Preferences";

const loading = "m-0 px-4 text-[13px] text-muted-foreground";
const HEADING = "m-0 flex items-center gap-2 text-[14px] font-medium";
const TOTAL_TERM = "text-[12px] text-muted-foreground";
const TOTAL_VALUE = "mx-0 mt-0.5 mb-0 text-[18px] font-semibold tabular-nums";
const TABLE = "w-full border-collapse text-[14px]";
const HEAD_CELL =
  "border-b border-border py-2 pr-0 text-[12px] font-normal text-muted-foreground last:pr-2";
const HEAD_FIGURE = `${HEAD_CELL} pl-6 text-right`;
const HEAD_LEFT = `${HEAD_CELL} pl-2 text-left`;
const CELL = "border-b border-border/50 py-2.5 pr-0 tabular-nums last:pr-2";
const FIGURE = `${CELL} pl-6 text-right whitespace-nowrap text-muted-foreground`;
const STRONG_FIGURE = `${CELL} pl-6 text-right whitespace-nowrap text-foreground`;
const EMPTY_CELL = `${CELL} pl-6 text-center whitespace-nowrap text-muted-foreground`;
const READ_FAILED = "This environment could not report usage.";
const NO_ACTIVITY = "No activity in this window.";

const figureClass = (loading: boolean) =>
  loading ? "transition-opacity opacity-40 delay-150" : "transition-opacity";

const METRIC_LABELS: Record<IUsageMetric, string> = {
  cost: "Cost",
  tokens: "Tokens",
  limits: "Limits",
};
const METRICS = USAGE_METRICS.map((metric) => ({ Value: metric, Label: METRIC_LABELS[metric] }));
const WINDOWS = WINDOW_DAYS.map((days) => ({
  Days: days,
  Label: days === 1 ? "Past 24h" : `${days} days`,
}));
const PROVIDERS: Record<UsageProviderKind, { Label: string; Color: string; Driver: string }> = {
  codex: { Label: "Codex", Color: "var(--foreground)", Driver: "codex" },
  claude: { Label: "Claude Code", Color: "#d97757", Driver: "claudeAgent" },
  grok: {
    Label: "Grok Build",
    Color: "color-mix(in oklab, var(--foreground) 72%, var(--background))",
    Driver: "grok",
  },
  cursor: { Label: "Cursor", Color: "#8b8b8b", Driver: "cursor" },
  opencode: { Label: "OpenCode", Color: "#5b9bbd", Driver: "opencode" },
  antigravity: { Label: "Antigravity", Color: "#8c7bd1", Driver: "antigravity" },
  pi: { Label: "Pi", Color: "#4d9f8a", Driver: "pi" },
  muse: { Label: "Muse Code", Color: "#0866ff", Driver: "muse" },
};
const PROVIDER_ORDER = Object.keys(PROVIDERS) as UsageProviderKind[];
const PACE: Record<LimitPace, string> = {
  ahead: "Ahead of pace: spending faster than the window elapses",
  on: "On pace with the window",
  under: "Under pace: headroom left for the rest of the window",
};
const PACE_COLOR: Record<LimitPace, string> = {
  ahead: "bg-warning",
  on: "bg-muted-foreground",
  under: "bg-success",
};

type IUsageShown = NonNullable<IUsagePage["Usage"]>;

const metricField = (metric: "cost" | "tokens"): "costUsd" | "totalTokens" =>
  metric === "cost" ? "costUsd" : "totalTokens";

const UsageViewBody = () => {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentUsageAccessRequests = useSelect(usageAccessRequests, environment);
  const page = useProvider(UsagePage);
  const pageState = useEntity(page);
  const metric = () => usageMetric(environmentState().Local.Preferences.Usage.Metric);
  const days = () => usageDays(environmentState().Local.Preferences.Usage.Days);
  const refreshing = useInFlight(RefreshingUsage, () => pageState());
  const loading = useSelect(usageLoading, page);
  const choose = (nextMetric: IUsageMetric, nextDays: number) =>
    void dispatch(setPreferences, environment, { Usage: { Metric: nextMetric, Days: nextDays } });
  const choosePeriod = (value: string | undefined) => {
    const picked = WINDOWS.find((entry) => String(entry.Days) === value);
    if (picked !== undefined) choose(metric(), picked.Days);
  };
  const chooseMetric = (value: string | undefined) => {
    const picked = METRICS.find((entry) => entry.Value === value);
    if (picked !== undefined) choose(picked.Value, days());
  };
  const merged = createMemo((): { Merged: MergedUsage; Held: IUsageShown } | null => {
    const held = pageState().Usage;
    if (held === null) return null;
    const merged = mergeUsage(
      [
        {
          environmentId: EnvironmentId.make(environmentState().EnvironmentId),
          label: environmentState().Label,
          summary: held.Summary as unknown as UsageSummary,
        },
      ],
      USAGE_CONTRACT_VERSION,
    );
    return { Merged: merged, Held: held };
  });
  const windowLabel = () => {
    const held = pageState().Window?.Input;
    if (held === undefined) return "";
    return held.resolution === "hour"
      ? "Past 24 hours"
      : `${formatDayShort(held.sinceDay)} to ${formatDayShort(held.untilDay)}`;
  };
  return (
    <div class="flex h-full min-h-0 flex-col">
      <PageHeader variant="page" class="@container/usage-header">
        <SidebarToggle />
        <div class={BREADCRUMB}>
          <h1 class={CRUMB_TITLE}>Usage</h1>
          <Show when={metric() !== "limits"}>
            <span class="ms-1.5 hidden min-w-0 truncate text-xs font-normal text-muted-foreground @7xl/usage-header:block">
              {windowLabel()}
            </span>
          </Show>
        </div>
        <div class="flex items-center gap-2">
          <div class="hidden items-center gap-2 @4xl/usage-header:flex">
            <Show when={metric() !== "limits"}>
              <ToggleGroup
                aria-label="Period"
                value={[String(days())]}
                onValueChange={(next) => choosePeriod(next[0])}
              >
                <For each={WINDOWS}>
                  {(entry) => <Toggle value={String(entry.Days)}>{entry.Label}</Toggle>}
                </For>
              </ToggleGroup>
            </Show>
            <ToggleGroup
              aria-label="Metric"
              value={[metric()]}
              onValueChange={(next) => chooseMetric(next[0])}
            >
              <For each={METRICS}>
                {(entry) => <Toggle value={entry.Value}>{entry.Label}</Toggle>}
              </For>
            </ToggleGroup>
          </div>
          <div class="flex items-center gap-1 @4xl/usage-header:hidden">
            <Show when={metric() !== "limits"}>
              <Select value={String(days())} onValueChange={choosePeriod}>
                <SelectTrigger
                  size="compact"
                  variant="ghost"
                  class="w-auto min-w-0"
                  aria-label="Period"
                >
                  <SelectValue>{WINDOWS.find((entry) => entry.Days === days())?.Label}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <For each={WINDOWS}>
                    {(entry) => <SelectItem value={String(entry.Days)}>{entry.Label}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            </Show>
            <Select value={metric()} onValueChange={chooseMetric}>
              <SelectTrigger
                size="compact"
                variant="ghost"
                class="w-auto min-w-0"
                aria-label="Metric"
              >
                <SelectValue>
                  {METRICS.find((entry) => entry.Value === metric())?.Label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <For each={METRICS}>
                  {(entry) => <SelectItem value={entry.Value}>{entry.Label}</SelectItem>}
                </For>
              </SelectPopup>
            </Select>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={metric() === "limits" ? "Refresh limits" : "Refresh usage"}
            data-tip={metric() === "limits" ? "Refresh limits" : "Refresh usage"}
            aria-busy={refreshing() ? "true" : "false"}
            disabled={refreshing()}
            onClick={() => void dispatch(refreshUsage, page, metric() === "limits")}
          >
            <RefreshIcon size="sm" refreshing={refreshing()} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close usage"
            data-tip="Close"
            onClick={() => dispatch(openView, environment, null)}
          >
            <X />
          </Button>
        </div>
      </PageHeader>
      <ScrollArea class="min-h-0 min-w-0 flex-1" overlayScrollbars>
        <div class="mx-auto flex max-w-6xl flex-col gap-8 px-6 pt-6 pb-12">
          <Show
            when={environmentUsageAccessRequests().length === 0}
            fallback={<UsageAccessQuestion requests={environmentUsageAccessRequests()} />}
          >
            <Show
              when={metric() !== "limits"}
              fallback={<UsageLimits config={environmentState().Replica.Config} />}
            >
              <Show when={pageState().Failed}>
                <p class="m-0 text-sm text-muted-foreground" role="alert">
                  {READ_FAILED}
                </p>
              </Show>
              <Show when={merged()} fallback={pageState().Failed ? null : <UsageSkeleton />}>
                {(usage) => (
                  <UsageOverview
                    usage={usage().Merged}
                    metric={metric() === "cost" ? "cost" : "tokens"}
                    input={usage().Held.Input}
                    messages={usageSourceMessages(
                      usage().Held.Summary.sources as unknown as UsageSummary["sources"],
                    )}
                    loading={loading()}
                    failed={pageState().Failed}
                  />
                )}
              </Show>
            </Show>
          </Show>
        </div>
      </ScrollArea>
    </div>
  );
};
export const UsageView = (props: { state: IUsagePage }) => {
  return (
    <UsagePage value={props.state}>
      <UsageViewBody />
    </UsagePage>
  );
};

function UsageSkeleton() {
  return (
    <>
      <section class="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div class="flex flex-col gap-5">
          <div class="flex flex-col gap-1">
            <Skeleton class="h-10 w-36" />
            <Skeleton class="h-4 w-32" />
          </div>
          <For each={PROVIDER_ORDER}>
            {() => (
              <div class="flex flex-col gap-1">
                <div class="flex min-h-5 items-center justify-between gap-4">
                  <span class="flex items-center gap-2">
                    <Skeleton shape="pill" class="size-2 shrink-0" />
                    <Skeleton shape="pill" class="size-4 shrink-0" />
                    <Skeleton class="h-3.5 w-20" />
                  </span>
                  <Skeleton class="h-3.5 w-14" />
                </div>
                <Skeleton class="h-4 w-36" />
              </div>
            )}
          </For>
        </div>

        <div class="flex flex-col gap-3">
          <Skeleton class="h-5 w-24" />
          <div class="flex flex-col gap-1">
            <Skeleton class="ml-16 h-56" />
            <Skeleton class="ml-16 h-4" />
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-medium text-foreground">Totals</h2>
        <div class="grid grid-cols-2 gap-x-6 gap-y-4 py-1 md:grid-cols-5">
          <For
            each={["Processed tokens", "Cached input", "Uncached input", "Output", "Cache savings"]}
          >
            {(label) => (
              <div class="flex flex-col gap-0.5">
                <span class="text-xs text-muted-foreground">{label}</span>
                <Skeleton class="h-6 w-16" />
              </div>
            )}
          </For>
        </div>
      </section>

      <section class="grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <div class="flex flex-col gap-2.5">
          <Skeleton class="h-5 w-28" />
          <Skeleton class="h-2" />
          <Skeleton class="h-4 w-72" />
        </div>
      </section>

      <section class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-sm font-medium text-foreground">Breakdown</h2>
          <Skeleton shape="card" class="h-7 w-28" />
        </div>
        <Skeleton class="h-44" />
      </section>
    </>
  );
}

function UsageOverview(props: {
  usage: MergedUsage;
  metric: "cost" | "tokens";
  input: IWireUsageInput;
  messages: readonly string[];
  loading: IUsageLoading;
  failed: boolean;
}) {
  const field = () => metricField(props.metric);
  const format = (value: number) =>
    props.metric === "cost" ? formatUsd(value) : formatTokens(value);
  const hasData = (provider: UsageProviderKind) =>
    props.usage.providers.some(
      (entry) => entry.provider === provider && (entry.totalTokens > 0 || entry.costUsd > 0),
    );
  const providers = createMemo(() =>
    PROVIDER_ORDER.filter(
      (provider) => hasData(provider) || props.loading.Providers.includes(provider),
    ),
  );
  const providerLoading = (provider: UsageProviderKind) =>
    props.loading.EveryProvider || props.loading.Providers.includes(provider);
  const total = () => figureClass(props.loading.Partial);
  const updating = () => {
    if (props.failed || !props.loading.Partial) return null;
    return props.loading.EveryProvider
      ? "Updating…"
      : updatingProvidersLabel(props.loading.Providers, (provider) => PROVIDERS[provider].Label);
  };
  const ranked = createMemo(() => {
    const value = (provider: UsageProviderKind) =>
      props.usage.providers.find((entry) => entry.provider === provider)?.[field()] ?? 0;
    return providers().toSorted((left, right) => value(right) - value(left));
  });
  const models = createMemo(() =>
    props.metric === "tokens"
      ? props.usage.models.toSorted(
          (left, right) => right.totalTokens - left.totalTokens || right.costUsd - left.costUsd,
        )
      : props.usage.models,
  );
  const peak = () => Math.max(0, ...models().map((model) => model[field()]));
  const hourly = () => props.input.resolution === "hour";
  const [breakdown, setBreakdown] = createSignal<"model" | "time">("model");
  const periods = createMemo((): ReadonlyArray<DailyTotals | HourlyTotals> =>
    (hourly() ? props.usage.hourly : props.usage.daily).toReversed(),
  );
  return (
    <div class="flex flex-col gap-8" aria-busy={updating() === null ? "false" : "true"}>
      <For each={props.messages}>
        {(message) => <p class="mb-4 text-sm text-muted-foreground">{message}</p>}
      </For>
      <section class="grid grid-cols-[minmax(0,18rem)_minmax(0,1fr)] gap-8 max-md:grid-cols-[minmax(0,1fr)]">
        <div class="flex flex-col gap-4">
          <div class="flex items-baseline gap-3">
            <p class={`m-0 text-[36px] leading-[1.1] font-semibold tabular-nums ${total()}`}>
              {props.metric === "cost"
                ? formatUsd(props.usage.costUsd)
                : formatTokens(props.usage.totalTokens)}
            </p>
            <span class="text-[12px] text-muted-foreground" role="status">
              {updating()}
            </span>
          </div>
          <p class="mx-0 mt-1 mb-0 text-[12px] text-muted-foreground">
            <span class={total()}>{formatCount(props.usage.sessions)} sessions</span>
            {props.metric === "cost" ? " · API estimate" : ""}
            <Show when={props.metric === "cost" && props.usage.costQuality.unpricedShare > 0}>
              {` · excludes ${formatPercent(props.usage.costQuality.unpricedShare)} unpriced records`}
            </Show>
          </p>
          <For each={ranked()}>
            {(provider) => {
              const totals = () =>
                props.usage.providers.find((entry) => entry.provider === provider);
              const share = () =>
                props.metric === "cost" ? (totals()?.costShare ?? 0) : (totals()?.tokenShare ?? 0);
              const awaiting = () => providerLoading(provider) && !hasData(provider);
              const figures = () =>
                `${figureClass(providerLoading(provider))}${awaiting() ? " invisible" : ""}`;
              return (
                <div class="flex flex-col gap-0.5">
                  <div class="flex items-center gap-2 text-[14px]">
                    <span
                      class="size-2 shrink-0 rounded-full"
                      style={{ "background-color": PROVIDERS[provider].Color }}
                    />
                    <ProviderIcon driver={PROVIDERS[provider].Driver} size={16} />
                    <span class="min-w-0 truncate">{PROVIDERS[provider].Label}</span>
                    <span
                      class={`flex-1 text-[11px] whitespace-nowrap text-muted-foreground ${figures()}`}
                    >
                      {formatCount(totals()?.sessions ?? 0)}{" "}
                      {totals()?.sessions === 1 ? "session" : "sessions"}
                    </span>
                    <span
                      class={`font-medium tabular-nums ${figureClass(providerLoading(provider))}`}
                    >
                      {awaiting() ? "-" : format(totals()?.[field()] ?? 0)}
                    </span>
                  </div>
                  <p class={`m-0 text-[12px] text-muted-foreground ${figures()}`}>
                    {props.metric === "cost"
                      ? `${formatPercent(share())} of cost · ${formatTokens(totals()?.totalTokens ?? 0)} tokens`
                      : `${formatPercent(share())} of tokens · ${formatUsd(totals()?.costUsd ?? 0)}`}
                  </p>
                </div>
              );
            }}
          </For>
        </div>
        <div class="flex min-w-0 flex-col gap-3">
          <h2 class={HEADING}>
            {props.input.resolution === "hour" ? "Hourly" : "Daily"}{" "}
            {props.metric === "tokens" ? "processed tokens" : "cost"}
          </h2>
          <UsageChart
            usage={props.usage}
            providers={providers()}
            isLoading={providerLoading}
            emptyText={updating() ?? NO_ACTIVITY}
            metric={props.metric}
            input={props.input}
          />
        </div>
      </section>
      <section class="flex flex-col gap-2">
        <h2 class={HEADING}>Totals</h2>
        <dl class="m-0 grid grid-cols-5 gap-x-6 gap-y-4 max-md:grid-cols-2">
          <div>
            <dt class={TOTAL_TERM}>Processed tokens</dt>
            <dd class={`${TOTAL_VALUE} ${total()}`}>{formatTokens(props.usage.totalTokens)}</dd>
          </div>
          <div>
            <dt class={TOTAL_TERM}>Cached input</dt>
            <dd class={`${TOTAL_VALUE} ${total()}`}>
              {formatTokens(props.usage.cachedInputTokens)}
            </dd>
          </div>
          <div>
            <dt class={TOTAL_TERM}>Uncached input</dt>
            <dd class={`${TOTAL_VALUE} ${total()}`}>
              {formatTokens(props.usage.uncachedInputTokens)}
            </dd>
          </div>
          <div>
            <dt class={TOTAL_TERM}>Output</dt>
            <dd class={`${TOTAL_VALUE} ${total()}`}>{formatTokens(props.usage.outputTokens)}</dd>
          </div>
          <div>
            <dt class={TOTAL_TERM}>Cache savings</dt>
            <dd class={`${TOTAL_VALUE} ${total()}`}>
              {formatUsd(props.usage.costQuality.cacheSavingsUsd)}
            </dd>
          </div>
        </dl>
      </section>
      <Show when={props.usage.totalTokens > 0}>
        <section
          class={`grid grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-x-12 gap-y-8 ${total()}`}
        >
          <Show
            when={props.metric === "cost"}
            fallback={
              <ShareBar
                label="Tokens by type"
                segments={tokenTypeSegments(props.usage)}
                format={formatTokens}
              />
            }
          >
            <ShareBar
              label="Cost by type"
              segments={costTypeSegments(props.usage.categoryCost)}
              format={formatUsd}
            />
            <Show when={props.usage.speedCost.fast + props.usage.speedCost.ultrafast > 0}>
              <ShareBar
                label="Cost by speed"
                segments={speedCostSegments(props.usage.speedCost)}
                format={formatUsd}
              />
            </Show>
          </Show>
        </section>
      </Show>
      <section class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class={HEADING}>Breakdown</h2>
          <ToggleGroup
            aria-label="Usage breakdown"
            value={[breakdown()]}
            onValueChange={(next) => {
              const picked = next[0];
              if (picked === "model" || picked === "time") setBreakdown(picked);
            }}
          >
            <Toggle value="model">Model</Toggle>
            <Toggle value="time">{hourly() ? "Hour" : "Day"}</Toggle>
          </ToggleGroup>
        </div>
        <Show when={breakdown() === "time"}>
          <div
            class="overflow-x-auto"
            role="region"
            aria-label="Usage breakdown by time"
            tabindex="0"
          >
            <table class={TABLE}>
              <thead>
                <tr>
                  <th class={HEAD_LEFT}>{hourly() ? "Hour" : "Day"}</th>
                  <For each={providers()}>
                    {(provider) => <th class={HEAD_FIGURE}>{PROVIDERS[provider].Label}</th>}
                  </For>
                  <th class={HEAD_FIGURE}>Total</th>
                  <th class={HEAD_FIGURE}>Tokens</th>
                </tr>
              </thead>
              <tbody>
                <Show
                  when={periods().length > 0}
                  fallback={
                    <tr>
                      <td colspan={providers().length + 3} class={EMPTY_CELL}>
                        {updating() ?? NO_ACTIVITY}
                      </td>
                    </tr>
                  }
                >
                  <For each={periods()}>
                    {(period) => (
                      <tr>
                        <td class={`${CELL} pl-2 text-left whitespace-nowrap text-foreground`}>
                          {"hourStart" in period
                            ? formatHourShort(period.hourStart, props.input.timeZone)
                            : formatDayShort(period.day)}
                        </td>
                        <For each={providers()}>
                          {(provider) => (
                            <td class={`${FIGURE} ${figureClass(providerLoading(provider))}`}>
                              {formatUsd(period.byProvider.get(provider)?.costUsd ?? 0)}
                            </td>
                          )}
                        </For>
                        <td class={`${STRONG_FIGURE} ${total()}`}>{formatUsd(period.costUsd)}</td>
                        <td class={`${FIGURE} ${total()}`}>{formatTokens(period.totalTokens)}</td>
                      </tr>
                    )}
                  </For>
                </Show>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={breakdown() === "model"}>
          <table class={TABLE}>
            <thead>
              <tr>
                <th class={HEAD_LEFT}>#</th>
                <th class={`${HEAD_CELL} w-full pl-3 text-left`}>Model</th>
                <th class={HEAD_FIGURE}>Cost</th>
                <th class={`${HEAD_FIGURE} max-md:hidden`}>Share</th>
                <th class={HEAD_FIGURE}>Tokens</th>
              </tr>
            </thead>
            <tbody>
              <Show
                when={models().length > 0}
                fallback={
                  <tr>
                    <td colspan={5} class={EMPTY_CELL}>
                      {updating() ?? NO_ACTIVITY}
                    </td>
                  </tr>
                }
              >
                <For each={models()}>
                  {(model, index) => {
                    const value = () => model[field()];
                    const share = () =>
                      props.metric === "tokens"
                        ? model.tokenShare
                        : isModelCostUnknown(model)
                          ? null
                          : model.costShare;
                    const figures = () => figureClass(providerLoading(model.provider));
                    return (
                      <tr>
                        <td
                          class={`${CELL} pl-2 text-left text-[12px] whitespace-nowrap text-muted-foreground`}
                        >
                          {index() + 1}
                        </td>
                        <td class={`${CELL} w-full pl-3 text-left text-muted-foreground`}>
                          <span class="flex items-center gap-2 text-foreground">
                            <ProviderIcon driver={PROVIDERS[model.provider].Driver} size={14} />
                            {model.model}
                          </span>
                          <Show when={value() > 0 && peak() > 0}>
                            <span class={`mt-1.5 block h-0.5 max-w-48 ${figures()}`}>
                              <span
                                class="block h-full rounded-full"
                                style={{
                                  width: `max(0.5rem, ${(value() / peak()) * 100}%)`,
                                  "background-color": PROVIDERS[model.provider].Color,
                                }}
                              />
                            </span>
                          </Show>
                        </td>
                        <td class={`${STRONG_FIGURE} ${figures()}`}>
                          {isModelCostUnknown(model) ? (
                            <span class="text-muted-foreground">Unpriced</span>
                          ) : (
                            formatUsd(model.costUsd)
                          )}
                        </td>
                        <td class={`${FIGURE} max-md:hidden ${figures()}`}>
                          {share() === null ? "" : formatPercent(share()!)}
                        </td>
                        <td class={`${FIGURE} ${figures()}`}>{formatTokens(model.totalTokens)}</td>
                      </tr>
                    );
                  }}
                </For>
              </Show>
            </tbody>
          </table>
        </Show>
      </section>
    </div>
  );
}

// Follows UsageShareBar in apps/web/src/components/usage/UsageShareBar.tsx.
function ShareBar(props: {
  label: string;
  segments: IShareSegment[];
  format: (value: number) => string;
}) {
  const visible = () => props.segments.filter((segment) => segment.Value > 0);
  const total = () => visible().reduce((sum, segment) => sum + segment.Value, 0);
  return (
    <Show when={total() > 0}>
      <div class="flex min-w-0 flex-col gap-2.5">
        <h3 class={HEADING}>{props.label}</h3>
        <div class="flex h-2 gap-0.5" aria-hidden="true">
          <For each={visible()}>
            {(segment) => (
              <span
                class="h-full min-w-1 rounded-xs first:rounded-l-full last:rounded-r-full"
                style={{ flex: `${segment.Value} 1 0`, "background-color": segment.Color }}
                data-tip={`${segment.Label} · ${props.format(segment.Value)} · ${formatPercent(segment.Value / total())}`}
              />
            )}
          </For>
        </div>
        <ul
          class="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[12px] tabular-nums"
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

const CHART_WIDTH = 960;
const CHART_HEIGHT = 260;
const CHART_TOP = 8;
const CHART_TICKS = 4;
const PLACEHOLDER_TICKS = Array.from({ length: CHART_TICKS + 1 }, (_, index) => index);

// Follows apps/web/src/components/usage/UsageProviderChart.tsx, without its hover tooltip.
function UsageChart(props: {
  usage: MergedUsage;
  providers: readonly UsageProviderKind[];
  isLoading: (provider: UsageProviderKind) => boolean;
  emptyText: string;
  metric: "cost" | "tokens";
  input: IWireUsageInput;
}) {
  const field = () => metricField(props.metric);
  const points = createMemo(() => {
    const hourly = props.input.resolution === "hour";
    const slots = hourly
      ? enumerateHourStarts(props.input.sinceTime ?? "", props.input.untilTime ?? "")
      : enumerateDays(props.input.sinceDay, props.input.untilDay);
    const rows = new Map<string, MergedUsage["daily"][number]>(
      hourly
        ? props.usage.hourly.map((row) => [row.hourStart, row])
        : props.usage.daily.map((row) => [row.day, row]),
    );
    return slots.map((slot) => ({ Slot: slot, Row: rows.get(slot) }));
  });
  const scale = createMemo(() => {
    const peak = Math.max(
      0,
      ...points().flatMap((point) =>
        props.providers.map((provider) => point.Row?.byProvider.get(provider)?.[field()] ?? 0),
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
      points().map((point, index) => ({
        X: x(index),
        Y: y(point.Row?.byProvider.get(provider)?.[field()] ?? 0),
      })),
    );
  const format = (value: number) =>
    props.metric === "tokens" ? formatTokens(value) : formatUsd(value);
  const label = (slot: string) =>
    props.input.resolution === "hour"
      ? formatHourShort(slot, props.input.timeZone)
      : formatDayShort(slot);
  const ticks = () => {
    const count = points().length;
    if (count === 0) return [];
    return [...new Set([0, Math.floor(count / 2), count - 1])];
  };
  return (
    <Show
      when={props.providers.length > 0}
      fallback={
        <div class="flex h-[260px] flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground">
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
                class="absolute right-0 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums"
                style={{ top: `${(y(tick) / CHART_HEIGHT) * 100}%` }}
              >
                {!scale().Labeled ? "" : tick === 0 ? "0" : format(tick)}
              </span>
            )}
          </For>
        </div>
        <svg
          class="block h-full min-w-0 flex-1 overflow-visible"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Usage by provider over time"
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
        </svg>
      </div>
      <div class="flex justify-between pl-16 text-[10px] text-muted-foreground uppercase">
        <For each={ticks()}>{(index) => <span>{label(points()[index]?.Slot ?? "")}</span>}</For>
      </div>
    </Show>
  );
}

export const LIMIT_DRIVER_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(PROVIDERS).map((entry) => [entry.Driver, entry.Label]),
);

function UsageLimits(props: { config: ILimitSources | null }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentMinute = useSelect(minute, environment);
  // The minute clock only paces this: "resets in" reads the wall clock, as the header's popover does.
  const now = createMemo(() => Math.max(environmentMinute(), clockNow()));
  const presentations = () =>
    limitPresentations(environmentState().EnvironmentId, environmentState().Label, props.config);
  const instances = createMemo(() =>
    instanceLimitPools(presentations(), now(), LIMIT_DRIVER_LABELS),
  );
  const notices = createMemo(() => collectLimitNotices(presentations()));
  return (
    <Show when={props.config} fallback={<p class={loading}>Reading limits…</p>}>
      <div class="flex flex-col gap-8">
        <Show when={instances().length === 0 && notices().length === 0}>
          <p class={loading}>
            No provider on the selected environments reports subscription limits.
          </p>
        </Show>
        <For each={instances()} keyed={(instance) => instance.Key}>
          {(instance) => <LimitInstanceSection instance={instance()} now={now()} />}
        </For>
        <Show when={notices().length > 0}>
          <Alert variant="warning" controlAlignment="first-line">
            <TriangleAlert />
            <For each={notices()}>
              {(notice) => <AlertTitle class="break-words">{notice}</AlertTitle>}
            </For>
          </Alert>
        </Show>
      </div>
    </Show>
  );
}

const poolColor = (instance: ILimitInstance) =>
  instance.Accent ??
  Object.values(PROVIDERS).find((entry) => entry.Driver === instance.Pool.driver)?.Color ??
  "var(--primary)";
const windowFill = (window: LimitPoolWindow, showUsed: boolean) =>
  `${usageLimitDisplayPercent(Math.max(0, window.remainingPercent), showUsed)}%`;
const windowResets = (window: LimitPoolWindow, now: number) =>
  window.members[0] === undefined ? "" : (formatResetsIn(window.members[0].window, now) ?? "");

/** Whether limits show the share used, rather than the share left. */
export function useShowUsed() {
  const environmentState = useEntity(useProvider(Environment));
  return () => environmentState().Local.ClientSettings?.usageLimitsShowUsed ?? false;
}

/** The Limits tab's figures in one column, for a popover. */
export function LimitsSummary(props: { instances: readonly ILimitInstance[]; now: number }) {
  const showUsed = useShowUsed();
  return (
    <Show
      when={props.instances.length > 0}
      fallback={<p class="m-0 text-[13px] text-muted-foreground">No limits reported.</p>}
    >
      <div class="flex flex-col gap-3">
        <For each={props.instances}>
          {(instance) => (
            <section class="flex flex-col gap-2">
              <h2 class="m-0 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                <ProviderIcon
                  driver={instance.Pool.driver}
                  size={12}
                  badge={instance.Badge}
                  surface="var(--popover)"
                />
                {instance.Label}
              </h2>
              <For each={displayLimitWindows(instance.Pool)}>
                {(window) => (
                  <div class="flex flex-col gap-1">
                    <span class="flex items-baseline gap-2 text-[13px]">
                      <span class="min-w-0 flex-1 truncate">{window.label}</span>
                      <span class="font-medium tabular-nums">
                        {limitShare(window.remainingPercent, showUsed())}
                      </span>
                    </span>
                    <span class="block h-1.5 overflow-hidden rounded-full bg-muted">
                      <span
                        class="block h-full opacity-85"
                        style={{
                          width: windowFill(window, showUsed()),
                          "background-color": poolColor(instance),
                        }}
                      />
                    </span>
                    <span class="text-[11px] text-muted-foreground">
                      {windowResets(window, props.now)}
                    </span>
                  </div>
                )}
              </For>
            </section>
          )}
        </For>
      </div>
    </Show>
  );
}

function LimitInstanceSection(props: { instance: ILimitInstance; now: number }) {
  const showUsed = useShowUsed();
  const color = () => poolColor(props.instance);
  return (
    <section class="flex flex-col gap-3">
      <h2 class={HEADING}>
        <ProviderIcon
          driver={props.instance.Pool.driver}
          size={16}
          badge={props.instance.Badge}
          surface="var(--background)"
          placement="overlap"
        />
        {props.instance.Label}
      </h2>
      <For each={displayLimitWindows(props.instance.Pool)} keyed={(window) => window.id}>
        {(window) => (
          <div class="grid grid-cols-[11rem_minmax(0,1fr)] items-center gap-x-6 gap-y-3 rounded-[10px] border border-border/60 p-4 max-md:grid-cols-[minmax(0,1fr)]">
            <div class="flex flex-col gap-1">
              <span class="text-[14px] font-medium">{window().label}</span>
              <span class="flex items-baseline gap-2">
                <span class="text-[30px] font-semibold tabular-nums">
                  {usageLimitDisplayPercent(window().remainingPercent, showUsed())}%
                </span>
                <span class="text-[14px] text-muted-foreground">{usedOrLeft(showUsed())}</span>
                <Show when={window().pace}>
                  {(pace) => (
                    <span
                      class={`size-2 rounded-full ${PACE_COLOR[pace()]}`}
                      data-tip={PACE[pace()]}
                    />
                  )}
                </Show>
              </span>
            </div>
            <div class="flex flex-col gap-1">
              <div class="h-5 overflow-hidden rounded-[6px] border border-border bg-muted">
                <span
                  class="block h-full opacity-85"
                  style={{ width: windowFill(window(), showUsed()), "background-color": color() }}
                />
              </div>
              <span class="text-[11px] text-muted-foreground">
                {windowResets(window(), props.now)}
              </span>
            </div>
          </div>
        )}
      </For>
    </section>
  );
}
