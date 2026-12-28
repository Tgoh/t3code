import { render } from "@solidjs/web";
import { CALM_HOST_PRESSURE, type HostPressure, ThreadId } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import { pressureNote } from "./hostPressure";
import { HostPressureWarning } from "./HostPressureWarning";
import type { IForceStop } from "./Infrastructure/commandEffects";
import Shell from "./Shell";
import { configSnapshot, connect, replayProvider } from "./testing/server";

Element.prototype.getAnimations = () => [];
window.matchMedia = () =>
  ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never;

const GIB = 1024 ** 3;
const heavy = (threadId: string | null, memoryBytes: number) => ({
  threadId: threadId === null ? null : ThreadId.make(threadId),
  agent: "claude",
  memoryBytes,
  cpuCores: 2,
});
const strained: HostPressure = {
  ...CALM_HOST_PRESSURE,
  memory: "severe",
  disk: "severe",
  diskFreeBytes: 3 * GIB,
  heaviestAgents: [heavy("a", 4 * GIB), heavy(null, 2 * GIB)],
  severeSince: { memory: 1, disk: 2 },
};

async function footer() {
  const stopped: IForceStop[] = [];
  const server = await connect({
    commands: {
      forceStop: (target) => {
        stopped.push(target);
        return { Outcome: "killed", SharedWith: 0 };
      },
    },
  });
  const { config, ...snapshot } = configSnapshot([replayProvider()]);
  const environment = { capabilities: { hostPressure: true, threadForceStop: true } };
  await server.sendConfig({ ...snapshot, config: { ...config, environment } });
  await server.sendShell({
    kind: "snapshot",
    sequence: 1,
    snapshot: { projects: [], threads: [{ id: "a", title: "Alpha", projectId: "p-1" }] },
  } as never);
  const push = async (payload: HostPressure) => {
    await server.sendConfig({ version: 1, type: "hostPressureUpdated", payload });
    flush();
  };
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Shell value={server.environment().Replica.Shell}>
            <HostPressureWarning class="" />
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
  const icon = () => host.querySelector("button");
  const popup = () => document.querySelector("[role=dialog]");
  const press = async (label: string) => {
    const button = [...(popup()?.querySelectorAll("button") ?? [])].find(
      (held) => held.textContent?.trim() === label,
    );
    expect(button, `the ${label} button`).toBeDefined();
    button!.click();
    flush();
    await settled();
    flush();
  };
  const open = () => {
    icon()!.click();
    flush();
  };
  return { server, stopped, push, icon, popup, press, open };
}

it("warns only while the machine is short, naming each shortage and its heaviest agents", async () => {
  const { stopped, push, icon, popup, press, open } = await footer();
  expect(icon()).toBeNull();
  await push(strained);
  open();
  expect(icon()!.getAttribute("aria-label")).not.toMatch(/[{}]/);
  expect([...popup()!.querySelectorAll("h2")]).toHaveLength(2);
  expect(popup()!.textContent).toContain("3.00 GB");
  expect(popup()!.textContent).toContain("Alpha");
  expect(popup()!.textContent).toContain("claude (shared)");
  await press("Force stop");
  expect(stopped).toMatchObject([{ ThreadId: "a", RunId: null }]);
  await push(CALM_HOST_PRESSURE);
  expect(icon()).toBeNull();
});

it("stays dismissed until the shortage clears, and warns again at the next one", async () => {
  const { server, push, icon, press, open } = await footer();
  await push(strained);
  open();
  await press("Until it clears");
  expect(icon()).toBeNull();
  expect(server.environment().Local.Preferences.PressureDismissals).toHaveLength(2);
  await push({ ...strained, severeSince: { memory: 9, disk: 2 } });
  expect(icon()).not.toBeNull();
});

it("marks only the threads whose agents weigh most, by what the machine is short of", () => {
  expect(pressureNote(strained, "a")).toMatch(/^Using 4.* while this machine is low on memory\./);
  expect(pressureNote(strained, "b")).toBeNull();
  expect(pressureNote({ ...strained, memory: "none", cpu: "severe" }, "a")).toMatch(
    /^Using 2 cores while this machine is overloaded\./,
  );
  expect(pressureNote({ ...strained, memory: "none" }, "a")).toBeNull();
  expect(pressureNote(undefined, "a")).toBeNull();
});
