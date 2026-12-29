import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { workflowsView } from "./Infrastructure/address";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { IssueOpener } from "./issueLinks";
import { Markdown } from "./Markdown";
import OpenThread from "./OpenThread";
import { issuesOf } from "./RightPanel";
import { openIssueOnPage, openView } from "./Settings";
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
const TRACKERS = {
  trackers: [{ tracker: "linear", connected: true, account: "sam", workspace: "acme" }],
  bindings: { [PROJECT.id]: { tracker: "linear", scope: "ENG" } },
};
const at = (number: number) => `https://github.com/acme/app/issues/${number}`;
const LINEAR = "https://linear.app/acme/issue/ENG-12/broken";

async function shown(text: string, { issues = true, trackers = TRACKERS as object | null } = {}) {
  const onPage = vi.fn();
  const server = await connect({
    address: THREAD_ID,
    commands: {
      issueDetail: () => {
        throw serverFailure("Not found");
      },
      issueList: () => {
        throw serverFailure("Not found");
      },
      storedIssuePreferences: () => ({}),
      storedIssueViews: () => [],
      delay: () => {},
    } as never,
    resources: trackers === null ? {} : { exposes: { "LinkTrackers/List": trackers } },
  });
  const { config, ...rest } = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...rest,
    config: { ...config, environment: { capabilities: { issues } } },
  });
  await server.sendShell({
    kind: "project.updated",
    sequence: 10,
    project: PROJECT,
  } as unknown as IWireShellItem);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <Markdown text={text} fromUser={false} />
              <IssueOpener value={{ Issue: onPage, PullRequest: () => {} }}>
                <Markdown text={`[on a page](${at(6)})`} fromUser={false} threadless />
              </IssueOpener>
              <Markdown text={`[nowhere to open](${at(5)})`} fromUser={false} threadless />
            </OpenThread>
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
  await settled();
  flush();
  /** Returns whether the browser was left to follow the link. */
  const click = async (words: string, init: MouseEventInit = {}) => {
    const anchor = [...host.querySelectorAll("a")].find((held) =>
      held.textContent?.includes(words),
    );
    expect(anchor, words).toBeDefined();
    let left = false;
    document.addEventListener(
      "click",
      (event) => {
        left = !event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    anchor!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
    );
    await settled();
    flush();
    return left;
  };
  const tabs = (threadId = THREAD_ID) =>
    issuesOf(server.environment().Local.ThreadSessions[threadId]!.Panels.Right);
  return { server, click, tabs, onPage };
}

describe("clicking an issue link", () => {
  it("opens it in the thread's panel, in one tab, with the link kept for the browser", async () => {
    const { click, tabs } = await shown(`[seven](${at(7)}#issuecomment-1), [again](${at(7)})`);
    expect(await click("seven")).toBe(false);
    expect(await click("again")).toBe(false);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toMatchObject({
      Reference: { ProjectId: PROJECT.id, Tracker: "github", Host: "github.com", Key: "7" },
      Url: `${at(7)}#issuecomment-1`,
      DisplayKey: "#7",
      Error: "Not found",
    });
  });

  it("opens beside a page's list, and in the browser where nothing can show it", async () => {
    const { click, tabs, onPage } = await shown("");
    expect(await click("on a page")).toBe(false);
    expect(onPage).toHaveBeenCalledWith(expect.objectContaining({ Key: "6" }), at(6), "#6");
    expect(await click("nowhere")).toBe(true);
    expect(tabs()).toEqual([]);
  });

  it("leaves modified clicks and other hosts to the browser", async () => {
    const { click, tabs } = await shown(
      `[seven](${at(7)}) [lookalike](https://github.example.com/acme/app/issues/7) [list](https://github.com/acme/app/issues)`,
    );
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }])
      expect(await click("seven", init)).toBe(true);
    expect(await click("lookalike")).toBe(true);
    expect(await click("list")).toBe(true);
    expect(tabs()).toEqual([]);
  });

  it("leaves every one to the browser on a server without issues", async () => {
    const { click, tabs } = await shown(`[seven](${at(7)})`, { issues: false });
    expect(await click("seven")).toBe(true);
    expect(tabs()).toEqual([]);
  });

  it("opens a Linear link once its workspace is known to be connected", async () => {
    const connected = await shown(`[linear](${LINEAR})`);
    expect(await connected.click("linear")).toBe(false);
    expect(connected.tabs()).toMatchObject([{ DisplayKey: "ENG-12", Url: LINEAR }]);
    const unknown = await shown(`[linear](${LINEAR})`, { trackers: null });
    expect(await unknown.click("linear")).toBe(true);
    const elsewhere = await shown(`[linear](${LINEAR.replace("/acme/", "/other/")})`);
    expect(await elsewhere.click("linear")).toBe(true);
  });

  it("opens the Workflows page's thread for a link clicked in it", async () => {
    const { server, click, tabs } = await shown(`[seven](${at(7)})`);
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
    expect(server.environment().Local.View).toBeNull();
    expect(server.environment().Local.SelectedThreadId).toBe("agent-1");
    expect(tabs("agent-1").map((tab) => tab.Reference.Key)).toEqual(["7"]);
    expect(tabs()).toEqual([]);
  });
});

it("opens the Issues page on an issue linked from the Pull requests page", async () => {
  const { server } = await shown("");
  const reference = {
    ProjectId: PROJECT.id,
    Tracker: "github",
    Host: "github.com",
    Scope: "acme/app",
    Key: "7",
  };
  await server.runtime.dispatch(openIssueOnPage, server.envId(), reference, at(7), "#7");
  await settled();
  const { View, IssuesPage } = server.environment().Local;
  expect(View).toMatchObject({ Kind: "issues", Selected: { Key: "7" } });
  expect(issuesOf(IssuesPage!.Panel)).toMatchObject([{ Url: at(7), DisplayKey: "#7" }]);
});
