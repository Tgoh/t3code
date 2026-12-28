import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import type { IScheduledTaskList } from "./Infrastructure/scheduledTasks";
import OpenThread from "./OpenThread";
import { TaskTitles } from "./TaskTitles";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { commandItem, emptyProjection, localRow, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";
import { TimelineRow } from "./TimelineRows";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  return () => vi.unstubAllGlobals();
});

async function shown(fields: Record<string, unknown>, tasks: { id: string; title: string }[] = []) {
  const list = { Data: { tasks }, Error: null } as unknown as IScheduledTaskList;
  const server = await connect({ resources: { exposes: { "TaskTitles/List": list } } });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: { ...snapshot.config, environment: { capabilities: {} } },
  });
  await server.open();
  const items = [
    { ...commandItem("said", "run-1", 1), type: "user_message", messageId: "m-1", ...fields },
  ];
  await server.sendThread(
    snapshotOf(
      {
        ...emptyProjection(),
        turnItems: items,
        visibleTurnItems: items.map((item, index) => localRow(item as never, index)),
      } as never,
      1,
    ),
  );
  await server.sendThread({ kind: "synchronized" });
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <FolderCatalog>
                <TaskTitles>
                  <TimelineRow id="said" meta={false} />
                </TaskTitles>
              </FolderCatalog>
            </OpenThread>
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
  const settle = async () => {
    flush();
    await settled();
    flush();
  };
  await settle();
  return { server, host, settle };
}

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find((held) => held.textContent?.includes(text));

describe("an automation's message", () => {
  const sent = { text: "Run the sync\nsteps", attachments: [], scheduledTaskId: "task-1" };

  it("is named after its scheduled task, and opens the Scheduled tasks page", async () => {
    const { server, host, settle } = await shown(sent, [{ id: "task-1", title: "Nightly sync" }]);
    expect(button(host, "Nightly sync")).toBeDefined();
    expect(button(host, "Run the sync")).toBeUndefined();
    button(host, "Nightly sync")!.click();
    await settle();
    button(host, "Open automation")!.click();
    await settle();
    expect(server.environment().Local.ScheduledTasksPage).not.toBeNull();
  });

  it("keeps its first line when the task is gone", async () => {
    const { host } = await shown(sent, [{ id: "other", title: "Other" }]);
    expect(button(host, "Run the sync")).toBeDefined();
  });
});

describe("a guest's message", () => {
  it("shows the guest's name and own words", async () => {
    const { host } = await shown({
      text: "Sam says: hi there",
      attachments: [],
      context: {
        version: 1,
        records: [],
        guest: { guestMessageId: "g", name: "Sam", text: "hi there" },
      },
    });
    expect(host.textContent).toContain("Sam (guest)");
    expect(host.textContent).toContain("hi there");
    expect(host.textContent).not.toContain("Sam says");
  });
});
