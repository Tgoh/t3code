import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { workflowsView } from "./Infrastructure/address";
import type { IWireShellItem } from "./Infrastructure/wire";
import { LinkedPullRequestRows } from "./LinkedPullRequestRows";
import { Markdown } from "./Markdown";
import OpenThread from "./OpenThread";
import { pullRequestLink, PullRequestOpener } from "./pullRequestLinks";
import { pullRequestsOf } from "./RightPanel";
import { openView, writeSetting } from "./Settings";
import { AT, comment } from "./testing/pullRequest";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";
import { TooltipHost } from "./ui/Tooltip";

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
const OID = "abcdef1234".repeat(4);
const PREVIEW = {
  repository: "acme/app",
  number: 7,
  title: "Add a panel",
  author: { login: "sam", avatarUrl: null },
  state: "open",
  isDraft: false,
  createdAt: AT,
};
const at = (number: number) => `https://github.com/acme/app/pull/${number}`;

describe("a pull request link", () => {
  const link = (url: string) =>
    pullRequestLink("env-1", { [PROJECT.id]: PROJECT as never }, PROJECT.id, url);

  it.each([
    [at(7), 7],
    [`${at(7)}#issuecomment-1`, 7],
    [`${at(7)}/files#diff-${"a".repeat(64)}R3`, 7],
    ["https://github.com/other/thing/pull/3", 3],
  ])("opens %s here", (url, number) => {
    expect(link(url)).toMatchObject({ Number: number });
  });

  it.each(["https://github.com/acme/app/issues/7", "https://example.com/acme/app/pull/7", "#pull"])(
    "leaves %s to the browser",
    (url) => {
      expect(link(url)).toBeNull();
    },
  );
});

async function shown(text: string) {
  const onPage = vi.fn();
  const previewed = vi.fn(() => PREVIEW);
  const server = await connect({
    address: THREAD_ID,
    commands: {
      pullRequestDetail: () => null,
      pullRequestPreview: previewed,
      pullRequestActivity: () => ({
        comments: [comment("2", "Please **rename** it.")],
        reviewThreads: [],
        commits: [{ oid: OID, messageHeadline: "Drew the panel", committedDate: AT }],
      }),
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
              <PullRequestOpener value={onPage}>
                <Markdown text={`[on a page](${at(6)}/files)`} fromUser={false} threadless />
              </PullRequestOpener>
              <TooltipHost />
              <LinkedPullRequestRows
                branch={{ number: 9, title: "Branch", url: at(9), state: "open" } as never}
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
  return { server, click, tabs, host, onPage, previewed };
}

describe("resting on a pull request link", () => {
  it.each([
    ["", ["acme/app#7", "Open", "Add a panel", "sam"]],
    ["#issuecomment-2", ["acme/app#7", "ana", "commented", "Please rename it."]],
    [`/commits/${OID}`, ["acme/app#7", "Drew the panel", OID.slice(0, 7)]],
  ])("shows what %s of it leads to, read only then", async (place, words) => {
    const app = await shown(`[seven](${at(7)}${place}) and [docs](https://example.com/docs)`);
    const [seven, docs] = [...app.host.querySelectorAll("a")];
    expect(docs!.hasAttribute("data-tip")).toBe(false);
    expect(app.previewed).not.toHaveBeenCalled();
    seven!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await vi.waitFor(() => {
      const card = document.querySelector('[role="tooltip"]')?.textContent;
      for (const word of words) expect(card).toContain(word);
    });
  });
});

describe("clicking a pull request link", () => {
  it("opens it in the right panel, from a message, its raw HTML and the branch's row", async () => {
    const app = await shown(`See [seven](${at(7)}).`);
    expect(await app.click("seven")).toBe(false);
    expect(await app.click("Branch")).toBe(false);
    expect(app.tabs()).toEqual([7, 9]);
    expect(await app.click("on a page")).toBe(false);
    expect(app.onPage).toHaveBeenCalledWith(
      expect.objectContaining({ Number: 6 }),
      `${at(6)}/files`,
    );
    expect(app.tabs()).toEqual([7, 9]);
    const html = await shown(`<p>See <a href="${at(8)}"><b>eight</b></a></p>`);
    expect(await html.click("eight")).toBe(false);
    expect(html.tabs()).toEqual([8]);
  });

  it("opens the Workflows page's thread for a link clicked in it", async () => {
    const { server, click } = await shown(`[seven](${at(7)})`);
    await server.sendShell({
      kind: "thread.updated",
      sequence: 11,
      thread: thread("agent-1"),
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(
      openView,
      server.envId(),
      workflowsView({ Run: "a", Pane: "agent-1" }),
    );
    await settled();
    flush();
    expect(await click("seven")).toBe(false);
    await settled();
    const { Local } = server.environment();
    expect(Local.View).toBeNull();
    expect(Local.SelectedThreadId).toBe("agent-1");
    const { Right } = Local.ThreadSessions["agent-1"]!.Panels;
    expect(pullRequestsOf(Right).map((panel) => panel.Reference.Number)).toEqual([7]);
    expect(pullRequestsOf(Local.ThreadSessions[THREAD_ID]!.Panels.Right)).toEqual([]);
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
