import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { type ILicenseEntry, readLicenseNotices } from "./Infrastructure/licenses";
import { isServerError, serverFailure } from "./Infrastructure/serverError";
import { openView } from "./Settings";
import { SettingsView } from "./SettingsView";
import { connect } from "./testing/server";

const entry = (name: string, more: Partial<ILicenseEntry> = {}): ILicenseEntry => ({
  bundles: ["web"],
  kind: "package",
  license: "MIT",
  name,
  noticeText: `Notice of ${name}`,
  sourceUrl: null,
  version: "1.0.0",
  ...more,
});

Element.prototype.getAnimations = () => [];
beforeEach(() => {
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
});
afterEach(() => vi.unstubAllGlobals());

async function opened(licenseNotices: () => ILicenseEntry[]) {
  const server = await connect({ commands: { licenseNotices } });
  const show = async (page: string) => {
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: page });
    await settled();
    flush();
  };
  await show("open-source-licenses");
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SettingsView page="open-source-licenses" />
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
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((held) => held.textContent.includes(text))!;
  const press = async (element: HTMLElement) => {
    element.click();
    flush();
    await settled();
    flush();
  };
  return { server, host, button, press, show };
}

describe("the Open source licenses page", () => {
  it("lists the notices under About, opens one at a time, and goes with the page", async () => {
    const app = await opened(() => [entry("alpha"), entry("beta")]);
    expect(app.host.querySelector('[aria-current="page"]')?.textContent).toBe("About");
    expect(app.host.querySelector("h1")?.textContent).toBe("Open source licenses");
    expect(app.host.textContent).toContain("2 notices");
    await app.press(app.button("alpha"));
    expect(app.host.textContent).toContain("Notice of alpha");
    await app.press(app.button("beta"));
    expect(app.button("alpha").getAttribute("aria-expanded")).toBe("false");
    expect(app.host.textContent).toContain("Notice of beta");
    await app.show("about");
    expect(app.server.environment().Local.LicensesPage).toBeNull();
  });

  it("counts what a search finds, and Escape clears it", async () => {
    const app = await opened(() => [entry("alpha"), entry("beta", { license: "ISC" })]);
    await app.press(app.host.querySelector<HTMLElement>('button[aria-label^="Search open"]')!);
    const input = app.host.querySelector<HTMLInputElement>('input[aria-label^="Search open"]')!;
    expect(document.activeElement).toBe(input);
    input.value = "isc";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    expect(app.host.textContent).toContain("1 of 2");
    expect(app.host.textContent).not.toContain("alpha");
    input.value = "nothing";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    expect(app.host.textContent).toContain("No licenses match that search.");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    flush();
    expect(app.host.textContent).toContain("2 notices");
  });

  it("says why a read failed, and tries again", async () => {
    let fails = true;
    const app = await opened(() => {
      if (fails) throw serverFailure("The license manifest took too long to load.");
      return [entry("alpha")];
    });
    expect(app.host.textContent).toContain("Open-source notices are unavailable");
    expect(app.host.textContent).toContain("The license manifest took too long to load.");
    fails = false;
    await app.press(app.button("Try again"));
    expect(app.host.textContent).toContain("1 notice");
    expect(app.host.textContent).not.toContain("unavailable");
  });
});

describe("reading the notices", () => {
  const failure = async (
    respond: () => Promise<Response>,
    signal = new AbortController().signal,
  ) => {
    vi.stubGlobal("fetch", respond);
    const error = await readLicenseNotices(signal).then(
      () => null,
      (thrown: unknown) => thrown,
    );
    expect(isServerError(error)).toBe(true);
    return (error as Error).message;
  };

  it("reports a refusal, a page in place of the file, an unknown format and a timeout", async () => {
    expect(await failure(async () => new Response("", { status: 503 }))).toBe(
      "The license manifest request failed with status 503.",
    );
    expect(await failure(async () => new Response("<!doctype html>"))).toBe(
      "The license manifest could not load.",
    );
    expect(await failure(async () => Response.json({ schemaVersion: 2 }))).toBe(
      "The open-source license manifest has an unsupported format.",
    );
    expect(await failure(() => Promise.reject(new Error("aborted")), AbortSignal.abort())).toBe(
      "The license manifest took too long to load.",
    );
  });
});
