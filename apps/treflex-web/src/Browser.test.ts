import {
  DEFAULT_CLIENT_SETTINGS,
  type PreviewEvent,
  type PreviewSessionSnapshot,
} from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { floatTab, placeFloat, recordVisit } from "./Browser";
import { reopenClosedTab } from "./ClosedTabs";
import { newThread, selectThread } from "./Environment";
import type { IVisitChange } from "./Infrastructure/browserEffects";
import type { IBrowserItem } from "./Infrastructure/browserSessions";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { surfaceId } from "./RightPanel";
import { configSnapshot, connect } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import {
  closeSurfaces,
  floatBrowserTab,
  hideRightPanel,
  openBrowserTab,
  openFileInBrowserTab,
  openLinkInBrowserTab,
  openServerInBrowserTab,
  panels,
  runScript,
  showBrowserTab,
  showSurface,
  toggleBrowser,
} from "./ThreadSession";

const AT = "2026-01-01T00:00:00.000Z";

const page = (
  tabId: string,
  more: Partial<PreviewSessionSnapshot> = {},
): PreviewSessionSnapshot => ({
  threadId: THREAD_ID,
  tabId,
  navStatus: { _tag: "Idle" },
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  updatedAt: AT,
  ...more,
});

const loaded = (url: string, title: string) => ({
  navStatus: { _tag: "Success" as const, url, title },
});

const row = (id: string) => ({
  id,
  projectId: "p-1",
  updatedAt: AT,
  title: id,
  status: "idle",
  archivedAt: null,
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
});

/** A thread on screen, whose project is known, with the server's browser tabs listed. */
async function opened({
  tabs = [],
  serverBrowser = true,
  refuseClose = false,
  refuseScript = false,
  refuseOpen = false,
  auto = true,
}: {
  tabs?: PreviewSessionSnapshot[];
  serverBrowser?: boolean;
  refuseClose?: boolean;
  refuseScript?: boolean;
  refuseOpen?: boolean;
  auto?: boolean;
} = {}) {
  const signed: unknown[] = [];
  const asked: { Tab: Record<string, unknown> }[] = [];
  const closed: string[] = [];
  const visits: IVisitChange[] = [];
  const server = await connect({
    commands: {
      storedClientSettings: () => ({
        ...DEFAULT_CLIENT_SETTINGS,
        browserAutoShowFloatingPreview: auto,
      }),
      openBrowserTab: (effect: { Tab: Record<string, unknown> }) => {
        asked.push(effect);
        if (refuseOpen) throw serverFailure("server said no");
        return page(`new-${asked.length}`);
      },
      runScript: () => {
        if (refuseScript) throw serverFailure("server said no");
      },
      assetUrl: ({ Resource }: { Resource: unknown }) => {
        signed.push(Resource);
        return { Url: "/api/assets/signed", ExpiresAt: 0 };
      },
      closeBrowserTab: ({ TabId }: { TabId: string }) => {
        closed.push(TabId);
        if (refuseClose) throw serverFailure("server said no");
      },
      changeBrowserVisits: ({ Change }: { Change: IVisitChange }) => {
        visits.push(Change);
        return [];
      },
    },
  });
  const config = configSnapshot([]);
  await server.sendConfig({
    ...config,
    config: { ...config.config, environment: { capabilities: { serverBrowser } } },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "p-1", title: "One", workspaceRoot: "/root", scripts: [] }],
      threads: [row(THREAD_ID), row("other")],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
  await server.open();
  const projection = emptyProjection();
  await server.sendThread(
    snapshotOf({ ...projection, thread: { ...projection.thread, projectId: "p-1" } } as never, 1),
  );
  let revision = 0;
  const send = async (Item: IBrowserItem) => {
    await fireResource(server.runtime, server.session().Browser, "Browser/Sessions", { Item });
    await settled();
  };
  const list = (sessions: PreviewSessionSnapshot[], serverEpoch = "one") =>
    send({ List: { sessions, serverEpoch, revision } });
  const event = (body: Record<string, unknown>) => {
    revision += 1;
    const Event = { threadId: THREAD_ID, createdAt: AT, serverEpoch: "one", revision, ...body };
    return send({ Event: Event as unknown as PreviewEvent });
  };
  await list(tabs);
  const done = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  const right = () => server.session().Panels.Right;
  return {
    server,
    asked,
    signed,
    closed,
    visits,
    list,
    event,
    done,
    right,
    tabIds: () => right().Surfaces.map(surfaceId),
    floats: () => server.runtime.select(panels, server.session()).FloatTabId,
    follows: () => server.runtime.resources().some((held) => held.key === "Browser/Sessions"),
  };
}

