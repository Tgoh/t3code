import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { issueComments, loadIssue, loadOlderComments, olderCursor } from "./Issue";
import { openIssue } from "./LinkedIssues";
import { issuesOf } from "./RightPanel";
import { connect } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";

const REFERENCE = {
  ProjectId: thread().projectId,
  Tracker: "github",
  Host: "github.com",
  Scope: "acme/app",
  Key: "7",
};

const comment = (id: string) => ({ id, body: id, author: null, url: null });

const detail = (more: object = {}) => ({
  displayKey: "#7",
  title: "Broken",
  comments: [comment("c3"), comment("c4")],
  commentsCursor: "page-2",
  ...more,
});

async function opened(commands: object) {
  const server = await connect({
    address: THREAD_ID,
    commands: { delay: () => {}, ...commands } as never,
  });
  const open = async (reference = REFERENCE) => {
    await server.runtime.dispatch(openIssue, server.sessionId(), reference, null, "#7");
    await settled();
  };
  await open();
  const right = () => server.session().Panels.Right;
  const issue = () => issuesOf(right())[0]!;
  return { server, open, right, issue };
}

describe("an issue's tab", () => {
  it("reads the issue once, and opens again for another spelling of it", async () => {
    const issueDetail = vi.fn(() => detail());
    const app = await opened({ issueDetail });
    await app.open({ ...REFERENCE, Host: "GitHub.com", Scope: "Acme/App" });
    expect(app.right().Surfaces).toHaveLength(1);
    expect(app.issue().Detail?.title).toBe("Broken");
    expect(issueDetail).toHaveBeenCalledTimes(1);
  });

  it("puts older comments first, without repeats, until there are no more", async () => {
    const issueComments_ = vi.fn(() => ({
      comments: [comment("c1"), comment("c2"), comment("c3")],
      nextCursor: null,
    }));
    const app = await opened({ issueDetail: () => detail(), issueComments: issueComments_ });
    expect(olderCursor(app.issue())).toBe("page-2");
    await app.server.runtime.dispatch(loadOlderComments, app.issue().$Id);
    await settled();
    expect(issueComments(app.issue()).map((held) => held.id)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(olderCursor(app.issue())).toBeNull();
  });

  it("keeps what it read when a refresh fails, and says so", async () => {
    let fails = false;
    const app = await opened({
      issueDetail: () => {
        if (fails) throw serverFailure("Rate limited.");
        return detail();
      },
    });
    fails = true;
    await app.server.runtime.dispatch(loadIssue, app.issue().$Id, true);
    await settled();
    expect(app.issue().Error).toContain("Rate limited.");
    expect(app.issue().Detail?.title).toBe("Broken");
  });
});
