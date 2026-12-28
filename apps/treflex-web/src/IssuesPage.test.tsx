import { render } from "@solidjs/web";
import type { IssueListEntry, IssueListInput, IssueListResult } from "@t3tools/contracts";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment, { commandThreadId } from "./Environment";
import type { ISavedIssueView } from "./Infrastructure/issueList";
import type { IIssueReference } from "./Infrastructure/issues";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { moveIssue } from "./IssueWriting";
import {
  changeIssueView,
  deleteIssueView,
  type IIssuesPage,
  issueListOf,
  loadMoreIssues,
  refreshIssues,
  saveIssueView,
  setIssuePreferences,
  shownIssue,
  submitIssueSearch,
} from "./IssuesPage";
import { IssuesView } from "./IssuesView";
import { closePageTabs, openPageIssue, togglePagePanel } from "./PagePanel";
import { surfaceId } from "./RightPanel";
import { openView } from "./Settings";
import { runIssuesPanelShortcut } from "./shortcuts";
import type { IssueListPreferences } from "./stockFiles";
import { ISSUE_DETAIL, ISSUE_REFERENCE } from "./testing/issue";
import { configSnapshot, connect, type IConnectOptions } from "./testing/server";

vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
}));

const SCOPE = "github.com acme/app";

const entry = (number: number, more: Partial<IssueListEntry> = {}) =>
  ({
    projectId: ISSUE_REFERENCE.ProjectId,
    projectTitle: "App",
    tracker: "github",
    host: "github.com",
    scope: "acme/app",
    key: String(number),
    displayKey: `#${number}`,
    title: `Issue ${number}`,
    url: `https://github.com/acme/app/issues/${number}`,
    author: null,
    state: { name: "Open", category: "open" },
    labels: [],
    assignees: [],
    commentCount: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 1000 - number)).toISOString(),
    ...more,
  }) as unknown as IssueListEntry;

const list = (numbers: number[], next: string | null = null) =>
  ({
    viewers: {},
    trackers: [
      {
        tracker: "github",
        host: "github.com",
        projectCount: 1,
        capabilities: ISSUE_DETAIL.capabilities,
        configured: true,
        detail: null,
      },
    ],
    entries: numbers.map((number) => entry(number)),
    errors: [],
    nextCursors: next === null ? {} : { [SCOPE]: next },
    scopes: [
      {
        projectId: ISSUE_REFERENCE.ProjectId,
        tracker: "github",
        host: "github.com",
        scope: "acme/app",
      },
    ],
  }) as unknown as IssueListResult;

const reference = (number: number): IIssueReference => ({
  ...ISSUE_REFERENCE,
  Key: String(number),
});

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

