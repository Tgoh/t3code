import { flush } from "solid-js";
import { action, settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { openPullRequest } from "./LinkedPullRequests";
import { type IPullRequestPanel, refreshPullRequest, unfollowPullRequest } from "./PullRequest";
import {
  loadMoreFiles,
  loadThreadComments,
  loadWithheld,
  pickCommit,
  retryDiff,
  tickFiles,
} from "./PullRequestCode";
import {
  addLineComment,
  beginLineComment,
  editReply,
  sendReply,
  writeLineComment,
} from "./PullRequestWriting";
import { pathDigest } from "./testing/pathDigest";
import {
  ACTIVITY,
  CAPABILITIES,
  comment,
  DETAIL,
  REFERENCE,
  shownPullRequest,
  URL,
} from "./testing/pullRequest";

vi.mock("./PullRequestCodeTab", () => ({ default: () => null }));

interface IDiffRead {
  Commit?: string;
  Cursor?: string;
  Path?: string;
}

const patchOf = (path: string) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,2 +1,2 @@",
    "-one",
    "+one changed",
    " two",
    "",
  ].join("\n");

const page = (path: string, nextCursor: string | null = null) => ({
  patch: patchOf(path),
  truncated: false,
  nextCursor,
});

const refused = () => {
  throw serverFailure("No.");
};

const leave = action(function* leave(draft: IPullRequestPanel) {
  yield* unfollowPullRequest(draft);
});

async function shown({
  diff = () => page("src/a.ts"),
  detail = () => ({}),
  viewed = () => [],
  ...options
}: {
  diff?: (read: IDiffRead) => object;
  detail?: () => object;
  viewed?: () => object[];
  activity?: () => object;
  writes?: Record<string, (effect: never) => unknown>;
} = {}) {
  const diffs = vi.fn(diff);
  const ticks = vi.fn(viewed);
  const app = await shownPullRequest({
    ...options,
    detail: () => ({
      ...DETAIL,
      capabilities: { ...CAPABILITIES, diff: true, viewedFiles: "host" },
      ...detail(),
    }),
    writes: {
      pullRequestDiff: diffs,
      pullRequestFilesViewed: () => ({ files: ticks(), truncated: false }),
      delay: () => undefined,
      ...options.writes,
    },
  });
  const run = async (act: unknown, ...args: unknown[]) => {
    await app.server.runtime.dispatch(act as never, app.panel().$Id as never, ...(args as never[]));
    await settled();
    flush();
  };
  const follow = async (path: string) => {
    await app.server.runtime.dispatch(
      openPullRequest,
      app.server.sessionId(),
      REFERENCE,
      `${URL}${path}`,
      true,
    );
    await settled();
    flush();
  };
  const asked = () =>
    diffs.mock.calls.map(([{ Commit, Cursor, Path }]) =>
      Object.fromEntries(
        Object.entries({ Commit, Cursor, Path }).filter(([, value]) => value !== undefined),
      ),
    );
  return { ...app, diffs, ticks, run, follow, asked, code: () => app.panel().Code! };
}

