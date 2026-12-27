import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { type IPickerTarget, ModelPicker, PermissionsChip } from "./ComposerMenus";
import Environment from "./Environment";
import { configSnapshot, connect, replayProvider, wireProvider } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = () => {};
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
})) as never;

async function menus(config: ReturnType<typeof configSnapshot>) {
  const server = await connect({ address: "thread-1" });
  await server.sendConfig(config);
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const [target, setTarget] = createSignal<IPickerTarget | null>(null);
  const [open, setOpen] = createSignal(false);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <ModelPicker target={target()} onTarget={setTarget} />
            <PermissionsChip open={open()} onOpenChange={setOpen} />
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
  flush();
  return {
    server,
    openPicker: async () => {
      setTarget({ At: "models" });
      flush();
      await settled();
      flush();
    },
    openPermissions: async () => {
      setOpen(true);
      flush();
      await settled();
      flush();
    },
  };
}

const button = (label: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>("button:not([hidden])")].find((held) =>
    label.test(held.getAttribute("aria-label") ?? held.textContent),
  );

it("lists a provider that can't be used, with why, and leads to its settings when it needs setup", async () => {
  const at = await menus(
    configSnapshot([
      replayProvider(),
      wireProvider("claudeAgent", [], { displayName: "Claude", status: "error" }),
      wireProvider("codex", [{ slug: "gpt", name: "GPT" }], {
        displayName: "Codex",
        status: "error",
        auth: { status: "unauthenticated" },
        setup: { canAuthenticate: true, canInstall: true },
      }),
    ]),
  );
  await at.openPicker();
  expect(button(/^Claude: Unavailable/)!.disabled).toBe(true);
  button(/^Codex: Unavailable/)!.click();
  flush();
  expect(document.body.textContent).toContain("Open provider setup to sign in.");
  expect(document.body.textContent).not.toContain("No models found");
  button(/^Open provider settings$/)!.click();
  await vi.waitFor(() =>
    expect(at.server.environment().Local.View).toMatchObject({
      Kind: "settings",
      Page: "providers",
    }),
  );
});

it("offers setup in place of the model when no provider can be used", async () => {
  await menus(configSnapshot([replayProvider({ enabled: false })]));
  expect(button(/^No provider available$/)!.disabled).toBe(true);
  expect(button(/^Model:/)).toBeUndefined();
});

it("keeps a mode the policy forbids listed but not pickable, with the reason", async () => {
  const snapshot = configSnapshot([replayProvider()]);
  Object.assign(snapshot.config, {
    managedPolicy: {
      organization: "Example Corp",
      lockedSettings: [],
      limits: { maxRuntimeMode: "auto-accept-edits" },
    },
  });
  const at = await menus(snapshot);
  await at.openPermissions();
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
  expect(items.map((item) => item.getAttribute("aria-disabled") === "true")).toEqual([
    false,
    false,
    true,
    true,
  ]);
  const describedBy = items[3]!.getAttribute("aria-describedby")!;
  expect(document.getElementById(describedBy)!.textContent).toContain("Example Corp");
  const before = at.server.session().RuntimeMode;
  items[3]!.click();
  await settled();
  expect(at.server.session().RuntimeMode).toBe(before);
});