async function issuesApp(options: IConnectOptions = {}) {
  const server = {
    Asked: [] as IssueListInput[],
    answer: (_input: IssueListInput): IssueListResult | Promise<IssueListResult> => list([1, 2]),
    Preferences: { who: "all", status: "open" } as IssueListPreferences,
    Views: [] as ISavedIssueView[],
    StoresViews: true,
    Delays: [] as Array<() => void>,
    ChoicesAsked: [] as object[],
  };
  const app = await connect({
    ...options,
    commands: {
      delay: () => new Promise<void>((resolve) => server.Delays.push(resolve)),
      issueList: async ({ Input }: { Input: IssueListInput }) => {
        server.Asked.push(copy(Input));
        return copy(await server.answer(Input));
      },
      issueChoices: ({ Scopes }: { Scopes: object[] }) => {
        server.ChoicesAsked.push(copy(Scopes));
        return {
          labels: [{ name: "bug", color: "ff0000" }],
          assignees: [{ login: "sam", name: "Sam" }],
          truncated: false,
          Error: null,
          Searchable: [],
        };
      },
      storedIssuePreferences: () => copy(server.Preferences),
      storeIssuePreferences: ({ Preferences }: { Preferences: IssueListPreferences }) => {
        server.Preferences = copy(Preferences);
      },
      storedIssueViews: () => copy(server.Views),
      storeIssueViews: ({ Views }: { Views: ISavedIssueView[] }) => {
        if (server.StoresViews) server.Views = copy(Views);
        return server.StoresViews;
      },
      issueDetail: ({ Reference }: { Reference: IIssueReference }) => ({
        ...ISSUE_DETAIL,
        key: Reference.Key,
        displayKey: `#${Reference.Key}`,
      }),
      issueLinkedThreads: () => [],
      ...options.commands,
    } as never,
  });
  const page = () => app.environment().Local.IssuesPage as IIssuesPage;
  const numbers = () => issueListOf(page())?.entries.map(({ key }) => Number(key)) ?? null;
  return {
    ...app,
    server,
    page,
    pageId: () => page().$Id,
    numbers,
    show: async (Selected: IIssueReference | null = null) => {
      await app.runtime.dispatch(openView, app.envId(), { Kind: "issues", Selected });
      await settled();
    },
    set: async (patch: Parameters<typeof setIssuePreferences>[1]) => {
      void app.runtime.dispatch(setIssuePreferences, page().$Id, patch);
      await settled();
    },
    open: async (number: number) => {
      await app.runtime.dispatch(
        openPageIssue,
        page().Panel,
        reference(number),
        null,
        `#${number}`,
      );
      await settled();
    },
    due: async () => {
      await fireResource(app.runtime, page(), "Issues/Due", {});
      await settled();
    },
  };
}

type IApp = Awaited<ReturnType<typeof issuesApp>>;

const due = (app: IApp) => app.runtime.resources().some((row) => String(row.key) === "Issues/Due");

describe("the Issues page's list", () => {
  it("reads on the way in and when due, and stops once it's left", async () => {
    const app = await issuesApp();
    await app.show();
    expect(app.server.Asked).toEqual([{ state: "open", involvement: "all", limit: 50 }]);
    expect(app.numbers()).toEqual([1, 2]);
    expect(app.runtime.select(commandThreadId, app.environment())).toBeNull();
    app.server.answer = () => list([3]);
    await app.due();
    expect(app.numbers()).toEqual([3]);

    await app.runtime.dispatch(openView, app.envId(), null);
    await settled();
    expect(due(app)).toBe(false);
    expect(app.numbers()).toEqual([3]);
  });

  it("waits for the connection when the address opens it, and rereads after a reconnect", async () => {
    const detail = vi.fn(() => ISSUE_DETAIL);
    const app = await issuesApp({
      commands: {
        address: () => ({
          Thread: null,
          NewThreadIn: null,
          View: { Kind: "issues", Selected: reference(7) },
        }),
        issueDetail: detail,
      } as never,
    });
    await settled();
    // One read each: any before the server's config would have made it two.
    expect(app.server.Asked).toHaveLength(1);
    expect(detail).toHaveBeenCalledOnce();
    expect(app.numbers()).toEqual([1, 2]);
    await app.sendConfig(configSnapshot([]));
    await settled();
    expect(app.server.Asked).toHaveLength(2);
  });

  it("asks once the typing stops, or at once when it's sent", async () => {
    const app = await issuesApp();
    await app.show();
    app.server.Asked.length = 0;
    await app.set({ q: "cra" });
    expect(app.server.Asked).toEqual([]);
    expect(app.numbers()).toEqual([1, 2]);
    await vi.waitUntil(() => app.server.Delays.length > 0);
    for (const end of app.server.Delays.splice(0)) end();
    await settled();
    expect(app.server.Asked.map(({ query }) => query)).toEqual(["cra"]);
    await app.set({ q: "crash " });
    await app.runtime.dispatch(submitIssueSearch, app.pageId());
    await settled();
    expect(app.server.Asked.map(({ query }) => query)).toEqual(["cra", "crash"]);
  });

  it("drops an answer for filters that have changed since", async () => {
    const app = await issuesApp();
    await app.show();
    let answerClosed = (_rows: IssueListResult) => {};
    app.server.answer = ({ state }) =>
      state === "closed" ? new Promise((resolve) => (answerClosed = resolve)) : list([5]);
    await app.set({ status: "closed" });
    expect(app.numbers()).toBeNull();
    await app.set({ status: "all" });
    answerClosed(list([6]));
    await settled();
    expect(app.numbers()).toEqual([5]);
    expect(app.server.Preferences.status).toBe("all");
  });

  it("adds the next rows, and rereads as far down as it had got", async () => {
    const app = await issuesApp();
    app.server.answer = ({ cursors }) =>
      cursors === undefined ? list([1], "second") : list([2], "third");
    await app.show();
    await app.runtime.dispatch(loadMoreIssues, app.pageId(), "github.com");
    await settled();
    expect(app.server.Asked.at(-1)!.cursors).toEqual({ [SCOPE]: "second" });
    expect(app.numbers()).toEqual([1, 2]);
    expect(app.page().LoadingMore).toBeNull();

    app.server.Asked.length = 0;
    await app.due();
    expect(app.server.Asked.map(({ cursors }) => cursors)).toEqual([
      undefined,
      { [SCOPE]: "second" },
    ]);
    expect(app.numbers()).toEqual([1, 2]);
  });

  it("keeps its rows when a read fails, and says why", async () => {
    const app = await issuesApp();
    await app.show();
    app.server.answer = () => {
      throw serverFailure("offline");
    };
    await app.due();
    expect(app.numbers()).toEqual([1, 2]);
    expect(app.page().Error).toBe("offline");
    app.server.answer = () => list([1]);
    await app.runtime.dispatch(refreshIssues, app.pageId());
    await settled();
    expect(app.server.Asked.at(-1)!.refresh).toBe(true);
    expect(app.page().Error).toBeNull();
  });

  it("rereads after an issue is written to, only while it shows", async () => {
    const app = await issuesApp({ commands: { moveIssue: () => undefined } as never });
    await app.show();
    await app.open(1);
    const move = async () => {
      await app.runtime.dispatch(moveIssue, shownIssue(app.page())!.$Id, "Closed");
      await settled();
    };
    app.server.Asked.length = 0;
    await move();
    expect(app.server.Asked).toHaveLength(1);
    await app.runtime.dispatch(openView, app.envId(), null);
    await move();
    expect(app.server.Asked).toHaveLength(1);
  });
});

