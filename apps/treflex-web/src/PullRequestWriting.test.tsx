import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import type { IPullRequestDraft } from "./Infrastructure/pullRequestDrafts";
import { serverFailure } from "./Infrastructure/serverError";
import { ACTIVITY, comment, DETAIL, PERMISSIONS, shownPullRequest } from "./testing/pullRequest";

type IOptions = NonNullable<Parameters<typeof shownPullRequest>[0]>;

const refused = () => {
  throw serverFailure("No.");
};

/** A write that waits for the test to answer it, once per call. */
function held() {
  const waiting: { answer: () => void; refuse: () => void }[] = [];
  const write = vi.fn(
    (_effect: { Input: unknown }) =>
      new Promise<void>((resolve, reject) =>
        waiting.push({ answer: resolve, refuse: () => reject(serverFailure("No.")) }),
      ),
  );
  return { write, waiting };
}

const calm = async () => {
  await settled();
  flush();
};

/** For a write a test is holding, which `settled` would wait for. */
const started = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  flush();
};

async function shown(options: IOptions = {}) {
  const app = await shownPullRequest(options);
  const field = (name: string) => {
    const found = document.querySelector<HTMLTextAreaElement>(`[aria-label="${name}"]`);
    expect(found, name).not.toBeNull();
    return found!;
  };
  const type = async (name: string, text: string) => {
    const target = field(name);
    target.focus();
    target.value = text;
    target.setSelectionRange(text.length, text.length);
    target.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    await calm();
  };
  const key = async (name: string, init: KeyboardEventInit) => {
    field(name).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
    flush();
    await calm();
  };
  const click = (name: string) => {
    const button = app.control(name);
    expect(button, name).toBeDefined();
    button!.click();
    flush();
  };
  return { ...app, field, type, key, click };
}

const COMPOSE = "Comment on pull request";
const COMMENT = "Comment on this pull request";
const SUMMARY = "Review summary";

describe("commenting on a pull request", () => {
  it("sends what's written, empties the field and reads the conversation again", async () => {
    const send = vi.fn();
    const app = await shown({ writes: { commentOnPullRequest: send } });
    await app.press(COMPOSE);
    await app.type(COMMENT, "  Looks good\n");
    await app.key(COMMENT, { key: "Enter", ctrlKey: true });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toMatchObject({ Body: expect.stringContaining("Looks good") });
    expect(app.panel()).toMatchObject({ Composer: null, Written: { Comment: "" } });
    expect(app.reads.pullRequestActivity).toHaveBeenCalledTimes(2);
  });

  it("keeps what's written when the host refuses it, and doesn't close the pull request", async () => {
    const act = vi.fn();
    const app = await shown({ writes: { commentOnPullRequest: refused, actOnPullRequest: act } });
    await app.press(COMPOSE);
    await app.type(COMMENT, "Not needed");
    await app.press("Close with comment");
    await app.press("Confirm close?");
    expect(act).not.toHaveBeenCalled();
    expect(app.field(COMMENT).value).toBe("Not needed");
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Could not post the comment" }]);
  });

  it("asks before closing with a comment, and posts it first", async () => {
    const calls: string[] = [];
    const app = await shown({
      writes: {
        commentOnPullRequest: () => void calls.push("comment"),
        actOnPullRequest: ((effect: { Input: { action: string } }) =>
          void calls.push(effect.Input.action)) as never,
      },
    });
    await app.press(COMPOSE);
    await app.type(COMMENT, "Not needed");
    await app.press("Close with comment");
    expect(calls).toEqual([]);
    await app.press("Confirm close?");
    expect(calls).toEqual(["comment", "close"]);
  });

  it("keeps what's written for the next time the tab is shown", async () => {
    const drafts = new Map<string, IPullRequestDraft>();
    const writes = {
      storedPullRequestDraft: ({ Key }: { Key: string }) => drafts.get(Key) ?? null,
      storePullRequestDraft: ({ Key, Draft }: { Key: string; Draft: IPullRequestDraft }) =>
        void drafts.set(Key, { ...Draft }),
    } as never;
    const first = await shown({ writes });
    await first.press(COMPOSE);
    await first.type(COMMENT, "Half a thought");
    await first.press("Close composer");
    const again = await shown({ writes });
    expect(again.panel().Written).toEqual({ Comment: "Half a thought", Review: "", Lines: [] });
  });
});