describe("reading a pull request's changes", () => {
  it("reads them when the tab is first in front, then a page at a time", async () => {
    const app = await shown({
      diff: ({ Cursor }) => (Cursor === undefined ? page("a.ts", "2") : page("b.ts")),
    });
    expect(app.diffs).not.toHaveBeenCalled();
    await app.press("Code");
    expect(app.asked()).toEqual([{}]);
    await app.run(loadMoreFiles);
    await app.run(loadMoreFiles);
    expect(app.asked()).toEqual([{}, { Cursor: "2" }]);
    expect(app.code().Slices).toHaveLength(2);
    await app.press("Summary");
    await app.press("Code");
    expect(app.diffs).toHaveBeenCalledTimes(2);
  });

  it("asks again for the page that failed, and not before it's told to", async () => {
    let fails = true;
    const app = await shown({
      diff: ({ Cursor }) => {
        if (Cursor === undefined) return page("a.ts", "2");
        return fails ? refused() : page("b.ts");
      },
    });
    await app.press("Code");
    await app.run(loadMoreFiles);
    expect(app.code().Error).toBe("No.");
    await app.run(loadMoreFiles);
    expect(app.diffs).toHaveBeenCalledTimes(2);
    fails = false;
    await app.run(retryDiff);
    expect(app.asked().at(-1)).toEqual({ Cursor: "2" });
    expect(app.code().Error).toBeUndefined();
    expect(app.code().Slices).toHaveLength(2);
  });

  it("reads them again when they're asked for, only while they're in front", async () => {
    const app = await shown();
    await app.press("Code");
    await app.run(refreshPullRequest);
    expect(app.diffs).toHaveBeenCalledTimes(2);
    await app.press("Summary");
    await app.run(refreshPullRequest);
    expect(app.diffs).toHaveBeenCalledTimes(2);
    await app.press("Code");
    expect(app.diffs).toHaveBeenCalledTimes(3);
  });

  it("shows one commit's, and goes back to them all when that commit is gone", async () => {
    let commits: object[] = ACTIVITY.commits;
    const app = await shown({ activity: () => ({ ...ACTIVITY, commits }) });
    await app.press("Code");
    await app.run(pickCommit, "abcdef1234");
    expect(app.asked()).toEqual([{}, { Commit: "abcdef1234" }]);
    commits = [];
    await app.run(refreshPullRequest);
    expect(app.code().Commit).toBeNull();
    expect(app.asked().at(-1)).toEqual({});
  });

  it("opens a commit from the timeline", async () => {
    const app = await shown();
    await app.press("Timeline");
    await app.press("View commit abcdef1");
    expect(app.panel().Tab).toBe("code");
    expect(app.asked()).toEqual([{ Commit: "abcdef1234" }]);
  });

  it("unfolds a file its host held back once it's read, but not each time after", async () => {
    const app = await shown();
    await app.press("Code");
    await app.run(loadWithheld, "big.ts");
    expect(app.asked().at(-1)).toEqual({ Path: "big.ts" });
    expect(app.code().Withheld["big.ts"]).toMatchObject({
      Reading: false,
      Patch: patchOf("src/a.ts"),
    });
    expect(app.code().Folds["all"]!.Source.Choices).toEqual({ "big.ts": false });
  });
});

describe("following a link to a pull request's changes", () => {
  it("reads on until it finds the file, and picks its lines", async () => {
    const app = await shown({
      diff: ({ Cursor }) => (Cursor === undefined ? page("a.ts", "2") : page("b.ts", "3")),
    });
    await app.follow(`/files#diff-${await pathDigest("b.ts")}R1-R2`);
    expect(app.panel().Tab).toBe("code");
    expect(app.asked()).toEqual([{}, { Cursor: "2" }]);
    expect(app.code()).toMatchObject({
      Link: null,
      Reveal: { Path: "b.ts", Range: { start: 1, end: 2, side: "additions" } },
    });
  });

  it("gives up at the last page", async () => {
    const app = await shown();
    await app.follow(`/files#diff-${await pathDigest("missing.ts")}`);
    expect(app.code()).toMatchObject({ Link: null, Reveal: null });
  });

  it("shows the commit it names, or them all when that isn't one of this one's", async () => {
    const oid = "a".repeat(40);
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        commits: [{ oid, messageHeadline: "Drew it", committedDate: DETAIL.createdAt }],
      }),
    });
    await app.follow(`/commits/${oid}`);
    expect(app.code().Commit).toBe(oid);
    await app.follow(`/commits/${"b".repeat(40)}`);
    expect(app.code().Commit).toBeNull();
  });
});

describe("ticking files as viewed", () => {
  const tick = (path: string) => [path, [{ Path: path }], true, false] as never[];

  it("sends the ticks, and keeps them until the host has them", async () => {
    let held: object[] = [];
    const send = vi.fn(({ Input }: { Input: { files: { path: string }[] } }) => {
      held = Input.files.map(({ path }) => ({ path, state: "viewed" }));
    });
    const app = await shown({
      viewed: () => held,
      writes: { tickPullRequestFiles: send as never },
    });
    await app.press("Code");
    await app.run(tickFiles, ...tick("a.ts"));
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0].Input).toEqual({ files: [{ path: "a.ts", viewed: true }] });
    expect(app.code().Viewed).toMatchObject({ States: { "a.ts": "viewed" }, Pressed: {} });
  });

  it("takes them back when the host refuses", async () => {
    const app = await shown({ writes: { tickPullRequestFiles: refused } });
    await app.press("Code");
    await app.run(tickFiles, ...tick("a.ts"));
    expect(app.code().Viewed.Pressed).toEqual({});
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Could not update viewed files" }]);
  });

  it("sends the ones still waiting when the tab goes away", async () => {
    const leaving = vi.fn();
    const app = await shown({
      writes: { delay: () => new Promise(() => {}), tickPullRequestFilesLeaving: leaving },
    });
    await app.press("Code");
    void app.server.runtime.dispatch(tickFiles as never, app.panel().$Id as never, ...tick("a.ts"));
    await vi.waitFor(() => expect(app.code().Viewed.Pressed["a.ts"]).toBeDefined());
    void app.server.runtime.dispatch(leave, app.panel().$Id);
    await vi.waitFor(() => expect(leaving).toHaveBeenCalledOnce());
    expect(leaving.mock.calls[0]![0].Input).toEqual({ files: [{ path: "a.ts", viewed: true }] });
  });
});