describe("saved issue views", () => {
  it("keep the filters under a name, and the old ones when the device refuses", async () => {
    const app = await issuesApp();
    await app.show();
    await app.set({ label: ["bug"] });
    const id = (await app.runtime.dispatch(saveIssueView, app.pageId(), " Bugs "))!;
    expect(app.server.Views).toEqual([
      { Id: id, Name: "Bugs", Preferences: { who: "all", status: "open", label: ["bug"] } },
    ]);
    await app.set({ label: null, status: "closed" });
    await app.runtime.dispatch(changeIssueView, app.pageId(), id, null);
    expect(app.server.Views[0]!.Preferences).toEqual({ who: "all", status: "closed" });
    app.server.StoresViews = false;
    expect(await app.runtime.dispatch(deleteIssueView, app.pageId(), id)).toBe(false);
    expect(app.page().Views).toHaveLength(1);
    expect(app.takeToasts()).toMatchObject([{ Title: "Could not save issue views" }]);
  });
});

describe("the issues beside the list", () => {
  it("names the one in front in the address, without adding to the history", async () => {
    const app = await issuesApp();
    await app.show();
    const entries = app.address.history.entries.length;
    await app.open(1);
    await app.open(2);
    expect(app.address.view).toEqual({ Kind: "issues", Selected: reference(2) });
    expect(app.address.history.entries).toHaveLength(entries);
    await app.runtime.dispatch(closePageTabs, app.page().Panel, [
      surfaceId(app.page().Panel.Surfaces[1]!),
    ]);
    await settled();
    expect(app.address.view).toEqual({ Kind: "issues", Selected: reference(1) });
    await app.runtime.dispatch(togglePagePanel, app.page().Panel);
    await settled();
    expect(app.address.view).toEqual({ Kind: "issues", Selected: null });
  });

  it("brings its tabs back after a reload, with the address's own in front", async () => {
    const first = await issuesApp();
    await first.show();
    await first.open(1);
    const second = await issuesApp({ stored: first.stored });
    await second.show(reference(2));
    expect(second.page().Panel.Surfaces).toHaveLength(2);
    expect(second.address.view).toEqual({ Kind: "issues", Selected: reference(2) });
  });

  it("answers the panel's shortcuts, once it has a tab", async () => {
    const app = await issuesApp();
    await app.show();
    const press = async (command: Parameters<typeof runIssuesPanelShortcut>[0]) => {
      const taken = runIssuesPanelShortcut(command, app.page(), app.runtime.dispatch as never);
      await settled();
      return taken;
    };
    const copied = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copied },
    });
    onTestFinished(() => void Reflect.deleteProperty(navigator, "clipboard"));
    expect(await press("rightPanel.toggle")).toBe(false);
    await app.open(1);
    expect(await press("thread.copyReference")).toBe(true);
    expect(copied).toHaveBeenCalledWith(ISSUE_DETAIL.url);
    expect(await press("rightPanel.toggle")).toBe(true);
    expect(app.page().Panel.Open).toBe(false);
    expect(await press("rightPanel.close")).toBe(false);
    await press("rightPanel.toggleMaximized");
    expect(app.page().Panel).toMatchObject({ Open: true, Maximized: true });
    await press("rightPanel.close");
    expect(app.page().Panel.Surfaces).toHaveLength(0);
  });
});

