import { describe, expect, it } from "vite-plus/test";

import { createStopClickGuard, STOP_LANDED_CLICK_GUARD_MS } from "./stopClickGuard";

describe("createStopClickGuard", () => {
  function clock() {
    let now = 1_000;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  }

  it("swallows clicks for a moment after a clicked Stop lands", () => {
    const time = clock();
    const guard = createStopClickGuard(time.now);
    guard.stopClicked();
    expect(guard.swallows()).toBe(false);
    guard.settled(true);
    expect(guard.swallows()).toBe(false);
    guard.settled(false);
    expect(guard.swallows()).toBe(true);
    time.advance(STOP_LANDED_CLICK_GUARD_MS - 1);
    expect(guard.swallows()).toBe(true);
    time.advance(1);
    expect(guard.swallows()).toBe(false);
  });

  it("leaves clicks alone when the run ends without a clicked Stop", () => {
    const guard = createStopClickGuard(clock().now);
    guard.settled(false);
    expect(guard.swallows()).toBe(false);
    guard.stopClicked();
    guard.settled(false);
    guard.settled(false);
    expect(guard.swallows()).toBe(true);
  });

  it("forgets a click once its run ends, so a later run's end isn't guarded", () => {
    const time = clock();
    const guard = createStopClickGuard(time.now);
    guard.stopClicked();
    guard.settled(false);
    time.advance(STOP_LANDED_CLICK_GUARD_MS);
    guard.settled(true);
    guard.settled(false);
    expect(guard.swallows()).toBe(false);
  });
});
