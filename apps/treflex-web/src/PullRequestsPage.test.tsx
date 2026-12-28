import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { commandThreadId } from "./Environment";
import {
  closePulls,
  loadMorePulls,
  openPull,
  pullsShown,
  refreshPulls,
  setPullsPreferences,
  togglePulls,
} from "./PullRequestsPage";
import { surfaceId } from "./RightPanel";
import { openView } from "./Settings";
import { DETAIL } from "./testing/pullRequest";
import { pullEntry, pullList, pullReference, pullsApp } from "./testing/pulls";

type IApp = Awaited<ReturnType<typeof pullsApp>>;

const shown = (app: IApp) => app.runtime.select(pullsShown, app.page());
const numbers = (app: IApp) => {
  const { Groups, Rows } = shown(app);
  return Groups.map((group) => [
    group.Key,
    ...group.Rows.map((key) => Rows.get(key)!.Entry.number),
  ]);
};
const following = (app: IApp) =>
  app.runtime
    .resources()
    .filter((row) => /^PullRequests?\/Changes$/.test(String(row.key)))
    .map((row) => row.key);
const set = async (app: IApp, patch: Parameters<typeof setPullsPreferences>[1]) => {
  void app.runtime.dispatch(setPullsPreferences, app.pageId(), patch);
  await settled();
};
const search = async (app: IApp, q: string) => {
  void app.runtime.dispatch(setPullsPreferences, app.pageId(), { q });
  await app.typed();
};

describe("the Pull requests page", () => {
  it("groups the viewer's own rows and those waiting on them, past what the list reaches", async () => {
    const app = await pullsApp();
    app.server.Authored = [pullEntry(7, { author: { login: "tam", name: null, avatarUrl: null } })];
    app.server.Reviewing = [pullEntry(2)];
    await app.show();
    expect(numbers(app)).toEqual([
      ["authored", 7],
      ["reviewRequested", 2],
      ["others", 1],
    ]);
  });

  it("keeps its rows while it's away and follows changes only while it shows", async () => {
    const app = await pullsApp();
    await app.show();
    expect(following(app)).toEqual(["PullRequests/Changes"]);
    expect(app.runtime.select(commandThreadId, app.environment())).toBeNull();
    await app.runtime.dispatch(openView, app.envId(), null);
    await settled();
    expect(following(app)).toEqual([]);
    expect(shown(app).State).toBe("rows");

    app.server.Rows = [pullEntry(3)];
    await app.show();
    expect(numbers(app).flat()).toContain(3);
    app.server.Rows = [pullEntry(4)];
    await app.changed("checks");
    expect(numbers(app).flat()).toContain(3);
    await app.changed();
    expect(numbers(app).flat()).toContain(4);
  });

  it("asks once the typing stops, and shows the matches it has until the host answers", async () => {
    const app = await pullsApp();
    await app.show();
    app.server.Asked.length = 0;
    await set(app, { q: "Change 2" });
    expect(app.server.Asked).toEqual([]);
    expect(numbers(app).flat()).toEqual(["others", 2]);
    expect(shown(app).Searching).toBe(true);

    app.server.answer = () => pullList([pullEntry(9, { title: "Found by its description" })]);
    await app.typed();
    expect(app.server.Asked[0]!.query).toBe("Change 2");
    // The host missed row 2, which the page already had.
    expect(numbers(app).flat()).toEqual(["others", 9, 2]);
    expect([...shown(app).Rows.values()].map((row) => row.Elsewhere)).toEqual([true, false]);

    app.server.answer = null;
    await search(app, "");
    expect(numbers(app).flat()).toEqual(["others", 1, 2]);
  });

  it("turns typed qualifiers into filters beside those of the menu", async () => {
    const app = await pullsApp();
    await app.show();
    await set(app, { draft: "hide" });
    app.server.Asked.length = 0;
    await search(app, "author:sam crash");
    expect(app.server.Asked[0]).toMatchObject({
      query: "crash",
      filters: { draft: "hide", author: "sam" },
    });
  });

  it("drops an answer for filters that have changed since", async () => {
    const app = await pullsApp();
    await app.show();
    let answerClosed = (_rows: ReturnType<typeof pullList>) => {};
    app.server.answer = ({ state }) =>
      state === "closed"
        ? new Promise((resolve) => (answerClosed = resolve))
        : pullList([pullEntry(5, { state: "merged" })]);
    await set(app, { state: "closed" });
    expect(shown(app).State).toBe("loading");
    await set(app, { state: "merged" });
    answerClosed(pullList([pullEntry(6, { state: "closed" })]));
    await settled();
    expect(numbers(app).flat()).toEqual(["others", 5]);
    expect(app.server.Preferences.state).toBe("merged");
  });

  it("adds a page after the rows it has, and reads as many again when something changes", async () => {
    const app = await pullsApp();
    const cursor = { "github.com:acme/app": "next" };
    app.server.answer = ({ cursors }) =>
      cursors === undefined
        ? pullList([pullEntry(1)], { nextCursors: cursor, truncated: true } as never)
        : pullList([pullEntry(1), pullEntry(2)]);
    await app.show();
    expect(shown(app).More).toBe(true);
    await app.runtime.dispatch(loadMorePulls, app.pageId());
    await settled();
    expect(app.server.Asked.at(-1)!.cursors).toEqual(cursor);
    expect(numbers(app).flat()).toEqual(["others", 1, 2]);

    app.server.answer = () =>
      pullList(Array.from({ length: 120 }, (_, index) => pullEntry(index + 1)));
    await app.changed();
    await app.changed();
    const lists = app.server.Asked.filter(({ involvement }) => involvement === "all");
    expect(lists.at(-1)!.limit).toBe(198);
  });

  it("says why a list couldn't be read, keeping the rows it had", async () => {
    const app = await pullsApp();
    app.server.answer = () => "gh is not signed in";
    await app.show();
    expect(shown(app).State).toBe("failed");
    expect(app.page().Error?.Text).toBe("gh is not signed in");

    app.server.answer = null;
    await app.changed();
    expect(shown(app).State).toBe("failed");
    await app.runtime.dispatch(refreshPulls, app.pageId());
    await settled();
    expect(app.server.Forgotten).toBe(1);
    expect(shown(app).State).toBe("rows");

    app.server.answer = () => "offline";
    await app.changed();
    expect(shown(app).State).toBe("rows");
    expect(app.page().Error?.Text).toBe("offline");
  });

  it("reads the sizes a list left out, once", async () => {
    const app = await pullsApp();
    app.server.Rows = [pullEntry(1, { additions: 0, deletions: 0 }), pullEntry(2)];
    app.server.Stats = [
      {
        host: "github.com",
        repository: "acme/app",
        number: 1,
        projectId: pullReference(1).ProjectId,
        additions: 40,
        deletions: 2,
      } as never,
    ];
    await app.show();
    const row = [...shown(app).Rows.values()].find(({ Entry }) => Entry.number === 1)!;
    expect(row.Entry.additions).toBe(40);
    const asked = app.server.StatsAsked.length;
    await app.changed();
    expect(app.server.StatsAsked).toHaveLength(asked);
  });
});