describe("reviewing a pull request", () => {
  it("offers to finish a review that's been started, and pins it to the commit shown", async () => {
    const review = vi.fn();
    const app = await shown({ writes: { reviewPullRequest: review } });
    await app.press(COMPOSE);
    await app.press("Review");
    expect(app.control("Submit review")).toHaveProperty("disabled", true);
    await app.type(SUMMARY, "Two things to fix");
    await app.press("Close composer");
    expect(app.control("Approve")).toBeUndefined();
    await app.press("Finish review");
    await app.press("Submit review");
    expect(review.mock.calls[0]![0].Input).toEqual({
      expectedHeadSha: DETAIL.headSha,
      verdict: "comment",
      body: "Two things to fix",
      comments: [],
    });
    expect(app.panel()).toMatchObject({ Composer: null, Written: { Review: "" } });
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Review submitted" }]);
  });

  it("keeps the summary when the host refuses it, and reads what it has now", async () => {
    const app = await shown({ writes: { reviewPullRequest: refused } });
    await app.press(COMPOSE);
    await app.press("Review");
    await app.type(SUMMARY, "Two things to fix");
    await app.press("Submit review");
    expect(app.field(SUMMARY).value).toBe("Two things to fix");
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "The review could not be submitted", Description: "No." },
    ]);
    expect(app.reads.pullRequestDetail).toHaveBeenCalledTimes(2);
  });
});

describe("changing a pull request's text", () => {
  it("shows a new title at once, and opens the editor on it again when it's refused", async () => {
    const { write, waiting } = held();
    const app = await shown({ writes: { updatePullRequest: write as never } });
    const title = () => app.host.querySelector("h1")?.textContent;
    await app.press("Edit title");
    await app.type("Pull request title", "Add a better panel");
    app.click("Save");
    await started();
    expect(title()).toBe("Add a better panel");
    expect(document.activeElement).toBe(app.control("Edit title"));
    waiting[0]!.refuse();
    await calm();
    expect(app.field("Pull request title").value).toBe("Add a better panel");
    await app.key("Pull request title", { key: "Escape" });
    expect(title()).toBe(DETAIL.title);
    expect(app.server.takeToasts()).toMatchObject([{ Title: "The title could not be saved" }]);
  });

  it("sends the host nothing for a title that didn't change", async () => {
    const app = await shown();
    await app.press("Edit title");
    await app.press("Save");
    expect(app.host.querySelector("h1")?.textContent).toBe(DETAIL.title);
  });

  it("saves the description, and keeps the editor open when it's refused", async () => {
    let body = DETAIL.body;
    let refuse = true;
    const app = await shown({
      detail: () => ({ ...DETAIL, body }),
      writes: {
        updatePullRequest: ((effect: { Input: { body: string } }) => {
          if (refuse) refused();
          body = effect.Input.body;
        }) as never,
      },
    });
    const name = "Pull request description";
    await app.press("Edit description");
    await app.type(name, "Something else.");
    await app.press("Save");
    expect(app.field(name).value).toBe("Something else.");
    refuse = false;
    await app.press("Save");
    expect(body).toBe("Something else.");
    expect(app.panel().Edits).toEqual({});
    expect(app.host.textContent).toContain("Something else.");
  });

  it("ticks the box pressed, past a comment and an emoji, and builds on a tick still saving", async () => {
    const { write, waiting } = held();
    const body = "Plan 🚀 for it\n\n<!-- hidden -->\n\n- [ ] One 🎉\n- [ ] Two\n- [x] Three";
    const app = await shown({
      detail: () => ({ ...DETAIL, body }),
      writes: { updatePullRequest: write as never },
    });
    const boxes = () => [
      ...app.host.querySelectorAll<HTMLElement>("[role=checkbox], input[type=checkbox]"),
    ];
    expect(boxes()).toHaveLength(3);
    boxes()[1]!.click();
    await started();
    boxes()[0]!.click();
    await started();
    expect(write.mock.calls.map(([effect]) => effect.Input)).toEqual([
      { body: body.replace("[ ] Two", "[x] Two") },
      { body: body.replaceAll("[ ]", "[x]") },
    ]);
    waiting[0]!.answer();
    await started();
    expect(app.panel().NewBody).toMatchObject({ Saves: 1, Text: body.replaceAll("[ ]", "[x]") });
    waiting[1]!.answer();
    await calm();
    expect(app.panel().NewBody).toBeNull();
  });

  it("saves the viewer's own comment, and offers nothing on someone else's", async () => {
    const send = vi.fn();
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        comments: [
          comment("1", "First remark"),
          comment("2", "Mine", { author: { login: "tam", avatarUrl: null } }),
        ],
        commentCount: 2,
      }),
      writes: { editPullRequestComment: send },
    });
    expect(app.host.querySelectorAll('[aria-label="Edit comment"]')).toHaveLength(1);
    await app.press("Edit comment");
    await app.type("Edit comment", "Mine, corrected");
    await app.press("Save");
    expect(send.mock.calls[0]![0].Input).toEqual({
      commentId: "2",
      kind: "issue-comment",
      body: "Mine, corrected",
    });
    expect(app.panel().Edits).toEqual({});
  });
});