describe("opened in a browser tab", () => {
  const script = (more: Record<string, unknown>) =>
    ({ id: "dev", name: "Dev", command: "npm start", icon: "play", ...more }) as never;

  it("a script's address shows once the script has started, only when the script asks for it", async () => {
    const { server, asked, right, done } = await opened();
    const run = (more: Record<string, unknown>) =>
      done(server.runtime.dispatch(runScript, server.sessionId(), script(more)));
    await run({ previewUrl: "http://localhost:3000", autoOpenPreview: false });
    expect(asked).toEqual([]);
    await run({ previewUrl: "http://localhost:3000", autoOpenPreview: true });
    expect(asked.map(({ Tab }) => Tab["url"])).toEqual(["http://localhost:3000"]);
    expect([right().Open, right().FrontId]).toEqual([true, "browser:new-1"]);
  });

  it("a script's address doesn't show when the script couldn't start, or without a browser", async () => {
    const asks = script({ previewUrl: "http://localhost:3000", autoOpenPreview: true });
    const refused = await opened({ refuseScript: true });
    await refused.done(
      refused.server.runtime.dispatch(runScript, refused.server.sessionId(), asks),
    );
    const without = await opened({ serverBrowser: false });
    await without.done(
      without.server.runtime.dispatch(runScript, without.server.sessionId(), asks),
    );
    expect([...refused.asked, ...without.asked]).toEqual([]);
  });

  it("a server and a link join the project's recent pages, unless the tab couldn't open", async () => {
    const url = "http://localhost:3000/";
    for (const openIt of [openServerInBrowserTab, openLinkInBrowserTab])
      for (const refuseOpen of [false, true]) {
        const { server, asked, visits, right, done } = await opened({ refuseOpen });
        await done(server.runtime.dispatch(openIt, server.sessionId(), url));
        expect(asked.map(({ Tab }) => Tab["url"])).toEqual([url]);
        expect(visits).toMatchObject(refuseOpen ? [] : [{ Kind: "visit", Url: url }]);
        expect(right().Open).toBe(!refuseOpen);
      }
  });

  it("a file is signed for the thread that named it, in or out of its workspace", async () => {
    const { server, asked, signed, right, done } = await opened();
    const file = (ThreadId: string, Path: string) =>
      done(
        server.runtime.dispatch(
          openFileInBrowserTab,
          server.sessionId(),
          { ThreadId, Path, Cwd: "/root" },
          "https://client.test",
        ),
      );
    await file(THREAD_ID, "/root/report.html");
    await file("side", "/tmp/paper.pdf");
    expect(signed).toEqual([
      { _tag: "workspace-file", threadId: THREAD_ID, path: "/root/report.html" },
      { _tag: "media-file", threadId: "side", path: "/tmp/paper.pdf" },
    ]);
    expect(asked[0]?.Tab["url"]).toBe("https://client.test/api/assets/signed");
    expect(right().FrontId).toBe("browser:new-2");
  });
});

