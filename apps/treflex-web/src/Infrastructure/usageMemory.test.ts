import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { IWireUsageInput, IWireUsageSummary } from "./settings";
import { forgetHeldUsage, heldUsage, holdUsage, USAGE_IDLE_TTL_MS } from "./usageMemory";

const DAY = { sinceDay: "2026-12-01", untilDay: "2026-12-26", timeZone: "UTC", resolution: "day" };
const HOUR = { ...DAY, resolution: "hour", sinceTime: "a", untilTime: "b" };
const summary = (extra: Record<string, unknown> = {}) =>
  ({
    buckets: [{ model: "held" }],
    sources: [],
    contractVersion: 6,
    revision: "r1",
    ...extra,
  }) as unknown as IWireUsageSummary;

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  forgetHeldUsage();
});

const look = (input: object, now: number) =>
  heldUsage({ EnvironmentId: "env", Input: input as IWireUsageInput, Now: now });
const hold = (input: object, held: IWireUsageSummary, now: number) =>
  holdUsage({
    EnvironmentId: "env",
    Input: input as IWireUsageInput,
    Scan: "all",
    Summary: held,
    Now: now,
  });

describe("held usage summaries", () => {
  it("keep each window's summary while it's used, and drop it after 30 idle minutes", () => {
    hold(DAY, summary(), 1_000);
    const held = { Summary: summary(), Scan: "all", ReadAt: 1_000 };
    expect(look(DAY, 2_000)).toEqual(held);
    expect(look(HOUR, 2_000)).toBeNull();
    expect(look(DAY, 2_000 + USAGE_IDLE_TTL_MS - 1)).toEqual(held);
    hold(HOUR, summary(), 1_000);
    expect(look(HOUR, 1_000 + USAGE_IDLE_TTL_MS)).toBeNull();
  });

  it("persist settled daily summaries for a cold open, as unread, but never hourly or refreshing ones", () => {
    hold(DAY, summary(), 1_000);
    hold(HOUR, summary(), 1_000);
    hold({ ...DAY, sinceDay: "2026-12-19" }, summary({ sources: [{ refreshing: true }] }), 1_000);
    forgetHeldUsage();
    expect(look(DAY, 2_000)).toEqual({ Summary: summary(), Scan: null, ReadAt: null });
    expect(look(HOUR, 2_000)).toBeNull();
    expect(look({ ...DAY, sinceDay: "2026-12-19" }, 2_000)).toBeNull();
  });

  it("skip a persisted summary from another contract version or older than 30 days", () => {
    hold(DAY, summary({ contractVersion: 5 }), 1_000);
    forgetHeldUsage();
    expect(look(DAY, 2_000)).toBeNull();
    hold(DAY, summary(), 1_000);
    forgetHeldUsage();
    expect(look(DAY, 1_000 + 30 * 24 * 60 * 60_000)).toBeNull();
  });

  it("keep other environments' summaries apart", () => {
    hold(DAY, summary(), 1_000);
    expect(
      heldUsage({ EnvironmentId: "other", Input: DAY as IWireUsageInput, Now: 2_000 }),
    ).toBeNull();
  });
});
