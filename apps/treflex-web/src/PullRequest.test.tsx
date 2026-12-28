import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { openPullRequests } from "./LinkedPullRequests";
import { refreshPullRequest } from "./PullRequest";
import { pullRequestsOf } from "./RightPanel";
import {
  ACTIVITY,
  comment,
  DETAIL,
  REFERENCE,
  shownPullRequest as shown,
} from "./testing/pullRequest";
import { THREAD_ID } from "./testing/threadFixture";

describe("the pull request tab", () => {
  it("shows the description, checks and comments", async () => {
    const app = await shown();
    await app.press("Checks");
    for (const words of ["Add a panel", "What it does.", "Unit tests", "First remark"])
      expect(app.host.textContent).toContain(words);
  });

  it("reads the checks on their own while it's open", async () => {
    let passed = { state: "open", checks: [{ ...DETAIL.checks[0], status: "success" }] };
    const app = await shown({
      checks: () => passed,
      capabilities: { pullRequestChecks: true },
    });
    expect(app.host.textContent).toContain("1 of 1 failing");
    await app.changed("checks");
    expect(app.host.textContent).toContain("All checks passed");
    expect(app.panel().Detail).toMatchObject({ title: "Add a panel", headBranch: "panel" });
    passed = { state: "merged", checks: [] };
    await app.changed("checks");
    expect(app.panel().Detail).toMatchObject({ state: "merged" });
    await app.changed("checks");
    expect(app.reads.pullRequestChecks).toHaveBeenCalledTimes(2);
    expect(app.reads.pullRequestDetail).toHaveBeenCalledOnce();
  });

  it("keeps one tab for each pull request", async () => {
    const app = await shown();
    await app.open(8);
    await app.open(7);
    expect(app.panels().map((panel) => panel.Reference.Number)).toEqual([7, 8]);
    expect(app.server.session().Panels.Right.FrontId).toContain("#7");
  });

  it("says why it couldn't be read, and reads it again when asked", async () => {
    let refuse = true;
    const app = await shown({
      detail: () => {
        if (refuse) throw serverFailure("Sign in to GitHub.");
        return DETAIL;
      },
    });
    expect(app.host.textContent).toContain("Sign in to GitHub.");
    refuse = false;
    await app.server.runtime.dispatch(refreshPullRequest, app.panel().$Id);
    await settled();
    flush();
    expect(app.reads.forgetPullRequest).toHaveBeenCalledOnce();
    expect(app.host.textContent).toContain("Add a panel");
    expect(app.host.textContent).not.toContain("Sign in to GitHub.");
  });

  it("keeps the description when only the conversation couldn't be read", async () => {
    const app = await shown({
      activity: () => {
        throw serverFailure("Rate limited.");
      },
    });
    expect(app.host.textContent).toContain("What it does.");
    expect(app.panel()).toMatchObject({ ActivityError: "Rate limited.", Activity: null });
  });

  it("reads again as the server says it changed, but only while it's on screen", async () => {
    let title = "Add a panel";
    const app = await shown({ detail: () => ({ ...DETAIL, title }) });
    title = "Add two panels";
    await app.changed("all");
    expect(app.host.textContent).toContain("Add two panels");
    const follows = () =>
      app.server.runtime.resources().some((row) => row.key === "PullRequest/Changes");
    expect(follows()).toBe(true);
    await app.server.runtime.dispatch(openPullRequests, app.server.sessionId());
    await settled();
    expect(follows()).toBe(false);
    const read = app.reads.pullRequestDetail.mock.calls.length;
    await app.open();
    expect(follows()).toBe(true);
    expect(app.reads.pullRequestDetail.mock.calls.length).toBe(read + 1);
  });

  it("adds a comment to the draft after the pull request, which goes in once", async () => {
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        comments: [comment("1", "First remark")],
      }),
    });
    const texts = () =>
      Object.values(app.server.session().Contexts).map((held) => (held as { text: string }).text);
    await app.press("Add to chat");
    expect(texts()).toHaveLength(2);
    expect(texts()[0]).toContain("is #7, titled `Add a panel`");
    expect(texts()[1]).toBe("ana: First remark");
    const draft = app.server.session().Draft;
    await app.press("Add to chat");
    expect(texts()).toHaveLength(2);
    expect(draft).not.toBe("");
  });

  it("lists commits on the timeline, and comes back to that view after a reload", async () => {
    const app = await shown();
    await app.press("Timeline");
    expect(app.host.textContent).toContain("Drew the panel");
    const { runtime } = await app.server.restore();
    await settled();
    const session = runtime.state.Environments[0]!.Local.ThreadSessions[THREAD_ID]!;
    expect(pullRequestsOf(session.Panels.Right)[0]).toMatchObject({
      Tab: "timeline",
      Reference: REFERENCE,
    });
  });
});
