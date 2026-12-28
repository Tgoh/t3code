import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import { BranchPullRequestRow } from "./LinkedPullRequestRows";
import { Markdown } from "./Markdown";
import OpenThread from "./OpenThread";
import { pullRequestLink } from "./pullRequestLinks";
import { pullRequestsOf } from "./RightPanel";
import { writeSetting } from "./Settings";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

window.matchMedia ??= (() => ({ matches: false })) as never;

const PROJECT = {
  id: thread().projectId,
  title: "App",
  workspaceRoot: "/app",
  repositoryIdentity: {
    canonicalKey: "github.com/acme/app",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/acme/app.git",
    },
    provider: "github",
    owner: "acme",
    name: "app",
  },
};
const at = (number: number) => `https://github.com/acme/app/pull/${number}`;

describe("a pull request link", () => {
  const link = (url: string) =>
    pullRequestLink("env-1", { [PROJECT.id]: PROJECT as never }, PROJECT.id, url);

  it.each([
    [at(7), 7, null],
    [`${at(7)}#issuecomment-1`, 7, `${at(7)}#issuecomment-1`],
    ["https://github.com/other/thing/pull/3", 3, null],
  ])("opens %s here", (url, number, place) => {
    expect(link(url)).toMatchObject({ Reference: { Number: number }, Place: place });
  });

  it.each([
    `${at(7)}/files`,
    `${at(7)}/files#diff-${"a".repeat(64)}R3`,
    "https://github.com/acme/app/issues/7",
    "https://example.com/acme/app/pull/7",
    "#pull",
  ])("leaves %s to the browser", (url) => {
    expect(link(url)).toBeNull();
  });
});

async function shown(text: string) {
  const server = await connect({
    address: THREAD_ID,
    commands: {
      pullRequestDetail: () => null,
      pullRequestActivity: () => ({ comments: [], reviewThreads: [], commits: [] }),
      forgetPullRequest: () => {},
      storeClientSettings: () => {},
    } as never,
  });
  const { config, ...rest } = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...rest,
    config: { ...config, environment: { capabilities: {} } },
  });
  await server.sendShell({
    kind: "project.updated",
    sequence: 10,
    project: PROJECT,
  } as unknown as IWireShellItem);
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <Markdown text={text} fromUser={false} />
              <BranchPullRequestRow
                pr={{ number: 9, title: "Branch", url: at(9), state: "open" } as never}
              />
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    document.body.innerHTML = "";
  });
  flush();
  /** Returns whether the browser was left to follow the link. */
  const click = async (words: string, init: MouseEventInit = {}) => {
    const anchor = [...host.querySelectorAll("a")].find((held) =>
      held.textContent?.includes(words),
    );
    expect(anchor, words).toBeDefined();
    let left = false;
    const stop = vi.fn((event: Event) => {
      left = !event.defaultPrevented;
      event.preventDefault();
    });
    document.addEventListener("click", stop, { once: true });
    anchor!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
    );
    expect(stop).toHaveBeenCalledOnce();
    await settled();
    flush();
    return left;
  };
  const tabs = () =>
    pullRequestsOf(server.session().Panels.Right).map((panel) => panel.Reference.Number);
  return { server, click, tabs };
}

describe("clicking a pull request link", () => {
  it("opens it in the right panel, from a message, its raw HTML and the branch's row", async () => {
    const app = await shown(`See [seven](${at(7)}).`);
    expect(await app.click("seven")).toBe(false);
    expect(await app.click("Branch")).toBe(false);
    expect(app.tabs()).toEqual([7, 9]);
    const html = await shown(`<p>See <a href="${at(8)}"><b>eight</b></a></p>`);
    expect(await html.click("eight")).toBe(false);
    expect(html.tabs()).toEqual([8]);
  });

  it("leaves modified clicks, other pages, and all of them once it's turned off", async () => {
    const app = await shown(`[seven](${at(7)}) and [docs](https://example.com/docs)`);
    expect(await app.click("seven", { ctrlKey: true })).toBe(true);
    expect(await app.click("docs")).toBe(true);
    await app.server.runtime.dispatch(writeSetting, app.server.environment().$Id, {
      Store: "client",
      Patch: { pullRequestLinksOpenInApp: false },
    });
    await settled();
    flush();
    expect(await app.click("seven")).toBe(true);
    expect(await app.click("Branch")).toBe(true);
    expect(app.tabs()).toEqual([]);
  });
});
