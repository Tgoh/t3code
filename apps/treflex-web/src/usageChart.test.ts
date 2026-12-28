import { expect, it } from "vite-plus/test";

import { thinkingTokenSegments, tooltipCorner } from "./usageChart";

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
    thinkingTokenSegments({ ...tokens, reasoningTokens })
      .slice(3)
      .map((segment) => [segment.Label, segment.Value]);
  expect(output(0)).toEqual([["Output", 10]]);
  expect(output(4)).toEqual([
    ["Thinking", 4],
    ["Other output", 6],
  ]);
});