describe("the pull requests beside the list", () => {
  it("names the one in front in the address, and follows only that one", async () => {
    const app = await pullsApp();
    await app.show();
    const entries = app.address.history.entries.length;
    await app.runtime.dispatch(openPull, app.pageId(), pullReference(1), null);
    await app.runtime.dispatch(openPull, app.pageId(), pullReference(2), null);
    await settled();
    expect(app.address.view).toEqual({ Kind: "pulls", Selected: pullReference(2) });
    expect(app.address.history.entries).toHaveLength(entries);
    expect(following(app)).toEqual(["PullRequests/Changes", "PullRequest/Changes"]);

    await app.runtime.dispatch(closePulls, app.pageId(), [
      surfaceId(app.page().Panel.Surfaces[1]!),
    ]);
    await settled();
    expect(app.address.view).toEqual({ Kind: "pulls", Selected: pullReference(1) });
    await app.runtime.dispatch(togglePulls, app.pageId());
    await settled();
    expect(app.address.view).toEqual({ Kind: "pulls", Selected: null });
    expect(following(app)).toEqual(["PullRequests/Changes"]);
  });

  it("brings its tabs back after a reload, with the address's own in front", async () => {
    const first = await pullsApp();
    await first.show();
    await first.runtime.dispatch(openPull, first.pageId(), pullReference(1), null);
    await settled();

    const second = await pullsApp({ stored: first.stored });
    await second.show(pullReference(2));
    expect(second.page().Panel.Surfaces.map(surfaceId)).toHaveLength(2);
    expect(second.address.view).toEqual({ Kind: "pulls", Selected: pullReference(2) });

    const third = await pullsApp({ stored: second.stored });
    await third.show();
    expect(third.address.view).toEqual({ Kind: "pulls", Selected: pullReference(2) });
  });

  it("shows a row as its open tab knows it", async () => {
    const app = await pullsApp();
    app.server.Rows = [pullEntry(1, { updatedAt: "2025-01-01T00:00:00.000Z" })];
    await app.show();
    app.server.Detail = (number) => ({ ...DETAIL, number, title: "Renamed since" });
    await app.runtime.dispatch(openPull, app.pageId(), pullReference(1), null);
    await settled();
    const [row] = [...shown(app).Rows.values()];
    expect(row!.Entry.title).toBe("Renamed since");
  });
});
