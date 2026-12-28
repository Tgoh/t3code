import { waitingOnSubagentsLabel } from "@t3tools/client-runtime/state/subagentRuntime";
import { describe, expect, it } from "vite-plus/test";

import type { IWireTurnItem } from "./Infrastructure/wire";
import type { ISubagent } from "./subagents";
import { THREAD_ID } from "./testing/threadFixture";
import { currentActivity, REPLYING } from "./turnActivity";

function item(
  type: IWireTurnItem["type"],
  id: string,
  fields: Record<string, unknown> = {},
): IWireTurnItem {
  return {
    id,
    threadId: THREAD_ID,
    runId: "run-1",
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed",
    title: null,
    startedAt: "2026-06-20T00:00:00.000Z",
    completedAt: null,
    updatedAt: "2026-06-20T00:00:00.000Z",
    type,
    ...fields,
  } as unknown as IWireTurnItem;
}

const running = (id: string, fields: Record<string, unknown> = {}) =>
  item("subagent", id, {
    status: "running",
    subagentId: id,
    childThreadId: `child-${id}`,
    ...fields,
  });

function activity(items: IWireTurnItem[], subagents: Record<string, object> = {}) {
  return currentActivity({
    Count: items.length,
    ItemAt: (index) => items[index],
    RunId: "run-1",
    Subagents: subagents as unknown as Record<string, ISubagent>,
    WorkspaceRoot: undefined,
    WindowsHost: false,
  });
}

describe("the turn's current activity", () => {
  it("waits on running subagents past the run's own finished reply", () => {
    const reply = item("assistant_message", "a", { text: "Started them", streaming: false });
    expect(activity([running("s1"), running("s2"), reply])).toBe(waitingOnSubagentsLabel(2));
  });

  it("says nothing while the reply streams, and has no label once it's written", () => {
    const reply = (streaming: boolean) => item("assistant_message", "a", { text: "So", streaming });
    expect(activity([reply(true)])).toBe(REPLYING);
    expect(activity([reply(false)])).toBeNull();
  });

  it("looks past a delegate_task call whose app-owned child has its own card", () => {
    const delegate = item("dynamic_tool", "d", {
      toolName: "delegate_task",
      input: {},
      output: { taskId: "s1" },
    });
    expect(
      activity([running("s1"), delegate], { s1: { origin: "app_owned", runId: "run-1" } }),
    ).toBe(waitingOnSubagentsLabel(1));
  });

  it("counts follow-ups to one linked thread once", () => {
    const remoteChild = { environmentId: "env-2", threadId: "there", label: "Laptop" };
    expect(
      activity([
        running("s1", { childThreadId: null, remoteChild }),
        running("s2", { childThreadId: null, remoteChild }),
      ]),
    ).toBe(waitingOnSubagentsLabel(1));
  });

  it("finds a thought's latest heading past the preview's length", () => {
    const text = `**Reading the code**\n\n${"Reading. ".repeat(1200)}\n\n**Checking the tests**\n\nThen more.`;
    expect(activity([item("reasoning", "r", { text, status: "running" })])).toBe(
      "Checking the tests",
    );
  });
});