describe("browser tabs", () => {
  it("follow the server's list for the thread on screen alone, and only while it's there", async () => {
    const { server, follows, done } = await opened();
    expect(follows()).toBe(true);
    await done(server.runtime.dispatch(selectThread, server.envId(), "other"));
    const following = server.runtime
      .resources()
      .filter((held) => held.key === "Browser/Sessions")
      .map((held) => (held.params as { ThreadId: string }).ThreadId);
    expect(following).toEqual(["other"]);
  });

  it("open in an unsent draft, whose files are signed by folder", async () => {
    const { server, asked, signed, done } = await opened();
    await done(server.runtime.dispatch(newThread, server.envId(), "p-1"));
    const id = server.environment().Local.SelectedThreadId!;
    const following = server.runtime.resources().filter((held) => held.key === "Browser/Sessions");
    expect(following.map((held) => held.params)).toEqual([
      expect.objectContaining({ ThreadId: id }),
    ]);
    expect(server.runtime.select(panels, server.session(id)).Browser).toBe(true);
    await done(
      server.runtime.dispatch(
        openFileInBrowserTab,
        server.sessionId(id),
        { ThreadId: id, Path: "/root/report.html", Cwd: "/root" },
        "https://client.test",
      ),
    );
    expect(signed).toEqual([{ _tag: "draft-workspace-file", cwd: "/root", path: "report.html" }]);
    expect(asked).toEqual([expect.objectContaining({ ThreadId: id })]);
    expect(server.session(id).Panels.Right.FrontId).toBe("browser:new-1");
  });

  it("an agent opens join a closed panel without opening it", async () => {
    const { event, right, tabIds, floats } = await opened();
    await event({ type: "opened", tabId: "a", snapshot: page("a", { reveal: true }) });
    expect(tabIds()).toEqual(["browser:a"]);
    expect(right().Open).toBe(false);
    expect(floats()).toBe("a");
  });

  it("an agent opens float beside the tab in front, which only its asking for one replaces", async () => {
    const { server, event, right, tabIds, floats, done } = await opened({ tabs: [page("mine")] });
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:mine"));
    await event({ type: "opened", tabId: "a", snapshot: page("a", { reveal: true }) });
    expect(tabIds()).toEqual(["browser:mine", "browser:a"]);
    expect(right()).toMatchObject({ Open: true, FrontId: "browser:mine" });
    expect(floats()).toBe("a");
    const asks = (id: string, force: boolean) =>
      event({
        type: "navigated",
        tabId: "a",
        snapshot: page("a", { reveal: true, revealRequest: { id, force } }),
      });
    await asks("r-1", false);
    expect(right().FrontId).toBe("browser:mine");
    const { Choice } = server.session().Offers;
    await asks("r-2", true);
    expect(right().FrontId).toBe("browser:a");
    expect(floats()).toBeNull();
    expect(server.session().Offers.Choice).toBe(Choice);
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:mine"));
    await asks("r-2", true);
    expect(right().FrontId).toBe("browser:mine");
  });

  it("float when the panel hides, but not with the setting off", async () => {
    for (const auto of [true, false]) {
      const held = await opened({ tabs: [page("a", loaded("http://localhost/", "A"))], auto });
      const { server, event, floats, done } = held;
      await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:a"));
      await done(server.runtime.dispatch(hideRightPanel, server.sessionId()));
      expect(floats()).toBe(auto ? "a" : null);
      await event({ type: "opened", tabId: "b", snapshot: page("b", { reveal: true }) });
      expect(floats()).toBe(auto ? "b" : null);
    }
  });

  it("an agent keeps in the background aren't in the panel until it shows them", async () => {
    const { event, tabIds } = await opened({ tabs: [page("a", { reveal: false })] });
    expect(tabIds()).toEqual([]);
    await event({ type: "navigated", tabId: "a", snapshot: page("a", { reveal: true }) });
    expect(tabIds()).toEqual(["browser:a"]);
  });

  it("give their place to the page that opened them when they close", async () => {
    const { server, event, right, done } = await opened({
      tabs: [page("a"), page("b"), page("popup", { openerTabId: "b" })],
    });
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:popup"));
    await event({ type: "closed", tabId: "popup" });
    expect(right().FrontId).toBe("browser:b");
    await done(server.runtime.dispatch(hideRightPanel, server.sessionId()));
    await event({ type: "closed", tabId: "b" });
    expect(right()).toMatchObject({ Open: false, FrontId: "browser:a" });
  });

  it("take no news older than what they show, and start over with a new server process", async () => {
    const { server, event, list } = await opened({ tabs: [page("a")] });
    await event({
      type: "navigated",
      tabId: "a",
      snapshot: page("a", loaded("https://example.com/", "Example")),
    });
    const tab = () => server.session().Browser.Tabs.a;
    await fireResource(server.runtime, server.session().Browser, "Browser/Sessions", {
      Item: { List: { sessions: [page("a")], serverEpoch: "one", revision: 0 } },
    });
    expect(tab()?.navStatus._tag).toBe("Success");
    await list([page("b")], "two");
    expect(tab()).toBeUndefined();
    expect(Object.keys(server.session().Browser.Tabs)).toEqual(["b"]);
  });

  it("say why a page failed and keep the way back", async () => {
    const { server, event } = await opened({ tabs: [page("a", { canGoBack: true })] });
    await event({
      type: "failed",
      tabId: "a",
      url: "http://localhost:1/",
      title: "",
      code: -102,
      description: "ERR_CONNECTION_REFUSED",
    });
    expect(server.session().Browser.Tabs.a).toMatchObject({
      canGoBack: true,
      navStatus: { _tag: "LoadFailed", description: "ERR_CONNECTION_REFUSED" },
    });
  });
});