describe("the Issues page on screen", () => {
  const calm = async () => {
    flush();
    await settled();
    flush();
  };
  async function drawn(app: IApp) {
    const host = document.body.appendChild(document.createElement("div"));
    const dispose = render(
      () => (
        <TreflexProvider value={app.runtime}>
          <Environment value={app.environment()}>
            <IssuesView state={app.page()} />
          </Environment>
        </TreflexProvider>
      ),
      host,
    );
    onTestFinished(() => {
      dispose();
      document.body.innerHTML = "";
    });
    await calm();
  }
  const text = () => document.body.textContent ?? "";
  const press = async (label: string) => {
    const found = [...document.querySelectorAll<HTMLElement>("button,[role^=menuitem]")].find(
      (held) => held.getAttribute("aria-label") === label || held.textContent?.trim() === label,
    );
    expect(found, label).toBeDefined();
    found!.click();
    await calm();
  };

  it("offers a retry when nothing could be read", async () => {
    const app = await issuesApp();
    app.server.answer = () => {
      throw serverFailure("gh is not signed in");
    };
    await app.show();
    await drawn(app);
    expect(text()).toContain("Could not load issues");
    expect(text()).toContain("gh is not signed in");
    app.server.answer = () => list([4]);
    await press("Retry");
    expect(text()).toContain("Issue 4");
  });

  it("offers every project back once all are hidden", async () => {
    const app = await issuesApp();
    await app.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: ISSUE_REFERENCE.ProjectId, title: "App", workspaceRoot: "/1" }],
        threads: [],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await app.show();
    await app.set({
      hideProjects: [[app.page().EnvironmentId, ISSUE_REFERENCE.ProjectId]] as never,
    });
    await drawn(app);
    expect(text()).toContain("Every project is hidden");
    await press("Show all projects");
    expect(text()).toContain("Issue 1");
  });

  it("reads what the filters can offer as their menu opens", async () => {
    const app = await issuesApp();
    await app.show();
    await drawn(app);
    expect(app.server.ChoicesAsked).toEqual([]);
    await press("Filters");
    expect(app.server.ChoicesAsked).toEqual([
      [
        {
          ProjectId: ISSUE_REFERENCE.ProjectId,
          Tracker: "github",
          Host: "github.com",
          Scope: "acme/app",
        },
      ],
    ]);
  });
});