describe("conversations on the changes", () => {
  const thread = (id: string, isResolved: boolean) => ({
    id,
    path: "src/a.ts",
    line: 1,
    side: "right",
    isResolved,
    isOutdated: false,
    comments: [comment("r1", "Rename this", { kind: "review-comment" })],
    nextCommentsCursor: "2",
  });
  const activity = () => ({ ...ACTIVITY, reviewThreads: [thread("t", false)] });

  it("keeps one on screen that's resolved while it's being read", async () => {
    let resolved = false;
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        reviewThreads: [thread("now", resolved), thread("before", true)],
      }),
    });
    await app.press("Code");
    resolved = true;
    await app.run(refreshPullRequest);
    expect(app.code().Shown).toEqual({ now: true });
  });

  it("reads the rest of a long one, once each", async () => {
    const more = vi.fn(({ Input }: { Input: { cursor: string } }) =>
      Input.cursor === "2"
        ? { comments: [comment("r2", "Second")], nextCursor: "3" }
        : { comments: [comment("r2", "Second"), comment("r3", "Third")], nextCursor: null },
    );
    const app = await shown({ activity, writes: { pullRequestThreadComments: more as never } });
    await app.press("Code");
    await app.run(loadThreadComments, "t", "2");
    await app.run(loadThreadComments, "t", "3");
    const { Comments, Next } = app.code().Loaded["t"]!;
    expect(Comments.map(({ id }) => id)).toEqual(["r2", "r3"]);
    expect(Next).toBeNull();
  });

  it("sends a reply, and keeps what's written when the host refuses it", async () => {
    let refuses = true;
    const send = vi.fn((_effect: { Input: object }) => {
      if (refuses) refused();
    });
    const app = await shown({ activity, writes: { replyOnPullRequest: send as never } });
    await app.press("Code");
    await app.run(editReply, "t", { Open: true, Text: " Done \n" });
    await app.run(sendReply, "t");
    expect(app.code().Replies["t"]).toEqual({ Open: true, Text: " Done \n", Sending: false });
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Reply could not be posted" }]);
    refuses = false;
    await app.run(sendReply, "t");
    expect(send.mock.calls[1]![0].Input).toMatchObject({ threadId: "t" });
    expect(app.code().Replies).toEqual({});
    expect(app.reads.pullRequestActivity).toHaveBeenCalledTimes(2);
  });

  it("holds a line's comment for the review, which sends it", async () => {
    const review = vi.fn();
    const app = await shown({ writes: { reviewPullRequest: review } });
    await app.press("Code");
    const position = { kind: "added", newLine: 1 } as const;
    await app.run(beginLineComment, {
      FileKey: "k",
      Version: 1,
      Path: "src/a.ts",
      Range: { start: 1, end: 1, side: "additions" },
      Position: position,
    });
    await app.run(writeLineComment, " Why? ");
    await app.run(addLineComment, "c1");
    expect(app.code().Draft).toBeNull();
    await app.press("Finish review");
    await app.press("Submit review");
    expect(review.mock.calls[0]![0].Input).toMatchObject({
      verdict: "comment",
      body: "",
      comments: [{ path: "src/a.ts", position, body: "Why?" }],
    });
    expect(review.mock.calls[0]![0].Input.comments[0]).not.toHaveProperty("id");
    expect(app.panel().Written.Lines).toEqual([]);
  });
});
