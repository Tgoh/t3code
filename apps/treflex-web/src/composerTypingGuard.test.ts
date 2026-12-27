import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { COMPOSER_TYPING_IDLE_MS, createTypingGuard } from "./composerTypingGuard";

describe("createTypingGuard", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const guarded = () => {
    let held: string[] = [];
    const guard = createTypingGuard((ids) => {
      held = [...ids];
    });
    return { guard, held: () => held };
  };

  it("holds an approval that lands mid-typing until the typing pauses", () => {
    const { guard, held } = guarded();
    guard.focus();
    guard.requests(["before"]);
    guard.typed();
    guard.requests(["before", "during"]);
    expect(held()).toEqual(["during"]);
    vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS - 1);
    guard.typed();
    vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS - 1);
    expect(held()).toEqual(["during"]);
    vi.advanceTimersByTime(1);
    expect(held()).toEqual([]);
    guard.typed();
    guard.requests(["before", "during"]);
    expect(held()).toEqual([]);
  });

  it("shows held approvals on a send or on leaving, and forgets one that was answered", () => {
    const { guard, held } = guarded();
    guard.focus();
    guard.typed();
    guard.requests(["a", "b"]);
    guard.requests(["b"]);
    expect(held()).toEqual(["b"]);
    guard.release();
    expect(held()).toEqual([]);
    guard.typed();
    guard.requests(["b", "c"]);
    expect(held()).toEqual(["c"]);
    guard.leave();
    expect(held()).toEqual([]);
    guard.requests(["b", "c", "d"]);
    expect(held()).toEqual([]);
  });
});
