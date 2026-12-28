import type { WorkflowRunNode } from "@t3tools/client-runtime/workflows";
import { describe, expect, it } from "vite-plus/test";

import { minuteAt, workflowRun } from "./testing/workflows";
import { runPhase } from "./workflowInbox";

describe("a run's phase", () => {
  it("says a run that has long said it's working may be stalled", () => {
    const node: WorkflowRunNode = {
      run: workflowRun("a", "Fix", {
        status: "running",
        progress: {
          done: 1,
          step: { name: "run-tests", kind: "step", startedAt: minuteAt(1) },
        } as never,
      }),
      questions: [],
      children: [],
    };
    const now = Date.parse(minuteAt(10));
    expect(runPhase(node, now).Text).toBe("run tests");
    expect(runPhase(node, now + 10 * 60_000)).toMatchObject({
      Text: "run tests · may be stalled",
      Tone: "input",
      Since: minuteAt(1),
    });
  });
});
