import { expect, it } from "vite-plus/test";

import { likelyWait } from "./likelyWait";

const reads = (description: string | undefined, extra: object = {}) =>
  likelyWait({ taskId: "b", kind: "command", description, ...extra } as never);

it.each([
  ["Try each suspected bug in a throwaway Chromium", true],
  ["Run the client's tests", true],
  ["Run typecheck, tests, build and lint on the preview tabs", true],
  ["Remove the merged worktree, keeping its branch", true],
  ["Start my own test server and stock client", false],
  ["Run composer version A's test client on 5736", false],
  ["Serve the test pages and the probe", false],
  ["Restart the proxy that puts the stub into every page", false],
  ["Run the stand-in hub on port 13791", false],
  ["Watch the build", false],
  ["pnpm dev", false],
  [" ", false],
  [undefined, false],
])("reads a command named %j as work that ends by itself: %s", (description, wait) => {
  expect(reads(description)).toBe(wait);
});

it("leaves out what isn't a command the agent ran", () => {
  expect(reads("Run the tests", { kind: "monitor" })).toBe(false);
  expect(reads("Scheduled job (0 9 * * *)", { taskId: "claude-session-cron:1" })).toBe(false);
});
