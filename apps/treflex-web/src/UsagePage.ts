import { usageLoadingState } from "@t3tools/client-runtime/state/usage-progress";
import {
  type ProviderConsumeResetCreditInput,
  type ProviderConsumeResetCreditOutcome,
  type ProviderInstanceConfig,
  resolveProviderInstanceEnabled,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts";
import { makeWindow } from "@t3tools/shared/usageFormat";
import {
  action,
  attempt,
  type Entity,
  getData,
  inFlight,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { clockNowEffect } from "./Infrastructure/preferences";
import type { IEnvironment } from "./Environment";
import { isUnanswered, ServerError } from "./Infrastructure/serverError";
import {
  consumeResetCreditEffect,
  type IWireServerSettings,
  type IWireUsageInput,
  type IWireUsageSummary,
  refreshProvidersEffect,
  refreshUsageRatesEffect,
  usageSummaryEffect,
} from "./Infrastructure/settings";
import { heldUsageEffect, holdUsageEffect } from "./Infrastructure/usageMemory";

// Follows apps/web/src/components/usage/usageShortcuts.ts and usageProviders.ts.
export type IUsageMetric = "cost" | "tokens" | "limits";
export const METRICS: readonly IUsageMetric[] = ["cost", "tokens", "limits"];
const WINDOW_DAYS: readonly number[] = [1, 7, 30, 90];

export const usageMetric = (held: string): IUsageMetric =>
  METRICS.find((metric) => metric === held) ?? "limits";

export const usageDays = (held: number): number => (WINDOW_DAYS.includes(held) ? held : 30);

interface IUsageWindow {
  Days: number;
  Input: IWireUsageInput;
}

/** The Usage page's reads, which `showView` makes as the page opens and removes as it closes. */
export interface IUsagePage extends Entity<IUsagePage> {
  EnvironmentId: string;
  /** The window last asked for; `Usage` holds an earlier one's until its read lands. */
  Window: IUsageWindow | null;
  /** The `usageScanSettings` the window was last asked for under, or null before they load. */
  Scan: string | null;
  Usage: (IUsageWindow & { Scan: string | null; Summary: IWireUsageSummary }) | null;
  /** The last read failed. */
  Failed: boolean;
}

export function getDefaultUsagePage(environmentId: string): Omit<IUsagePage, "$Id"> {
  return { EnvironmentId: environmentId, Window: null, Scan: null, Usage: null, Failed: false };
}

/**
 * Follows usagePricesAtom and usageScanSettingsAtom in packages/client-runtime/src/state/server.ts:
 * equal whenever the server would scan the same way, whatever order the settings arrive in.
 */
export function usageScanSettings(settings: IWireServerSettings): string {
  const prices = settings.usagePriceOverrides ?? {};
  const aliases = settings.usageModelAliases ?? {};
  const instances = settings.providerInstances ?? {};
  return JSON.stringify([
    Object.keys(prices)
      .sort()
      .map((model) => {
        const price = prices[model]!;
        return [
          model,
          price.inputCostPerMillionTokens,
          price.outputCostPerMillionTokens,
          price.cacheReadCostPerMillionTokens,
          price.cacheWriteCostPerMillionTokens,
        ];
      }),
    Object.keys(aliases)
      .sort()
      .map((model) => [model, aliases[model]]),
    Object.entries(instances)
      .map(([id, instance]) => [
        id,
        resolveProviderInstanceEnabled(instance as ProviderInstanceConfig),
        instance.usageAccess,
      ])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ]);
}

export function* usageScan(draft: IUsagePage): SelectorGenerator<string | null> {
  const settings = (yield* getData(draft, "Replica"))?.Config?.settings;
  return settings === undefined ? null : usageScanSettings(settings);
}

const USAGE_MAX_STALE_MS = 60_000;
const USAGE_STALE_TIME_MS = 2 * 60_000;

const settledSummary = (summary: IWireUsageSummary) =>
  !summary.sources.some((source) => source.refreshing === true);

/**
 * Follows the usage summary query in packages/client-runtime/src/state/server.ts. A `forced` read
 * is the person's refresh: it skips the provisional answer and asks for a fresh scan.
 */
function* readWindow(draft: IUsagePage, window: IUsageWindow, forced = false): OpenGenerator {
  const asked = JSON.stringify(window);
  const scan = draft.Scan;
  const current = () =>
    draft.Window !== null &&
    JSON.stringify(draft.Window) === asked &&
    (scan === null || draft.Scan === scan);
  draft.Failed = false;
  const [failure] = yield* attempt(readCurrent(draft, window, forced, current), ServerError);
  if (failure && current()) draft.Failed = true;
}

function* readCurrent(
  draft: IUsagePage,
  window: IUsageWindow,
  forced: boolean,
  current: () => boolean,
): OpenGenerator {
  const input = JSON.stringify(window.Input);
  // The held summary is re-found after each wait: a newer read can replace it meanwhile.
  const held = () =>
    draft.Usage !== null && JSON.stringify(draft.Usage.Input) === input
      ? draft.Usage.Summary
      : null;
  const show = (summary: IWireUsageSummary) => {
    draft.Usage = {
      Days: window.Days,
      Input: { ...window.Input },
      Scan: draft.Scan,
      Summary: summary,
    };
  };
  // Follows hydrateUsageSummary in packages/client-runtime/src/state/server.ts: an unchanged
  // reply keeps the held buckets.
  const take = (reply: IWireUsageSummary): IWireUsageSummary => {
    const base = held();
    if (
      reply.notModified !== true ||
      base === null ||
      reply.revision === undefined ||
      base.revision !== reply.revision
    ) {
      show(reply);
      return reply;
    }
    const { notModified: _notModified, buckets: _buckets, ...rest } = reply;
    Object.assign(base, rest);
    draft.Usage!.Scan = draft.Scan;
    return base;
  };
  const read = (extra: Partial<IWireUsageInput>, since: string | undefined) =>
    open(
      usageSummaryEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: {
          ...window.Input,
          ...(forced ? {} : { maxStaleMs: USAGE_MAX_STALE_MS }),
          ...(since === undefined ? {} : { ifRevision: since }),
          ...extra,
        },
      }),
    );
  function* hold(summary: IWireUsageSummary) {
    const now = yield* clockNowEffect();
    yield* holdUsageEffect({
      EnvironmentId: draft.EnvironmentId,
      Input: window.Input,
      Scan: draft.Scan,
      Summary: summary,
      Now: now,
    });
  }
  if (held() === null && !forced) {
    const [failure, provisional] = yield* attempt(
      open(
        usageSummaryEffect({
          EnvironmentId: draft.EnvironmentId,
          Input: { ...window.Input, provisional: true },
        }),
      ),
      ServerError,
    );
    if (!current()) return;
    if (!failure) {
      show(provisional);
      yield* hold(provisional);
      if (settledSummary(provisional)) return;
    }
  }
  const summary = yield* read({}, held()?.revision);
  if (!current()) return;
  const taken = take(summary);
  yield* hold(taken);
  if (settledSummary(taken)) return;
  const [failure, refreshed] = yield* attempt(
    read({ awaitRefresh: true }, held()?.revision),
    ServerError,
  );
  if (failure || !current()) return;
  yield* hold(take(refreshed));
}