describe("opening and closing a browser tab", () => {
  it("opens in front, in the default profile, and a copy goes beside its source", async () => {
    const { server, asked, right, tabIds, done } = await opened({ tabs: [page("a"), page("b")] });
    await done(server.runtime.dispatch(openBrowserTab, server.sessionId()));
    expect(asked[0]?.Tab).toMatchObject({ profileId: "default", viewport: { _tag: "fill" } });
    expect(right()).toMatchObject({ Open: true, FrontId: "browser:new-1" });
    const copy = { Url: "https://example.com/", ProfileId: "incognito" };
    await done(server.runtime.dispatch(openBrowserTab, server.sessionId(), copy, "a"));
    expect(asked[1]?.Tab).toMatchObject({ url: copy.Url, profileId: "incognito" });
    expect(tabIds()).toEqual(["browser:a", "browser:new-2", "browser:b", "browser:new-1"]);
  });

  it("ends the page on the server, and Reopen closed tab opens its address again", async () => {
    const { server, asked, closed, tabIds, done } = await opened({
      tabs: [page("a", loaded("https://example.com/", "Example"))],
    });
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), ["browser:a"]));
    expect(closed).toEqual(["a"]);
    expect(tabIds()).toEqual([]);
    await done(server.runtime.dispatch(reopenClosedTab, server.envId()));
    expect(asked[0]?.Tab).toMatchObject({ url: "https://example.com/" });
  });

  it("puts the tab back when the server won't close it", async () => {
    const { server, tabIds, done } = await opened({ tabs: [page("a")], refuseClose: true });
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), ["browser:a"]));
    expect(tabIds()).toEqual(["browser:a"]);
    expect(server.takeToasts()).toMatchObject([{ Title: "Unable to close the browser tab" }]);
  });

  it("the shortcut shows the last browser tab, hides it, and opens one where there's none", async () => {
    const { server, asked, right, done } = await opened({ tabs: [page("a"), page("b")] });
    const toggle = () => done(server.runtime.dispatch(toggleBrowser, server.sessionId()));
    await toggle();
    expect(right()).toMatchObject({ Open: true, FrontId: "browser:b" });
    await toggle();
    expect(right().Open).toBe(false);
    await done(
      server.runtime.dispatch(closeSurfaces, server.sessionId(), ["browser:a", "browser:b"]),
    );
    await toggle();
    expect(asked).toHaveLength(1);
  });

  it("is offered only where the server runs a browser", async () => {
    const { server } = await opened({ serverBrowser: false });
    expect(server.runtime.select(panels, server.session()).Browser).toBe(false);
    const other = await opened();
    expect(other.server.runtime.select(panels, other.server.session()).Browser).toBe(true);
  });
});

