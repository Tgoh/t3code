import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { FOCUS_OPEN_COMPOSER_EVENT } from "./composerFocus";
import Environment from "./Environment";
import { configSnapshot, connect, wireProvider } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import { ThreadBanners } from "./ThreadBanners";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations = () => [];

type IExtra = NonNullable<Parameters<typeof wireProvider>[2]>;

const CAN_SET_UP = { canAuthenticate: true, canInstall: true };

/** An open thread whose provider, Codex, reports `extra`. */
async function banners(extra: IExtra) {
  const checked: unknown[] = [];
  const server = await connect({
    address: "thread-1",
    commands: { checkProviders: (effect) => void checked.push(effect.InstanceId) },
  });
  const report = async (next: IExtra) => {
    await server.sendConfig(
      configSnapshot([wireProvider("codex", [], { displayName: "Codex", ...next })]),
    );
    flush();
  };
  await report(extra);
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const mount = () => {
    const host = document.body.appendChild(document.createElement("div"));
    const dispose = render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ThreadSession value={server.session()}>
              <ThreadBanners />
            </ThreadSession>
          </Environment>
        </TreflexProvider>
      ),
      host,
    );
    flush();
    const close = () => {
      dispose();
      host.remove();
    };
    onTestFinished(close);
    return { host, close };
  };
  const press = async (host: HTMLElement, label: string) => {
    [...host.querySelectorAll("button")]
      .find((held) => (held.getAttribute("aria-label") ?? held.textContent) === label)!
      .click();
    await settled();
    flush();
  };
  return { checked, report, mount, press };
}

it("reports a provider's problem until it's dismissed, in every view, and again once it changes", async () => {
  const at = await banners({ status: "error", message: "Could not start." });
  const first = at.mount();
  const alert = () => first.host.querySelector('[role="alert"]')?.textContent;
  expect(alert()).toContain("Codex provider status");
  expect(alert()).toContain("Could not start.");
  expect(alert()).not.toContain("Open provider setup");
  await at.press(first.host, "Refresh Codex provider status");
  expect(at.checked).toEqual(["codex"]);

  const asked = vi.fn();
  window.addEventListener(FOCUS_OPEN_COMPOSER_EVENT, asked, { once: true });
  first.host.querySelector<HTMLElement>('[aria-label="Dismiss Codex provider error"]')!.focus();
  await at.press(first.host, "Dismiss Codex provider error");
  expect(alert()).toBeUndefined();
  expect(asked).toHaveBeenCalledOnce();
  first.close();
  const second = at.mount();
  expect(second.host.textContent).toBe("");
  await at.report({ status: "error", message: "Exited." });
  expect(second.host.textContent).toContain("Exited.");
  await at.report({ status: "ready" });
  expect(second.host.textContent).toBe("");
});

it("offers to install or sign in where the server can, once the first check is done", async () => {
  const missing = { installed: false, status: "error", setup: CAN_SET_UP };
  const at = await banners({ ...missing, auth: { status: "unknown" } });
  const { host } = at.mount();
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(
    /^Codex is not set up on .*Set up Codex$/,
  );
  await at.report({ status: "error", auth: { status: "unauthenticated" }, setup: CAN_SET_UP });
  expect(host.textContent).toMatch(/^Codex is not signed in on .*Set up Codex$/);
  await at.report({ status: "error", auth: { status: "unauthenticated" } });
  expect(host.textContent).toContain("Codex is unauthenticated");
});

it("warns about an unsupported version, and calls a broken one an error", async () => {
  const advisory = (status: string) => ({
    version: "1.0.0",
    compatibilityAdvisory: {
      status,
      message: "Use 2.0.0.",
      recommendedVersion: "2.0.0",
      recommendedRange: null,
    },
  });
  const at = await banners(advisory("unsupported"));
  const { host } = at.mount();
  const alert = () => host.querySelector<HTMLElement>("[data-slot=alert]");
  expect(alert()?.textContent).toContain("Codex 1.0.0 is unsupported");
  expect([alert()?.dataset.variant, alert()?.role]).toEqual(["warning", "status"]);
  await at.report(advisory("broken"));
  expect(alert()?.textContent).toContain("Codex 1.0.0 is known to be broken");
  expect(alert()?.dataset.variant).toBe("error");
  await at.report({ ...advisory("unsupported"), status: "disabled" });
  expect(alert()).toBeNull();
});
