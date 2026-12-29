import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { writeSetting } from "./Settings";
import Shell from "./Shell";
import { SidebarFooter } from "./SidebarFooter";
import { connect } from "./testing/server";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("the sidebar's links", () => {
  it("lose the ones turned off, and always keep Settings", async () => {
    const server = await connect();
    const host = document.body.appendChild(document.createElement("div"));
    const dispose = render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <Shell value={server.environment().Replica.Shell}>
              <SidebarFooter />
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
    const links = () =>
      [...host.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
    flush();
    expect(links()).toEqual(expect.arrayContaining(["Settings", "Pull requests"]));

    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "device",
      Patch: { HiddenNavigation: ["pullRequests"] },
    });
    await settled();
    flush();
    expect(links()).toContain("Settings");
    expect(links()).not.toContain("Pull requests");
  });
});
