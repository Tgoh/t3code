import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { COMPOSER_TYPING_IDLE_MS, createTypingGuard } from "./composerTypingGuard";

describe("createTypingGuard", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const guarded = () => {
    const onRelease = vi.fn();
    const guard = createTypingGuard(onRelease);
    return { guard, onRelease, held: (...ids: string[]) => [...guard.requests(ids)] };
  };

  it("holds a request that lands mid-typing until the typing pauses", () => {
    const { guard, held, onRelease } = guarded();
    guard.focus();
    expect(held("before")).toEqual([]);
    guard.typed();
    expect(held("before", "during")).toEqual(["during"]);
    vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS - 1);
    guard.typed();
    vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS - 1);
    expect(onRelease).not.toHaveBeenCalled();
    expect(held("before", "during")).toEqual(["during"]);
    vi.advanceTimersByTime(1);
    expect(onRelease).toHaveBeenCalledOnce();
    guard.typed();
    expect(held("before", "during")).toEqual([]);
  });

  it("lets held requests go on a send or on leaving, and forgets one that was answered", () => {
    const { guard, held } = guarded();
    guard.focus();
    guard.typed();
    expect(held("a", "b")).toEqual(["a", "b"]);
    expect(held("b")).toEqual(["b"]);
    guard.release();
    expect(held("b")).toEqual([]);
    guard.typed();
    expect(held("b", "c")).toEqual(["c"]);
    guard.leave();
    expect(held("b", "c")).toEqual([]);
    expect(held("b", "c", "d")).toEqual([]);
  });
});
