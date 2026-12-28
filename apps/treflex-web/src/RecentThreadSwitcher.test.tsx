import { render } from "@solidjs/web";
import { flush, useContext } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment, { selectThread } from "./Environment";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { NavigationContext } from "./navigation";
import { RecentThreadSwitcher } from "./RecentThreadSwitcher";
import { openView } from "./Settings";
import { configSnapshot, connect, replayProvider } from "./testing/server";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => vi.useRealTimers());

const row = (id: string, day: number, more: Partial<IWireThreadShell> = {}) =>
  ({
    id,
    projectId: "p-1",
    title: `Thread ${id}`,
    status: "idle",
    latestRunId: null,
    pendingRuntimeRequest: null,
    updatedAt: `2026-01-0${day}T00:00:00.000Z`,
    latestUserMessageAt: `2026-01-0${day}T00:00:00.000Z`,
    modelSelection: { instanceId: "devReplay", model: "showcase" },
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...more,
  }) as unknown as IWireThreadShell;

function press(type: "keydown" | "keyup", key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  flush();
  return event;
}
const tab = (shiftKey = false) => press("keydown", "Tab", { ctrlKey: true, shiftKey });

async function switcher() {
  const server = await connect({ allowFailures: true });
  const { config, ...snapshot } = configSnapshot([replayProvider()]);
  const environment = { platform: { os: "linux", arch: "x64" } };
  await server.sendConfig({ ...snapshot, config: { ...config, environment } });
  const threads = [row("a", 1), row("b", 2), row("c", 3), row("d", 4)];
  await server.sendShell({
    kind: "snapshot",
    sequence: 1,
    snapshot: { projects: [], threads },
  } as never);
  const select = async (threadId: string) => {
    await server.runtime.dispatch(selectThread, server.envId(), threadId);
    flush();
  };
  const Mounted = () => {
    const navigation = useContext(NavigationContext);
    return (
      <NavigationContext
        value={{
          ...navigation,
          goToThread: (threadId) => void select(threadId),
          command: (event) =>
            event.key === "Tab" && event.ctrlKey
              ? event.shiftKey
                ? "thread.recent.previous"
                : "thread.recent.next"
              : event.key === "F8"
                ? "thread.recent.next"
                : null,
        }}
      >
        <RecentThreadSwitcher state={server.environment().Replica.Shell} />
      </NavigationContext>
    );
  };
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Mounted />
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
  for (const id of ["a", "b", "c"]) await select(id);
  return {
    server,
    select,
    host,
    selected: async () => {
      await settled();
      flush();
      return server.environment().Local.SelectedThreadId;
    },
    rows: () =>
      [...host.querySelectorAll('[role="option"]')].map(
        (held) =>
          `${held.getAttribute("aria-label")!.split(",")[0]}${held.getAttribute("aria-selected") === "true" ? " *" : ""}`,
      ),
    wait: () => {
      vi.advanceTimersByTime(200);
      flush();
    },
  };
}

it("goes back and forth between two threads on a tap, without showing the list", async () => {
  const at = await switcher();
  expect(tab().defaultPrevented).toBe(true);
  press("keyup", "Control");
  expect(await at.selected()).toBe("b");
  at.wait();
  expect(at.rows()).toEqual([]);
  tab();
  press("keyup", "Control");
  expect(await at.selected()).toBe("c");
});

it("lists this window's visits and then other threads while Ctrl is held, and opens the row it's let go on", async () => {
  const at = await switcher();
  tab();
  at.wait();
  expect(at.rows()).toEqual(["Thread c", "Thread b *", "Thread a", "Thread d"]);
  expect(at.host.querySelector("[aria-live]")?.textContent).toMatch(/^Thread b,.*2 of 4$/);
  tab();
  tab();
  expect(at.rows().at(-1)).toBe("Thread d *");
  tab(true);
  press("keyup", "Control");
  expect(at.rows()).toEqual([]);
  expect(await at.selected()).toBe("a");
});

it("closes without moving on Escape, on a press outside and when the window loses focus", async () => {
  const at = await switcher();
  const leave = [
    () => press("keydown", "Escape", { ctrlKey: true }),
    () =>
      at.host
        .querySelector("[aria-live] + div")!
        .dispatchEvent(new Event("pointerdown", { bubbles: true })),
    () => window.dispatchEvent(new Event("blur")),
  ];
  for (const close of leave) {
    tab();
    at.wait();
    expect(at.rows()).toHaveLength(4);
    close();
    flush();
    expect(at.rows()).toEqual([]);
    press("keyup", "Control");
    expect(await at.selected()).toBe("c");
  }
});

it("returns to the thread a page covers", async () => {
  const at = await switcher();
  await at.server.runtime.dispatch(openView, at.server.envId(), { Kind: "usage" });
  flush();
  tab();
  press("keyup", "Control");
  expect(await at.selected()).toBe("c");
  expect(at.server.environment().Local.View).toBeNull();
});

it("switches at once on a shortcut without Ctrl, and leaves out a thread archived since", async () => {
  const at = await switcher();
  await at.server.sendShell({
    kind: "thread.updated",
    sequence: 2,
    thread: row("b", 2, { archivedAt: "2026-01-05T00:00:00.000Z" }),
  } as never);
  flush();
  press("keydown", "F8");
  expect(await at.selected()).toBe("a");
});
