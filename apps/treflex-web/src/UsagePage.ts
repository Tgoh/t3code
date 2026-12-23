import { makeWindow } from "@t3tools/shared/usageFormat";
import { type IEntity, type IOpenGenerator, latest, open, workTag } from "treflex";
import { createEntityFeature } from "treflex-solid";

import { clockNowEffect } from "./Infrastructure/preferences";
import { serverError } from "./Infrastructure/serverError";
import {
  type IWireUsageInput,
  type IWireUsageSummary,
  refreshProvidersEffect,
  refreshUsageRatesEffect,
  usageSummaryEffect,
} from "./Infrastructure/settings";

// Follows apps/web/src/components/usage/usageShortcuts.ts and usageProviders.ts.
export type IUsageMetric = "cost" | "tokens" | "limits";
export const METRICS: readonly IUsageMetric[] = ["cost", "tokens", "limits"];
export const WINDOW_DAYS: readonly number[] = [1, 7, 30, 90];

export const usageMetric = (held: string): IUsageMetric =>
  METRICS.find((metric) => metric === held) ?? "limits";

export const usageDays = (held: number): number => (WINDOW_DAYS.includes(held) ? held : 30);

interface IUsageWindow {
  Days: number;
  Input: IWireUsageInput;
}

/** The Usage page's reads, which `showView` makes as the page opens and removes as it closes. */
export interface IUsagePage extends IEntity {
  EnvironmentId: string;
  /** The window last asked for; `Usage` holds an earlier one's until its read lands. */
  Window: IUsageWindow | null;
  Usage: (IUsageWindow & { Summary: IWireUsageSummary }) | null;
}

export function getDefaultUsagePage(environmentId: string): Omit<IUsagePage, "$Id"> {
  return { EnvironmentId: environmentId, Window: null, Usage: null };
}

const USAGE_MAX_STALE_MS = 60_000;

const settledSummary = (summary: IWireUsageSummary) =>
  !summary.sources.some((source) => source.refreshing === true);

/**
 * Follows the usage summary query in packages/client-runtime/src/state/server.ts. A `forced` read
 * is the person's refresh: it skips the provisional answer and asks for a fresh scan.
 */
function* readWindow(draft: IUsagePage, window: IUsageWindow, forced = false): IOpenGenerator {
  const asked = JSON.stringify(window);
  const current = () => draft.Window !== null && JSON.stringify(draft.Window) === asked;
  const input = JSON.stringify(window.Input);
  // The held summary is re-found after each wait: a newer read can replace it meanwhile.
  const held = () =>
    draft.Usage !== null && JSON.stringify(draft.Usage.Input) === input
      ? draft.Usage.Summary
      : null;
  const show = (summary: IWireUsageSummary) => {
    draft.Usage = { Days: window.Days, Input: { ...window.Input }, Summary: summary };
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
  if (held() === null && !forced) {
    const provisional = yield* open(
      usageSummaryEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: { ...window.Input, provisional: true },
      }),
    );
    if (!current()) return;
    show(provisional);
    if (settledSummary(provisional)) return;
  }
  const summary = yield* read({}, held()?.revision);
  if (!current()) return;
  if (settledSummary(take(summary))) return;
  let refreshed: IWireUsageSummary;
  try {
    refreshed = yield* read({ awaitRefresh: true }, held()?.revision);
  } catch (error) {
    serverError(error);
    return;
  }
  if (!current()) return;
  take(refreshed);
}

export function* loadUsage(draft: IUsagePage, days: number): IOpenGenerator {
  const now = yield* clockNowEffect();
  const window = {
    Days: days,
    Input: makeWindow(days, new Date(now), days === 1 ? "hour" : "day") as IWireUsageInput,
  };
  draft.Window = window;
  yield* readWindow(draft, window);
}
latest(loadUsage);

/**
 * Limits ask the server to re-probe its providers, whose new limits arrive on the config stream;
 * anything else refreshes prices and reads the held window again.
 */
export function* refreshUsage(draft: IUsagePage, limits: boolean): IOpenGenerator {
  const environmentId = draft.EnvironmentId;
  if (limits) {
    yield* open(refreshProvidersEffect({ EnvironmentId: environmentId, Automatic: false }));
    return;
  }
  yield* open(refreshUsageRatesEffect({ EnvironmentId: environmentId }));
  const window = draft.Window;
  if (window !== null)
    yield* readWindow(draft, { Days: window.Days, Input: { ...window.Input } }, true);
}
export const RefreshingUsage = workTag("Usage/Refreshing");
RefreshingUsage.mark(refreshUsage, loadUsage);

export default createEntityFeature<IUsagePage>("UsagePage")({ refreshUsage }, {});
