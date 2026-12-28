import type { ProviderRuntimeModeLimit } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { type IPickerTarget, ModelPicker, PermissionsChip } from "./ComposerMenus";
import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
// The menu imports this lazily, which would count against its test's time limit.
import "./ProviderSetupDialog";
import { configSnapshot, connect, replayProvider, wireProvider } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = () => {};
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
};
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

async function menus(
  config: ReturnType<typeof configSnapshot>,
  limitsIn?: (cwd: string) => ProviderRuntimeModeLimit[],
) {
  const server = await connect({
    address: "thread-1",
    commands: {
      scanFolder: () => null,
      modeLimits: ({ Cwd }) => limitsIn!(Cwd),
    },
  });
  await server.sendConfig(config);
  const projection = emptyProjection();
  await server.sendThread(
    snapshotOf(
      limitsIn === undefined
        ? projection
        : { ...projection, thread: { ...projection.thread, worktreePath: "/repo" } },
      1,
    ),
  );
  const [target, setTarget] = createSignal<IPickerTarget | null>(null);
  const [open, setOpen] = createSignal(false);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <FolderCatalog>
              <ModelPicker target={target()} onTarget={setTarget} />
              <PermissionsChip open={open()} onOpenChange={setOpen} />
            </FolderCatalog>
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

it("lists a provider that can't be used, with why, and sets it up in a dialog over the thread", async () => {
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
  button(/^Open provider setup$/)!.click();
  const dialog = await vi.waitFor(() => {
    flush();
    const found = document.querySelector("dialog[open]");
    expect(found?.textContent).toContain("Set up Codex");
    return found!;
  });
  expect(button(/^Model:/)!.getAttribute("aria-expanded")).toBe("false");
  expect(at.server.environment().Local.View).toBeNull();
  [...dialog.querySelectorAll("button")]
    .find((held) => held.textContent === "Provider settings")!
    .click();
  await vi.waitFor(() =>
    expect(at.server.environment().Local.View).toMatchObject({
      Kind: "settings",
      Page: "providers",
    }),
  );
});

it("adds a provider from the menu, unless the policy allows none", async () => {
  const snapshot = configSnapshot([replayProvider()]);
  const at = await menus(snapshot);
  await at.openPicker();
  expect(button(/^Add provider$/)).toBeDefined();
  Object.assign(snapshot.config, {
    managedPolicy: {
      organization: "Example Corp",
      lockedSettings: [],
      limits: { providers: { allowedDrivers: [] } },
    },
  });
  await at.server.sendConfig(snapshot);
  flush();
  expect(button(/^Add provider$/)).toBeUndefined();
});

it("offers setup in place of the model when no provider can be used", async () => {
  await menus(configSnapshot([replayProvider({ enabled: false })]));
  expect(button(/^No provider available$/)!.disabled).toBe(true);
  expect(button(/^Model:/)).toBeUndefined();
});

it("greys out a mode the provider can't run in this folder, with the reason", async () => {
  const asked: string[] = [];
  const codex = wireProvider("codex", [{ slug: "gpt", name: "GPT" }]);
  const at = await menus(configSnapshot([codex]), (cwd) => {
    asked.push(cwd);
    return [{ mode: "auto", reason: "project-settings" }];
  });
  await at.openPermissions();
  expect(new Set(asked)).toEqual(new Set(["/repo"]));
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
  const auto = items.find((item) => item.getAttribute("aria-label") === "Auto")!;
  expect(items.filter((item) => item.getAttribute("aria-disabled") === "true")).toEqual([auto]);
  expect(document.getElementById(auto.getAttribute("aria-describedby")!)!.textContent).toBe(
    "This project's Claude settings turn auto mode off.",
  );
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
