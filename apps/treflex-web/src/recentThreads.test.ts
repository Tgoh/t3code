import { describe, expect, it } from "vite-plus/test";

import {
  type ISwitcher,
  openSwitcher,
  RECENT_THREAD_LIMIT,
  recentThreads,
  stepSwitcher,
  switcherKeyEvent,
} from "./recentThreads";

const others = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ ThreadId: `o${index}`, RecentUse: index }));

const recent = (count: number, visited = 0) => ({
  ThreadIds: Array.from({ length: count }, (_, index) => `t${index}`),
  Visited: visited,
});

const HERE = { Backwards: false, Covered: false };

const tap = (held: ISwitcher | null) =>
  held === null ? null : stepSwitcher(held, { Kind: "commit" }).Target;

describe("the recent threads", () => {
  it("are this window's visits that can still be opened, then others by recent use", () => {
    const list = recentThreads(["c", "gone", "a"], (id) => id !== "gone", [
      { ThreadId: "a", RecentUse: 100 },
      ...others(12),
    ]);
    expect(list.Visited).toBe(2);
    expect(list.ThreadIds).toHaveLength(RECENT_THREAD_LIMIT);
    expect(list.ThreadIds.slice(0, 4)).toEqual(["c", "a", "o11", "o10"]);
  });

  it("never lose a visit to the limit", () => {
    const visits = Array.from({ length: 11 }, (_, index) => `v${index}`);
    expect(recentThreads(visits, () => true, others(1)).ThreadIds).toEqual(visits);
  });
});

describe("the switcher", () => {
  it("goes to the previous thread on a tap, or to the one a page covers", () => {
    expect(tap(openSwitcher(recent(4), HERE))).toBe("t1");
    expect(tap(openSwitcher(recent(1), { ...HERE, Covered: true }))).toBe("t0");
    expect(openSwitcher(recent(1), HERE)).toBeNull();
    expect(openSwitcher(recent(0), { ...HERE, Covered: true })).toBeNull();
  });

  it("goes back to the oldest visit, else to the last row", () => {
    const back = { ...HERE, Backwards: true };
    expect(openSwitcher(recent(10, 3), back)?.Highlight).toBe(2);
    expect(openSwitcher(recent(10, 1), back)?.Highlight).toBe(9);
  });

  it("wraps both ways, and closes on the thread it started from", () => {
    const next = { Kind: "tab", Backwards: false } as const;
    const back = { Kind: "tab", Backwards: true } as const;
    const last = stepSwitcher(openSwitcher(recent(3), HERE)!, next).Switcher!;
    expect(last).toMatchObject({ Highlight: 2, Shown: true });
    const first = stepSwitcher(last, next).Switcher!;
    expect(first.Highlight).toBe(0);
    expect(stepSwitcher(first, back).Switcher?.Highlight).toBe(2);
    expect(stepSwitcher(first, { Kind: "commit" })).toEqual({ Switcher: null, Target: null });
  });

  it("commits on a key that shows Ctrl was let go elsewhere", () => {
    const press = { key: "Tab", ctrlKey: false, shiftKey: false };
    expect(switcherKeyEvent(press, null)).toEqual({ Kind: "commit" });
  });

  it("steps on a bound Ctrl+Enter rather than opening the row", () => {
    const press = { key: "Enter", ctrlKey: true, shiftKey: false };
    expect(switcherKeyEvent(press, "thread.recent.next")).toEqual({
      Kind: "tab",
      Backwards: false,
    });
  });
});
