import { expect, it } from "vite-plus/test";

import { hourRowLabel, tokenTypeSegments, tooltipCorner } from "./usageChart";

it("keeps the tooltip beside the pointer and inside the plot", () => {
  const plot = { X: 300, Y: 200 };
  const tooltip = { X: 100, Y: 60 };
  expect(tooltipCorner({ X: 10, Y: 10 }, tooltip, plot)).toEqual({ X: 22, Y: 22 });
  expect(tooltipCorner({ X: 290, Y: 190 }, tooltip, plot)).toEqual({ X: 178, Y: 118 });
  expect(tooltipCorner({ X: 50, Y: 100 }, { X: 280, Y: 60 }, plot)).toEqual({ X: 0, Y: 112 });
});

it("splits output into thinking and the rest only when some was thinking", () => {
  const tokens = {
    uncachedInputTokens: 1,
    cachedInputTokens: 2,
    cacheCreationTokens: 3,
    outputTokens: 10,
    reasoningTokens: 0,
  };
  const output = (reasoningTokens: number) =>
    tokenTypeSegments({ ...tokens, reasoningTokens })
      .slice(3)
      .filter((segment) => segment.Value > 0)
      .map((segment) => [segment.Label, segment.Value]);
  expect(output(0)).toEqual([["Output", 10]]);
  expect(output(4)).toEqual([
    ["Thinking", 4],
    ["Other output", 6],
  ]);
});

it("names hours by the time format, and dates the two ends that share a name", () => {
  const hours = [
    "2026-12-27T14:00:00.000Z",
    "2026-12-28T09:00:00.000Z",
    "2026-12-28T14:00:00.000Z",
  ];
  const labels = (shown: string[], hour12: boolean) =>
    shown.map((hour) => hourRowLabel(hour, shown, "UTC", hour12));
  expect(labels(hours.slice(1), true)).toEqual(["9 AM", "2 PM"]);
  expect(labels(hours.slice(1), false)).toEqual(["09:00", "14:00"]);
  const [first, middle, last] = labels(hours, false);
  expect(middle).toBe("09:00");
  expect(first).toContain("27");
  expect(last).toContain("28");
});