describe("floating a browser tab over the chat", () => {
  async function floated() {
    const held = await opened({ tabs: [page("a"), page("b")] });
    const { server, done } = held;
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:a"));
    await done(server.runtime.dispatch(floatBrowserTab, server.sessionId(), "a"));
    const browser = () => server.session().Browser;
    return {
      ...held,
      browser,
      shown: () => server.runtime.select(panels, server.session()).FloatTabId,
    };
  }

  it("hides the panel, and ends once the panel shows that same tab", async () => {
    const { server, right, shown, done } = await floated();
    expect(right().Open).toBe(false);
    expect(shown()).toBe("a");
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:b"));
    expect(shown()).toBe("a");
    await done(server.runtime.dispatch(showBrowserTab, server.sessionId(), "a"));
    expect(shown()).toBeNull();
    await done(server.runtime.dispatch(showSurface, server.sessionId(), "browser:b"));
    expect(shown()).toBeNull();
  });

  it("a page's popup takes the player over where it is, once the server lists it", async () => {
    const { server, browser, shown, event, done } = await floated();
    const place = { x: 40, y: 60 };
    await done(server.runtime.dispatch(placeFloat, browser().$Id, "a", place, 400));
    await done(server.runtime.dispatch(floatTab, browser().$Id, "popup"));
    expect(shown()).toBeNull();
    await event({ type: "navigated", tabId: "b", snapshot: page("b") });
    await event({ type: "opened", tabId: "popup", snapshot: page("popup") });
    expect(shown()).toBe("popup");
    // The end of a drag that began on the first page.
    await done(server.runtime.dispatch(placeFloat, browser().$Id, "a", { x: 1, y: 1 }, 1));
    expect(browser().Float).toEqual({ TabId: "popup", Place: place, Width: 400 });
  });

  it("goes with its tab", async () => {
    const { browser, shown, event } = await floated();
    await event({ type: "closed", tabId: "a" });
    expect(shown()).toBeNull();
    expect(browser().Float).toBeNull();
  });

  it("goes back to the page behind a popup that closes", async () => {
    const { server, browser, shown, event, done } = await floated();
    await event({ type: "opened", tabId: "popup", snapshot: page("popup", { openerTabId: "a" }) });
    await done(server.runtime.dispatch(floatTab, browser().$Id, "popup"));
    expect(shown()).toBe("popup");
    await event({ type: "closed", tabId: "popup" });
    expect(shown()).toBe("a");
  });
});

it("remembers the addresses opened, but never an incognito tab's", async () => {
  const { server, visits, event, done } = await opened({
    tabs: [page("a"), page("secret", { profileId: "incognito" })],
  });
  const visit = (tabId: string) =>
    done(
      server.runtime.dispatch(
        recordVisit,
        server.session().Browser.$Id,
        tabId,
        "https://example.com/",
      ),
    );
  await visit("a");
  await visit("secret");
  expect(visits).toEqual([{ Kind: "visit", Url: "https://example.com/", Pages: [] }]);
  for (const [tabId, more] of [
    ["a", {}],
    ["secret", { profileId: "incognito" }],
  ] as const)
    await event({
      type: "navigated",
      tabId,
      snapshot: page(tabId, { ...more, ...loaded("https://example.com/", "Example") }),
    });
  expect(visits.slice(1)).toEqual([
    { Kind: "title", Page: { Url: "https://example.com/", Title: "Example" } },
  ]);
});
