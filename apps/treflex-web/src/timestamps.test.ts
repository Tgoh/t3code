import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  dayAwareTimestamp,
  fullTimestamp,
  relativeTimeAgo,
  shortTimestamp,
  timeUntil,
  upcomingTimestamp,
} from "./timestamps";

// Node re-resolves the default zone when TZ is assigned, like a browser after the OS zone changes.
function useTimeZone(timeZone: string): Disposable {
  const previous = process.env.TZ;
  process.env.TZ = timeZone;
  return {
    [Symbol.dispose]: () => {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    },
  };
}

const timeIn = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone }).format(
    new Date(iso),
  );

describe("timestamps after the system time zone changes", () => {
  it("renders the full timestamp in the new zone", () => {
    const monthEnd = "2026-10-31T20:00:00.000Z";
    using _zone = useTimeZone("America/New_York");
    expect(fullTimestamp(monthEnd)).toBe(
      `${timeIn(monthEnd, "America/New_York")}, 31st October 2026`,
    );

    process.env.TZ = "Asia/Bangkok";
    expect(fullTimestamp(monthEnd)).toBe(`${timeIn(monthEnd, "Asia/Bangkok")}, 1st November 2026`);
  });

  it("renders today's time in the new zone", () => {
    const now = "2026-11-07T04:45:43.877Z";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
    using _zone = useTimeZone("America/New_York");
    expect(dayAwareTimestamp(now)).toBe(timeIn(now, "America/New_York"));

    process.env.TZ = "Asia/Bangkok";
    expect(dayAwareTimestamp(now)).toBe(timeIn(now, "Asia/Bangkok"));
  });
});

describe("the time format setting", () => {
  const afternoon = "2026-11-07T15:05:00.000Z";
  const hourIn = (format: "12-hour" | "24-hour") =>
    new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: format === "12-hour",
      timeZone: "UTC",
    }).format(new Date(afternoon));

  it.each(["12-hour", "24-hour"] as const)("renders %s times", (format) => {
    using _zone = useTimeZone("UTC");
    expect(shortTimestamp(afternoon, format)).toBe(hourIn(format));
    expect(fullTimestamp(afternoon, format)).toBe(`${hourIn(format)}, 7th November 2026`);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(afternoon);
    using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
    expect(dayAwareTimestamp(afternoon, format)).toBe(hourIn(format));
  });

  it("keeps 12-hour and 24-hour apart", () => {
    using _zone = useTimeZone("UTC");
    expect(shortTimestamp(afternoon, "12-hour")).not.toBe(shortTimestamp(afternoon, "24-hour"));
  });
});

describe("a time that isn't a date", () => {
  it.each(["", "not a time", undefined as unknown as string])("renders %j as empty", (iso) => {
    expect(shortTimestamp(iso)).toBe("");
    expect(fullTimestamp(iso)).toBe("");
    expect(dayAwareTimestamp(iso)).toBe("");
  });
});

describe("upcomingTimestamp", () => {
  const now = Date.parse("2026-11-07T15:00:00.000Z");

  it("adds the day from tomorrow on", () => {
    using _zone = useTimeZone("UTC");
    const at = (iso: string) => upcomingTimestamp(iso, now, "24-hour");
    expect(at("2026-11-07T18:30:00.000Z")).toBe("18:30");
    expect(at("2026-11-08T09:00:00.000Z")).toMatch(/^tomorrow at 0?9:00$/);
    expect(at("2026-11-12T09:00:00.000Z")).toMatch(/12.* 0?9:00$/);
    expect(at("2027-01-02T09:00:00.000Z")).toContain("2027");
  });
});

describe("timeUntil", () => {
  const now = Date.parse("2026-11-07T15:00:00.000Z");

  it("counts down to a snooze's wake, and shows an indefinite one as ∞", () => {
    expect(timeUntil("2026-11-07T15:30:00.000Z", now)).toBe("30m");
    expect(timeUntil("2026-11-07T18:00:00.000Z", now)).toBe("3h");
    expect(timeUntil("2026-11-09T15:00:00.000Z", now)).toBe("2d");
    expect(timeUntil(INDEFINITE_SNOOZE_UNTIL, now)).toBe("∞");
  });
});

describe("relativeTimeAgo", () => {
  const then = "2026-11-07T15:00:00.000Z";
  const after = (ms: number) => Date.parse(then) + ms;

  it.each([
    [59_000, "just now"],
    [60_000, "1m ago"],
    [3 * 3_600_000, "3h ago"],
    [2 * 86_400_000, "2d ago"],
  ])("words %ims as %s", (elapsed, label) => {
    expect(relativeTimeAgo(then, after(elapsed))).toBe(label);
  });
});
