import { describe, expect, it } from "vite-plus/test";

import { referencedRecords } from "./contextRecords";
import { serverFailure } from "./Infrastructure/serverError";
import { ACTIVITY, comment, DETAIL, shownPullRequest } from "./testing/pullRequest";
import { setDraft } from "./ThreadSession";

const MENU = "More pull request actions";
const ASK = "Ask a questionAdds the pull request to this thread's composer.";

const remark = (id: string, body: string, extra: object = {}) =>
  comment(id, body, { kind: "review-comment", ...extra });

const thread = (id: string, body: string, extra: object = {}) => ({
  id,
  path: "src/panel.ts",
  line: 12,
  isResolved: false,
  isOutdated: false,
  comments: [remark(`${id}-1`, body)],
  ...extra,
});

async function shown(options: Parameters<typeof shownPullRequest>[0] = {}) {
  const app = await shownPullRequest(options);
  const draft = () => app.server.session().Draft;
  return {
    ...app,
    draft,
    /** What the chips in the draft stand for. */
    records: () =>
      referencedRecords(draft(), app.server.session().Contexts).map(
        (held) => (held as { text: string }).text,
      ),
    fromMenu: async (name: string) => {
      await app.press(MENU);
      await app.press(name);
    },
  };
}

describe("asking about a pull request", () => {
  it("adds each task to the end of what's written, once", async () => {
    const app = await shown({ detail: () => ({ ...DETAIL, mergeability: "conflicting" }) });
    await app.server.runtime.dispatch(setDraft, app.server.sessionId(), "Be quick.");
    await app.press("Resolve conflicts");
    const once = app.draft();
    expect(once).toMatch(/^Be quick\.\n\nPR #7 \(.*\) conflicts with its base branch `main`\./u);
    await app.press("Resolve conflicts");
    expect(app.draft()).toBe(once);
    expect(app.server.takeToasts()[0]).toMatchObject({
      Title: "Added to the composer",
      Description: "The task is in the composer. Read it over, then send.",
    });
  });

  it("doesn't tell a draft that asks for a fix to only answer", async () => {
    const app = await shown();
    await app.press("Checks");
    await app.press("Fix in this thread");
    expect(app.draft()).toContain("> Unit tests");
    await app.fromMenu(ASK);
    expect(app.records()).toHaveLength(1);
    expect(app.records()[0]).not.toContain("Do not change any code");
  });

  it("turns a question into a fix when one is asked for next", async () => {
    const app = await shown();
    await app.fromMenu(ASK);
    expect(app.records()[0]).toContain("Do not change any code");
    await app.press("Checks");
    await app.press("Fix in this thread");
    expect(app.records()).toHaveLength(1);
    expect(app.records()[0]).not.toContain("Do not change any code");
  });

  it("offers a fix for a review that asks for something, on its line where it has one", async () => {
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        comments: [
          comment("1", "Just talking"),
          comment("2", "Looks good", { kind: "review", reviewState: "APPROVED" }),
        ],
        reviewThreads: [thread("t1", "Name this")],
      }),
    });
    const fixes = [...app.host.querySelectorAll("button")].filter(
      (button) => button.textContent === "Fix",
    );
    expect(fixes).toHaveLength(1);
    await app.press("Fix");
    expect(app.draft()).toContain("Fix the review finding attached to this message.");
    expect(app.records()[1]).toBe("ana: Name this");
  });
});

describe("fixing a pull request's findings", () => {
  it("reads the conversation first when it isn't here", async () => {
    let refuse = true;
    const app = await shown({
      activity: () => {
        if (refuse) throw serverFailure("Rate limited.");
        return { ...ACTIVITY, reviewThreads: [thread("t1", "Name this")] };
      },
    });
    await app.fromMenu("Fix findings in this thread");
    expect(app.server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Could not load pull request activity",
        Description: "Rate limited.",
      },
    ]);
    expect(app.draft()).toBe("");
    refuse = false;
    await app.fromMenu("Fix findings in this thread");
    expect(app.draft()).toContain("Failing checks:\n> Unit tests");
    expect(app.records()[1]).toBe("ana: Name this");
  });

  it("leaves out what's resolved, and says how many didn't fit", async () => {
    const open = Array.from({ length: 21 }, (_, index) => thread(`t${index}`, `Point ${index}`));
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        reviewThreads: [...open, thread("done", "Settled", { isResolved: true })],
      }),
    });
    await app.fromMenu("Fix findings in this thread");
    expect(app.draft()).toContain("2 further findings were omitted.");
    expect(app.records()).toHaveLength(20);
    expect(app.records().join()).not.toMatch(/Settled|Point 0|Point 1,/u);
  });
});
