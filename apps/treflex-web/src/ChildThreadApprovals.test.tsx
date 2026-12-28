import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { ChildThreadApprovals, PRESS_GUARD_MS } from "./ChildThreadApprovals";
import Environment from "./Environment";
import type { IRespondRequest } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import {
  emptyProjection,
  snapshotOf,
  thread,
  THREAD_ID,
  waitingOnApprovals,
} from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

const row = (id: string, extra: object = {}) => ({
  ...thread(id),
  title: id,
  status: "completed",
  latestRunId: "run-1",
  activeRunId: null,
  pendingRuntimeRequest: null,
  ...extra,
});

const agent = (asking: boolean, parentThreadId = THREAD_ID) =>
  row("agent", {
    status: "running",
    lineage: { rootThreadId: THREAD_ID, parentThreadId, relationshipToParent: "subagent" },
    pendingRuntimeRequest: asking
      ? { id: "a", kind: "command", createdAt: "2026-01-01T00:00:00.000Z" }
      : null,
  });

/** An open thread, with the approvals of its subagent on screen. */
async function parentOf(child: object, refuse = () => {}) {
  const answers: Partial<IRespondRequest>[] = [];
  const server = await connect({
    commands: {
      respondRequest: ({ ThreadId, RequestId, Decision }) => {
        refuse();
        answers.push({ ThreadId, RequestId, Decision });
      },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
      threads: [row(THREAD_ID), child],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await settled();
  let sequence = 1;
  const update = async (next: object) => {
    sequence += 1;
    await server.sendShell({
      kind: "thread.updated",
      sequence,
      location: "active",
      thread: next,
    } as unknown as IWireShellItem);
    await settled();
    flush();
  };
  const held = () => server.environment().Replica.OpenThreads["agent"];
  const deliver = async (message: object) => {
    await fireResource(server.runtime, held()!, "Thread/Stream", message as never);
    await settled();
    flush();
  };
  const ask = async (...ids: string[]) => {
    await deliver({ Item: snapshotOf(waitingOnApprovals(ids), sequence) });
    await deliver({ Item: { kind: "synchronized" } });
  };
  const streaming = () =>
    server.runtime
      .resources()
      .some((resource) => resource.key === "Thread/Stream" && resource.ownerId === held()?.$Id);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <ChildThreadApprovals />
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const cards = () =>
    [...host.querySelectorAll("section")].map((card) => card.getAttribute("aria-label"));
  const press = async (label: string) => {
    [...host.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
    await settled();
    flush();
  };
  return { server, answers, update, held, deliver, ask, streaming, host, cards, press };
}

it("follows a subagent's thread only while it asks for approval", async () => {
  const at = await parentOf(agent(false));
  expect(at.held()).toBeUndefined();
  await at.update(agent(true));
  expect(at.streaming()).toBe(true);
  await at.ask("a");
  expect(at.cards()).toEqual(["Approval from agent"]);
  expect(at.host.textContent).toContain("rm -rf build");

  await at.update(agent(false));
  expect(at.cards()).toEqual([]);
  expect(at.streaming()).toBe(false);

  await at.update(agent(true));
  expect(at.streaming()).toBe(true);
  expect(at.cards(), "the request answered before the stream closed").toEqual([]);
});

it("leaves alone a subagent of another thread, and one the server no longer has", async () => {
  const elsewhere = await parentOf(agent(true, "other"));
  expect(elsewhere.held()).toBeUndefined();

  const at = await parentOf(agent(true));
  await at.deliver({ Missing: true });
  expect(at.held()).toBeUndefined();
});

it("keeps the card, with the reason, when an answer is refused", async () => {
  using clock = vi.spyOn(performance, "now");
  clock.mockReturnValue(10_000);
  const at = await parentOf(agent(true), () => {
    throw serverFailure("The run has ended.");
  });
  await at.ask("a");
  clock.mockReturnValue(10_000 + PRESS_GUARD_MS);
  await at.press("Approve");
  expect(at.host.querySelector('[role="alert"]')?.textContent).toBe("The run has ended.");
  expect(at.cards()).toEqual(["Approval from agent"]);
});

it("ignores a press that lands as a card appears or moves", async () => {
  using clock = vi.spyOn(performance, "now");
  const at = await parentOf(agent(true));
  clock.mockReturnValue(10_000);
  await at.ask("a", "b");
  await at.press("Approve");
  expect(at.answers).toEqual([]);

  clock.mockReturnValue(10_000 + PRESS_GUARD_MS);
  await at.press("Approve");
  expect(at.answers).toEqual([{ ThreadId: "agent", RequestId: "a", Decision: "accept" }]);

  await at.ask("b");
  await at.press("Approve");
  expect(at.answers).toHaveLength(1);
  clock.mockReturnValue(10_000 + 2 * PRESS_GUARD_MS);
  await at.press("Decline");
  expect(at.answers[1]).toEqual({ ThreadId: "agent", RequestId: "b", Decision: "decline" });
});