/**
 * Shows the window's held summary at once, and reads it again unless it was read under two
 * minutes ago with the same scan settings.
 */
export const loadUsage = action(
  function* loadUsage(draft: IUsagePage, days: number): OpenGenerator {
    const now = yield* clockNowEffect();
    draft.Failed = false;
    draft.Scan = yield* select(usageScan, draft);
    const window = {
      Days: days,
      Input: makeWindow(days, new Date(now), days === 1 ? "hour" : "day") as IWireUsageInput,
    };
    draft.Window = window;
    const cached = yield* heldUsageEffect({
      EnvironmentId: draft.EnvironmentId,
      Input: window.Input,
      Now: now,
    });
    if (cached !== null) {
      draft.Usage = {
        Days: days,
        Input: { ...window.Input },
        Scan: cached.Scan,
        Summary: cached.Summary,
      };
      const fresh =
        cached.ReadAt !== null &&
        now - cached.ReadAt < USAGE_STALE_TIME_MS &&
        cached.Scan === draft.Scan &&
        settledSummary(cached.Summary);
      if (fresh) return;
    }
    yield* readWindow(draft, window);
  },
  { whileRunning: "restart" },
);

/**
 * Limits ask the server to re-probe its providers, whose new limits arrive on the config stream;
 * anything else refreshes prices and reads the held window again.
 */
export const refreshUsage = action(function* refreshUsage(
  draft: IUsagePage,
  limits: boolean,
): OpenGenerator {
  const environmentId = draft.EnvironmentId;
  if (limits) {
    yield* open(refreshProvidersEffect({ EnvironmentId: environmentId, Automatic: false }));
    return;
  }
  yield* open(refreshUsageRatesEffect({ EnvironmentId: environmentId }));
  const window = draft.Window;
  if (window !== null)
    yield* readWindow(draft, { Days: window.Days, Input: { ...window.Input } }, true);
});

const RESET_OUTCOMES: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: "Reset applied. Your windows have cleared.",
  nothingToReset: "Nothing to reset right now.",
  noCredit: "No reset credit left.",
  alreadyRedeemed: "That credit was already redeemed.",
};

/**
 * Spends a reset credit and answers with what came of it. The changed limits arrive on the config
 * stream.
 */
export const consumeResetCredit = action(function* consumeResetCredit(
  draft: IEnvironment,
  input: ProviderConsumeResetCreditInput,
): OpenGenerator<string> {
  const [failure, result] = yield* attempt(
    open(consumeResetCreditEffect({ EnvironmentId: draft.EnvironmentId, Input: input })),
    ServerError,
  );
  if (!failure) return result.warning ?? RESET_OUTCOMES[result.outcome];
  // The credit may be spent, so this can't say to try again.
  return isUnanswered(failure)
    ? "The connection dropped before the server answered. Check your limits before using another."
    : failure.message;
});

export const RefreshingUsage = [refreshUsage, loadUsage];

export interface IUsageLoading {
  /** Any figure on the page can still change. */
  Partial: boolean;
  EveryProvider: boolean;
  /** The providers still being scanned, once the window has answered for the rest. */
  Providers: UsageProviderKind[];
}

/** Follows usageLoading in apps/web/src/components/usage/UsagePage.tsx. */
export function* usageLoading(draft: IUsagePage): SelectorGenerator<IUsageLoading> {
  const { Usage: usage, Window: window } = draft;
  const kept =
    usage !== null &&
    (usage.Scan !== draft.Scan || JSON.stringify(usage.Input) !== JSON.stringify(window?.Input));
  if (kept) return { Partial: true, EveryProvider: true, Providers: [] };
  const state = usageLoadingState(
    [
      {
        label: "",
        isConnected: true,
        isPending: yield* inFlight(loadUsage, draft),
        error: draft.Failed ? "failed" : null,
        summary: (usage?.Summary ?? null) as UsageSummary | null,
      },
    ],
    yield* inFlight(refreshUsage, draft),
  );
  return {
    Partial: state.partial,
    EveryProvider: state.everyProvider,
    Providers: [...state.providers],
  };
}

export default createProvider<IUsagePage>("UsagePage");
