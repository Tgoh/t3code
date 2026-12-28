import {
  type PullRequestActivity,
  type PullRequestCheck,
  type PullRequestDetail,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { checksState, checksSummary, groupChecks } from "./pullRequestChecks";
import { commentRecord, readableBody } from "./pullRequestContext";
import {
  commentCount,
  conversationItems,
  filterItems,
  reviewersOf,
  timelineEvents,
  timelineRows,
  visibleBody,
} from "./pullRequestConversation";
import { bodySegments, commentPreview } from "./pullRequestMarkdown";

const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
const actor = (login: string) => ({ login, name: null, avatarUrl: null });
const GITHUB = SourceControlProviderKind.make("github");
const URL = "https://github.com/acme/app/pull/7";

const comment = (id: string, minute: number, extra: object = {}) => ({
  id,
  kind: "issue-comment",
  author: actor("ana"),
  body: `Remark ${id}`,
  createdAt: at(minute),
  url: `${URL}#${id}`,
  path: null,
  reviewState: null,
  ...extra,
});

const reviewThread = (id: string, comments: object[], extra: object = {}) => ({
  id,
  path: "src/a.ts",
  line: 12,
  side: "right",
  isResolved: false,
  isOutdated: false,
  comments,
  ...extra,
});

const activity = (extra: object) =>
  ({
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [],
    ...extra,
  }) as unknown as PullRequestActivity;

describe("a pull request's conversation", () => {
  it("puts each review thread where it began, and counts its replies once", () => {
    const items = conversationItems(
      activity({
        comments: [comment("a", 1), comment("r1", 2), comment("b", 3)],
        reviewThreads: [
          reviewThread("t", [comment("r2", 4), comment("r1", 2)], { commentCount: 5 }),
        ],
      }),
    );
    expect(items.map((item) => item.Id)).toEqual(["a", "t", "b"]);
    expect(items[1]).toMatchObject({ Root: { id: "r1" }, Unread: 3, HasUnread: true });
    expect(commentCount(items)).toBe(4);
  });

  it("hides resolved threads when asked to", () => {
    const items = conversationItems(
      activity({
        comments: [comment("a", 1)],
        reviewThreads: [reviewThread("t", [comment("r", 2)], { isResolved: true })],
      }),
    );
    const ids = (Resolved: boolean) =>
      filterItems(items, { Bots: true, Resolved }, GITHUB).map((item) => item.Id);
    expect(ids(true)).toEqual(["a", "t"]);
    expect(ids(false)).toEqual(["a"]);
  });

  it("lists those asked for a review with their verdict, then others who gave one", () => {
    const review = (id: string, login: string, reviewState: string) =>
      comment(id, 1, { kind: "review", author: actor(login), reviewState });
    expect(
      reviewersOf(
        [actor("Sam"), actor("lee")],
        activity({
          comments: [review("1", "sam", "APPROVED"), review("2", "kim", "CHANGES_REQUESTED")],
        }),
      ).map((held) => [held.Actor?.login.toLowerCase(), held.Outcome]),
    ).toEqual([
      ["sam", "approved"],
      ["lee", null],
      ["kim", "changes-requested"],
    ]);
  });

  it("folds plain comments in a row on the timeline, under a name new ones don't change", () => {
    const detail = {
      createdAt: at(0),
      author: actor("sam"),
      mergedAt: at(9),
      closedAt: at(9),
    } as unknown as PullRequestDetail;
    const rows = (comments: object[], order: "newest" | "oldest") =>
      timelineRows(
        timelineEvents(
          detail,
          activity({
            comments,
            commits: [{ oid: "c1", messageHeadline: "Work", committedDate: at(1) }],
          }),
          order,
        ),
        order,
      ).map((row) => row.Id);
    const two = [comment("a", 2), comment("b", 3)];
    expect(rows(two, "oldest")).toEqual(["opened", "c1", "comments:a", "merged"]);
    expect(rows([...two, comment("c", 4)], "newest")).toEqual([
      "merged",
      "comments:a",
      "c1",
      "opened",
    ]);
  });
});

describe("a comment's text", () => {
  it("drops HTML comments, but not those shown as code", () => {
    expect(visibleBody("<!-- marker -->\n")).toBeNull();
    expect(readableBody("Before\n<!-- note -->\nAfter `<!-- kept -->`")).toBe(
      "Before\nAfter `<!-- kept -->`",
    );
  });

  it("reads as one line on a folded card", () => {
    expect(commentPreview("## Title\n\nSome **bold** `code`<!-- x --> and more", GITHUB)).toBe(
      "Title Some bold code and more",
    );
  });

  it("keeps a body with footnotes whole", () => {
    const body = "A[^1]\n\n![shot](https://example.com/a.png)\n\n[^1]: Note";
    expect(bodySegments(body)).toHaveLength(1);
  });

  it("hands over a line's whole thread, and nothing for one without words", () => {
    const held = activity({
      reviewThreads: [
        reviewThread("t", [comment("1", 1), comment("2", 2, { author: actor("lee") })], {
          side: "left",
        }),
        reviewThread("empty", [comment("3", 3, { body: "<!-- bot -->" })]),
      ],
    });
    const [spoken, empty] = conversationItems(held);
    const detail = { number: 7, url: URL } as unknown as PullRequestDetail;
    expect(commentRecord(detail, held, spoken!)).toMatchObject({
      label: "#7 a.ts L12 (before)",
      filePath: "src/a.ts",
      startIndex: 11,
      text: "ana: Remark 1\nlee: Remark 2",
    });
    expect(commentRecord(detail, held, empty!)).toBeNull();
  });
});

describe("a pull request's checks", () => {
  const checks = (...statuses: string[]) =>
    statuses.map((status) => ({
      name: status,
      status,
      description: null,
      url: status === "action-required" ? "https://github.com/acme/app/actions/runs/1" : null,
    })) as PullRequestCheck[];

  it.each([
    [["success", "failure", "pending"], "failing", "1 of 3 failing"],
    [["success", "pending"], "pending", "1 of 2 running"],
    [["success", "action-required"], "pending", "1 workflow awaiting approval"],
    [["success", "skipped"], "passing", "1 of 2 passing"],
    [["success"], "passing", "All checks passed"],
    [["skipped"], null, "0 of 1 passing"],
    [[], null, "No checks reported"],
  ])("%j reads as %s: %s", (statuses, state, summary) => {
    expect(checksState(checks(...statuses))).toBe(state);
    expect(checksSummary(checks(...statuses))).toBe(summary);
  });

  it("puts those that need someone first", () => {
    const { Unfinished, Finished } = groupChecks(checks("pending", "success", "failure"));
    expect(Unfinished.map((check) => check.status)).toEqual(["failure", "pending"]);
    expect(Finished).toHaveLength(1);
  });
});
