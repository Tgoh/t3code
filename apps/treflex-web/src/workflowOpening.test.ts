import { fireResource, settled } from "treflex";
import { expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import type { IWireProjection } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import { emptyProjection, message, snapshotOf, thread, THREAD_ID } from "./testing/threadFixture";
import { scriptMarkdown, workflowOpening } from "./workflowOpening";

const SCRIPT = 'export const meta = { name: "review" };';
const PARENT = "parent";

function childProjection(text: string): IWireProjection {
  return {
    ...emptyProjection(),
    thread: {
      ...thread(),
      creationSource: "provider",
      lineage: {
        rootThreadId: PARENT,
        parentThreadId: PARENT,
        relationshipToParent: "subagent",
      },
    },
    messages: [{ ...message("m1", "run-1", text), role: "user" }],
  } as unknown as IWireProjection;
}

const coordinator = (state: string) => ({
  id: "task",
  threadId: PARENT,
  childThreadId: THREAD_ID,
  driver: "claudeAgent",
  providerInstanceId: "claude",
  origin: "provider_native",
  title: "Reviews the changes",
  prompt: SCRIPT,
  status: "running",
  result: null,
  startedAt: "2026-06-20T00:00:00.000Z",
  completedAt: null,
  updatedAt: "2026-06-20T00:00:00.000Z",
  workflow: {
    name: "review",
    phases: [{ index: 0, title: "Review" }],
    agents: [{ index: 0, label: "bugs", state, phaseIndex: 0 }],
  },
});

const parentProjection = (state: string) =>
  ({
    ...emptyProjection(),
    thread: thread(PARENT),
    subagents: [coordinator(state)],
  }) as unknown as IWireProjection;

async function opened(text: string) {
  const server = await connect({ commands: { threadTitles: () => ({ Titles: {} }) } });
  await server.open();
  await server.sendThread(snapshotOf(childProjection(text), 1));
  await settled();
  const held = (id: string) => server.environment().Replica.OpenThreads[id];
  const streaming = (id: string) =>
    server.runtime
      .resources()
      .some((resource) => resource.key === "Thread/Stream" && resource.ownerId === held(id)?.$Id);
  const sendParent = async (state: string, sequence: number) => {
    await fireResource(server.runtime, held(PARENT)!, "Thread/Stream", {
      Item: snapshotOf(parentProjection(state), sequence),
    } as never);
    await settled();
  };
  const opening = () => workflowOpening(held(THREAD_ID)!, held(PARENT));
  return { server, held, streaming, sendParent, opening };
}

it("reads the parent of a workflow's thread while it's open, for how its agents stand", async () => {
  const at = await opened(SCRIPT);
  expect(at.streaming(PARENT)).toBe(true);
  expect(at.opening()).toMatchObject({ messageId: "m1", script: SCRIPT, name: null, group: null });

  await at.sendParent("running", 1);
  expect(at.opening()).toMatchObject({ name: "review", description: "Reviews the changes" });
  expect(at.opening()?.group?.phases[0]).toMatchObject({ title: "Review", settledCount: 0 });

  await at.sendParent("completed", 2);
  expect(at.opening()?.group?.phases[0]).toMatchObject({ settledCount: 1 });

  await at.server.runtime.dispatch(selectThread, at.server.environment(), "elsewhere");
  await settled();
  expect(at.streaming(PARENT)).toBe(false);
});

it("leaves an ordinary subagent's prompt and its parent alone", async () => {
  const at = await opened("Look for tests that sleep");
  expect(at.held(PARENT)).toBeUndefined();
  expect(at.opening()).toBeNull();
});

it("fences a script so that backticks inside it can't end the block", () => {
  expect(scriptMarkdown("a = `x`;\n// ```` \n")).toBe("`````javascript\na = `x`;\n// ````\n`````");
});