describe("answering a conversation", () => {
  const remark = comment("t1", "Rename this", { kind: "review-comment", path: "src/a.ts" });
  const thread = (isResolved: boolean) => ({
    id: "thread-1",
    path: "src/a.ts",
    line: 3,
    isResolved,
    isOutdated: false,
    comments: [remark],
  });

  it("resolves it, and reopens it from its folded card", async () => {
    let resolved = false;
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        comments: [remark],
        commentCount: 1,
        reviewThreads: [thread(resolved)],
      }),
      writes: {
        resolvePullRequestThread: ((effect: { Input: { threadId: string; resolved: boolean } }) => {
          expect(effect.Input.threadId).toBe("thread-1");
          resolved = effect.Input.resolved;
        }) as never,
      },
    });
    await app.press("Resolve");
    expect(resolved).toBe(true);
    expect(app.control("Resolve")).toBeUndefined();
    await app.press("Filter comments");
    await app.press("Resolved or dismissed");
    await app.press("Resolved");
    await app.press("Unresolve");
    expect(resolved).toBe(false);
    expect(app.control("Resolve")).toBeDefined();
  });

  it("shows a reaction at once, and takes it back when the host refuses it", async () => {
    const { write, waiting } = held();
    const app = await shown({ writes: { reactOnPullRequest: write as never } });
    await app.press("Add a reaction");
    app.click("heart");
    await started();
    expect(write.mock.calls[0]![0].Input).toEqual({
      subjectId: "1",
      content: "heart",
      reacted: true,
    });
    expect(app.control("heart, 1")).toBeDefined();
    waiting[0]!.refuse();
    await calm();
    expect(app.control("heart, 1")).toBeUndefined();
    expect(app.server.takeToasts()).toMatchObject([{ Title: "The reaction could not be saved" }]);
  });
});

describe("naming people and issues", () => {
  it("completes a login with the keyboard, and leaves Escape to the list first", async () => {
    const app = await shown({
      detail: () => ({
        ...DETAIL,
        capabilities: { ...DETAIL.capabilities, mentions: true, referenceSigils: ["#"] },
      }),
      writes: {
        delay: () => undefined,
        pullRequestMentions: () => ({
          authors: [
            { login: "ana", name: "Ana", avatarUrl: null },
            { login: "andy", name: "Andy", avatarUrl: null },
          ],
          references: [],
        }),
      },
    });
    await app.press(COMPOSE);
    await app.type(COMMENT, "Ask @an");
    expect(document.querySelectorAll("[role=option]")).toHaveLength(2);
    await app.key(COMMENT, { key: "ArrowDown" });
    await app.key(COMMENT, { key: "Enter" });
    expect(app.field(COMMENT).value).toBe("Ask @andy ");
    await app.type(COMMENT, "Ask @andy and @a");
    await app.key(COMMENT, { key: "Escape" });
    expect(app.field(COMMENT).getAttribute("aria-expanded")).toBe("false");
    expect(app.panel().Composer).toBe("comment");
  });
});

it("offers no writing to someone who may not", async () => {
  const app = await shown({
    detail: () => ({
      ...DETAIL,
      body: "- [ ] One",
      capabilities: { ...DETAIL.capabilities, reactions: false },
      viewerPermissions: {
        ...PERMISSIONS,
        actions: [],
        verdicts: [],
        comment: false,
        resolve: false,
      },
    }),
  });
  for (const name of [COMPOSE, "Edit title", "Edit description", "Edit comment", "Add a reaction"])
    expect(app.control(name), name).toBeUndefined();
});
