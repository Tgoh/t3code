import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { DETAIL, PERMISSIONS, shownPullRequest } from "./testing/pullRequest";

const person = (login: string, isRequested = false, kind = "user") => ({
  id: `id-${login}`,
  kind,
  login,
  name: null,
  avatarUrl: null,
  isRequested,
});

const label = (name: string, isApplied = false) => ({
  name,
  color: null,
  description: null,
  isApplied,
});

const options = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];

const calm = async () => {
  await settled();
  flush();
};

const pick = async (name: string) => {
  const option = options().find((held) => held.textContent?.includes(name));
  expect(option, name).toBeDefined();
  option!.click();
  flush();
};

const search = async (text: string) => {
  const input = document.querySelector<HTMLInputElement>("[role=combobox]")!;
  input.value = text;
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
  await calm();
};

describe("asking for reviews", () => {
  it("sends nothing until the list closes, then takes back before it asks", async () => {
    const send = vi.fn((_effect: { Input: unknown }) => {});
    const app = await shownPullRequest({
      detail: () => ({ ...DETAIL, reviewers: [{ login: "ana", name: null, avatarUrl: null }] }),
      writes: {
        pullRequestReviewers: () => ({
          candidates: [person("ana", true), person("bo"), person("core", false, "team")],
          truncated: false,
        }),
        requestPullRequestReviewers: send as never,
      },
    });
    await app.press("Request a review");
    await pick("ana");
    await pick("bo");
    await pick("core");
    await pick("core");
    expect(send).not.toHaveBeenCalled();
    await app.press("Request a review");
    expect(send.mock.calls.map(([effect]) => effect.Input)).toEqual([
      { reviewers: [{ id: "id-ana", kind: "user" }], requested: false },
      { reviewers: [{ id: "id-bo", kind: "user" }], requested: true },
    ]);
  });

  it("asks the host for people its first page leaves out", async () => {
    const read = vi.fn((effect: { Query: string | null }) => ({
      candidates: effect.Query === null ? [person("ana")] : [person("zoe")],
      truncated: effect.Query === null,
    }));
    const app = await shownPullRequest({
      detail: () => ({
        ...DETAIL,
        capabilities: {
          ...DETAIL.capabilities,
          reviewers: { request: true, listCandidates: true, searchCandidates: true },
        },
      }),
      writes: { delay: () => undefined, pullRequestReviewers: read as never },
    });
    await app.press("Request a review");
    expect(document.body.textContent).toContain("Search to find them.");
    await search("zo");
    expect(read.mock.calls.map(([effect]) => effect.Query)).toEqual([null, "zo"]);
    expect(options().map((option) => option.textContent)).toEqual([expect.stringContaining("zoe")]);
  });
});

describe("changing labels", () => {
  it("shows picks at once, and takes back the ones the host refuses", async () => {
    let refuse: () => void = () => {};
    let applied = ["bug"];
    const app = await shownPullRequest({
      detail: () => ({ ...DETAIL, labels: applied.map((name) => ({ name, color: null })) }),
      writes: {
        pullRequestLabels: () => ({
          candidates: [label("bug", true), label("docs")],
          truncated: false,
        }),
        labelPullRequest: ((effect: { Input: { labels: string[]; applied: boolean } }) => {
          if (effect.Input.applied)
            return new Promise((_answer, reject) => {
              refuse = () => reject(serverFailure("No."));
            });
          applied = [];
          return undefined;
        }) as never,
      },
    });
    const shown = (name: string) =>
      [...app.host.querySelectorAll("[data-slot=badge]")].some((held) => held.textContent === name);
    await app.press("Change labels");
    await pick("docs");
    await pick("bug");
    app.control("Change labels")!.click();
    flush();
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    flush();
    expect([shown("docs"), shown("bug")]).toEqual([true, false]);
    refuse();
    await calm();
    expect([shown("docs"), shown("bug")]).toEqual([false, false]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not put docs on", Description: "No." },
    ]);
  });

  it("narrows to what's typed, and says why someone may not change them", async () => {
    let may = true;
    const app = await shownPullRequest({
      detail: () => ({ ...DETAIL, viewerPermissions: { ...PERMISSIONS, labels: may } }),
      writes: {
        pullRequestLabels: () => ({ candidates: [label("bug"), label("docs")], truncated: false }),
      },
    });
    await app.press("Change labels");
    await search("do");
    expect(options()).toHaveLength(1);
    await search("nothing");
    expect(document.body.textContent).toContain("No label matches that.");
    await app.press("Change labels");
    may = false;
    await app.changed("all");
    expect(app.control("Change labels")?.getAttribute("aria-disabled")).toBe("true");
  });
});
