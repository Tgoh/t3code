import { render } from "@solidjs/web";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { Markdown } from "./Markdown";
import OpenThread from "./OpenThread";
import { configSnapshot, connect } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

window.matchMedia ??= (() => ({ matches: false })) as never;

it.each([
  { target: "app", serverBrowser: true, ctrlKey: false, refuse: false, opens: "here" },
  { target: "app", serverBrowser: true, ctrlKey: false, refuse: true, opens: "outside" },
  { target: "app", serverBrowser: true, ctrlKey: true, refuse: false, opens: "by itself" },
  { target: "app", serverBrowser: false, ctrlKey: false, refuse: false, opens: "by itself" },
  { target: "system", serverBrowser: true, ctrlKey: false, refuse: false, opens: "by itself" },
])("a clicked link opens where the setting says: %o", async (held) => {
  const url = "https://example.com/docs";
  const asked: unknown[] = [];
  const outside = vi.spyOn(window, "open").mockReturnValue(null);
  const server = await connect({
    address: THREAD_ID,
    commands: {
      storedClientSettings: () => ({ ...DEFAULT_CLIENT_SETTINGS, browserLinkTarget: held.target }),
      openBrowserTab: ({ Tab }: { Tab: { url?: string } }) => {
        asked.push(Tab.url);
        if (held.refuse) throw serverFailure("server said no");
        return {
          threadId: THREAD_ID,
          tabId: "tab-1",
          navStatus: { _tag: "Idle" },
          canGoBack: false,
          canGoForward: false,
          runtime: "server",
          updatedAt: "2026-01-01T00:00:00.000Z",
        };
      },
      changeBrowserVisits: () => [],
    } as never,
  });
  const config = configSnapshot([]);
  await server.sendConfig({
    ...config,
    config: {
      ...config.config,
      environment: { capabilities: { serverBrowser: held.serverBrowser } },
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <Markdown text={`See [docs](${url}).`} fromUser={false} />
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    document.body.replaceChildren();
    outside.mockRestore();
  });
  flush();
  let left = false;
  document.addEventListener(
    "click",
    (event) => {
      left = !event.defaultPrevented;
      event.preventDefault();
    },
    { once: true },
  );
  host
    .querySelector("a")!
    .dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: held.ctrlKey }),
    );
  await settled();
  expect(left).toBe(held.opens === "by itself");
  expect(asked).toEqual(left ? [] : [url]);
  expect(outside).toHaveBeenCalledTimes(held.opens === "outside" ? 1 : 0);
  expect(server.session().Panels.Right.Open).toBe(held.opens === "here");
  expect(server.takeToasts()).toEqual([]);
});
