import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { refreshPullRequest } from "./PullRequest";
import { AT, CAPABILITIES, DETAIL, shownPullRequest } from "./testing/pullRequest";

const item = (number: number, extra: object = {}) => ({
  number,
  name: `report-${number}`,
  author: "ana",
  commitSha: "aaaaaaaa1",
  markdown: null,
  ...extra,
});

interface IRead {
  Page: number;
  Head?: string;
  Html?: { number: number; updatedAt: string };
}

const list = (items: object[], hasNextPage = false) => ({ items, hasNextPage });

async function shown(answer: (read: IRead) => object, detail: () => object = () => ({})) {
  const read = vi.fn(answer);
  const app = await shownPullRequest({
    detail: () => ({
      ...DETAIL,
      capabilities: { ...CAPABILITIES, artifacts: true },
      ...detail(),
    }),
    writes: { pullRequestArtifacts: read },
  });
  const refresh = async () => {
    await app.server.runtime.dispatch(refreshPullRequest, app.panel().$Id);
    await settled();
    flush();
  };
  const asked = () => read.mock.calls.map(([held]) => [held.Page, held.Head, held.Html?.number]);
  return { ...app, refresh, asked, words: () => app.host.textContent };
}

describe("the Artifacts tab", () => {
  it("is offered only where the host keeps them", async () => {
    const app = await shownPullRequest();
    expect(app.control("Artifacts")).toBeUndefined();
  });

  it("reads them once it's opened, for the commit on screen, a page at a time", async () => {
    const app = await shown(({ Page }) => list([item(Page)], Page === 1));
    expect(app.asked()).toEqual([]);
    await app.press("Artifacts");
    expect(app.words()).toContain("report-1");
    await app.press("Next");
    expect(app.words()).toContain("report-2");
    expect(app.words()).not.toContain("report-1");
    await app.press("Summary");
    await app.press("Artifacts");
    expect(app.asked()).toEqual([
      [1, "aaaaaaaa1", undefined],
      [2, "aaaaaaaa1", undefined],
    ]);
  });

  it("shows a page's source, and runs it only once asked, again after it changes", async () => {
    let updatedAt = AT;
    let html = "<b>first</b>";
    const app = await shown(({ Html }) => ({
      ...list([item(1, { htmlUpdatedAt: updatedAt })]),
      ...(Html === undefined ? {} : { html }),
    }));
    await app.press("Artifacts");
    await app.press("report-1@anaaaaaaaa");
    expect(app.words()).toContain("<b>first</b>");
    expect(app.host.querySelector("iframe")).toBeNull();
    await app.press("Preview");
    const frame = app.host.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");

    updatedAt = "2026-01-02T00:00:00.000Z";
    html = "<b>second</b>";
    await app.refresh();
    expect(app.host.querySelector("iframe")).toBeNull();
    expect(app.words()).toContain("<b>second</b>");
  });

  it("says why they couldn't be read, and reads them again when asked", async () => {
    let refuse = true;
    const app = await shown(() => {
      if (refuse) throw serverFailure("Rate limited.");
      return list([]);
    });
    await app.press("Artifacts");
    expect(app.words()).toContain("Rate limited.");
    refuse = false;
    await app.press("Retry");
    expect(app.words()).toContain("No artifacts for this revision");
  });

  it("stays on the commit being looked at until the newer ones are loaded", async () => {
    let headSha = "aaaaaaaa1";
    const app = await shown(
      () => list([item(1)]),
      () => ({ headSha }),
    );
    await app.press("Artifacts");
    headSha = "bbbbbbbb2";
    await app.changed("all");
    expect(app.asked().map(([, head]) => head)).toEqual(["aaaaaaaa1"]);
  });
});
