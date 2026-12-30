import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import Shell from "./Shell";
import { connect } from "./testing/server";
import { ThreadCard } from "./ThreadCard";

const STARTED = "2026-01-01T00:00:00.000Z";

async function card() {
  const server = await connect();
  let sequence = 0;
  const send = async (status: string, goal: string | null, extra: object = {}) => {
    sequence += 1;
    const thread = {
      id: "t-1",
      projectId: "p-1",
      title: "Ship it",
      status,
      latestRunId: "run-1",
      activeRunId: "run-1",
      latestRunRequestedAt: STARTED,
      latestRunStartedAt: STARTED,
      pendingRuntimeRequest: null,
      updatedAt: STARTED,
      modelSelection: { instanceId: "devReplay", model: "showcase" },
      lineage: { rootThreadId: "t-1", parentThreadId: null, relationshipToParent: null },
      goal: goal === null ? null : { objective: "Ship it", status: goal },
      ...extra,
    };
    await server.sendShell({
      kind: "snapshot",
      snapshot: { snapshotSequence: sequence, projects: [], threads: [thread] },
    } as unknown as IWireShellItem);
    flush();
  };
  await send("running", null);
  const host = document.body.appendChild(document.createElement("div"));
  const thread = () => server.environment().Replica.Shell.Threads["t-1"]!;
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Shell value={server.environment().Replica.Shell}>
            <ThreadCard
              thread={thread()}
              section="active"
              compact
              showProvider={false}
              renaming={false}
              second={Date.parse(STARTED) + 65_000}
              onMenu={() => {}}
              onRenameEnd={() => {}}
            />
          </Shell>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  return {
    send,
    text: () => host.textContent ?? "",
    titleMuted: () => host.querySelector("span.line-clamp-2")!.hasAttribute("data-muted"),
  };
}

it("a row waiting on background work mutes its title only once its reply is read", async () => {
  const { send, text, titleMuted } = await card();
  expect(titleMuted()).toBe(true);
  const over = (lastVisitedAt: string) =>
    send("completed", null, {
      activeRunId: null,
      latestRunCompletedAt: STARTED,
      lastVisitedAt,
      pendingBackgroundTasks: [{ taskId: "b", kind: "command", description: "Run the tests" }],
    });
  await over("2025-12-31T00:00:00.000Z");
  expect(text()).toContain("Waiting");
  expect(titleMuted()).toBe(false);
  await over("2026-01-02T00:00:00.000Z");
  expect(text()).toContain("Waiting");
  expect(titleMuted()).toBe(true);
});

it("a row says Goal in place of Working only while its thread works towards an active goal", async () => {
  const { send, text } = await card();
  expect(text()).toContain("Working 1m");
  await send("running", "active");
  expect(text()).toContain("Goal 1m");
  expect(text()).not.toContain("Working");
  await send("running", "paused");
  expect(text()).toContain("Working 1m");
  await send("preparing", "active");
  expect(text()).toContain("Setting up");
  expect(text()).not.toContain("Goal");
});
