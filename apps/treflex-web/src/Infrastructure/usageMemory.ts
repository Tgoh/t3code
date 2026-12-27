import { USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { defineEffect, type Effect, implementation } from "treflex";

import type { IWireUsageInput, IWireUsageSummary } from "./settings";

// Follows USAGE_IDLE_TTL_MS and usageSummaryPersistence in packages/client-runtime/src/state/server.ts,
// and QUERY_MAX_AGE_MS in apps/web/src/connection/storage.ts.
export const USAGE_IDLE_TTL_MS = 30 * 60_000;
const STORED_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const KEY = "treflex-web:usage-summaries";

export interface IHeldUsage {
  Summary: IWireUsageSummary;
  /** The scan settings it was read with; null for one kept from an earlier visit. */
  Scan: string | null;
  /** When it was read; null for one kept from an earlier visit, which is always read again. */
  ReadAt: number | null;
}

interface IHeldUsageEffect extends Effect {
  $Type: "heldUsage";
  EnvironmentId: string;
  Input: IWireUsageInput;
  Now: number;
}

interface IHoldUsageEffect extends Effect {
  $Type: "holdUsage";
  EnvironmentId: string;
  Input: IWireUsageInput;
  Scan: string | null;
  Summary: IWireUsageSummary;
  Now: number;
}

export const heldUsageEffect = defineEffect<IHeldUsageEffect, IHeldUsage | null>("heldUsage", {
  settles: "sync",
});

export const holdUsageEffect = defineEffect<IHoldUsageEffect, void>("holdUsage");

type IStored = Record<string, { Summary: IWireUsageSummary; SavedAt: number }>;

const memory = new Map<string, IHeldUsage & { UsedAt: number }>();

const keyOf = (environmentId: string, input: IWireUsageInput) =>
  `${environmentId}\n${JSON.stringify(input)}`;

function readStored(): IStored {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as IStored | null) ?? {};
  } catch {
    return {};
  }
}

function dropIdle(now: number): void {
  for (const [key, entry] of memory) {
    if (now - entry.UsedAt >= USAGE_IDLE_TTL_MS) memory.delete(key);
  }
}

export function heldUsage(effect: Omit<IHeldUsageEffect, "$Type">): IHeldUsage | null {
  dropIdle(effect.Now);
  const key = keyOf(effect.EnvironmentId, effect.Input);
  const held = memory.get(key);
  if (held !== undefined) {
    held.UsedAt = effect.Now;
    return { Summary: held.Summary, Scan: held.Scan, ReadAt: held.ReadAt };
  }
  const stored = readStored()[key];
  if (
    stored === undefined ||
    effect.Now - stored.SavedAt >= STORED_MAX_AGE_MS ||
    stored.Summary.contractVersion !== USAGE_CONTRACT_VERSION
  ) {
    return null;
  }
  return { Summary: stored.Summary, Scan: null, ReadAt: null };
}

export function holdUsage(effect: Omit<IHoldUsageEffect, "$Type">): void {
  dropIdle(effect.Now);
  const key = keyOf(effect.EnvironmentId, effect.Input);
  memory.set(key, {
    Summary: effect.Summary,
    Scan: effect.Scan,
    ReadAt: effect.Now,
    UsedAt: effect.Now,
  });
  if (
    effect.Input.resolution === "hour" ||
    effect.Summary.notModified === true ||
    effect.Summary.sources.some((source) => source.refreshing === true)
  ) {
    return;
  }
  const stored = readStored();
  for (const [held, entry] of Object.entries(stored)) {
    if (effect.Now - entry.SavedAt >= STORED_MAX_AGE_MS) delete stored[held];
  }
  stored[key] = { Summary: effect.Summary, SavedAt: effect.Now };
  try {
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    // A full store keeps the summaries it already holds.
  }
}

/** Forgets the summaries held in memory, as a reload does. */
export function forgetHeldUsage(): void {
  memory.clear();
}

export const heldUsageImpl = implementation(heldUsageEffect, heldUsage);

export const holdUsageImpl = implementation(holdUsageEffect, holdUsage);
