import "./testing/pullRequest";

import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import { pullOf } from "./PullRequestsPage";
import { PullRequestsView } from "./PullRequestsView";
import { runPullsShortcut } from "./shortcuts";
import { pullEntry, pullReference, pullsApp } from "./testing/pulls";

window.matchMedia = (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;

async function shown(selected: number | null = null) {
  const app = await pullsApp();
  app.server.Rows = [pullEntry(1), pullEntry(2, { title: "Crash on start" })];
  await app.show(selected === null ? null : pullReference(selected));
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={app.runtime}>
        <Environment value={app.environment()}>
          <PullRequestsView state={app.page()} />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  await settled();
  flush();
  const named = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((element) =>
      (element.getAttribute("aria-label") ?? element.textContent ?? "").startsWith(name),
    );
  return {
    ...app,
    host,
    named,
    press: async (name: string) => {
      const element = named(name);
      if (element === undefined) throw new Error(`Nothing is named "${name}"`);
      element.click();
      await settled();
      flush();
    },
  };
}

describe("the Pull requests page on screen", () => {
  it("opens a row beside the list, with a way to check it out", async () => {
    const app = await shown();
    expect(app.host.textContent).toContain("Crash on start");
    await app.press("Crash on start");
    expect(pullOf(app.page())?.Reference.Number).toBe(2);
    expect(app.host.textContent).toContain("Add a panel");
    expect(app.named("Check out")).toBeDefined();
  });

  it("closes and hides what's beside the list with the panel's shortcuts", async () => {
    const app = await shown(1);
    const run = async (command: Parameters<typeof runPullsShortcut>[0]) => {
      const ran = runPullsShortcut(command, app.page(), app.runtime.dispatch as never);
      await settled();
      return ran;
    };
    await run("rightPanel.toggle");
    expect(app.page().Panel.Open).toBe(false);
    expect(await run("rightPanel.close")).toBe(false);
    await run("rightPanel.toggle");
    await run("rightPanel.toggleMaximized");
    expect(app.page().Panel).toMatchObject({ Open: true, Maximized: true });
    await run("rightPanel.close");
    expect(app.page().Panel.Surfaces).toEqual([]);
    expect(await run("rightPanel.toggle")).toBe(false);
  });
});
