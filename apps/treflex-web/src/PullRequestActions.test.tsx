import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { ACTIVITY, AT, DETAIL, PERMISSIONS, shownPullRequest } from "./testing/pullRequest";
import { thread } from "./testing/threadFixture";
import { toastManager } from "./ui/toastStore";

const PASSED = [{ name: "Unit tests", status: "success", description: null, url: null }];
const READY = { ...DETAIL, checks: PASSED };

const summary = (extra: object) => ({
  provider: "github",
  projectId: DETAIL.projectId,
  repository: DETAIL.repository,
  number: DETAIL.number,
  title: DETAIL.title,
  url: DETAIL.url,
  headBranch: DETAIL.headBranch,
  baseBranch: DETAIL.baseBranch,
  state: "open",
  updatedAt: "2026-01-01T00:05:00.000Z",
  ...extra,
});

/** The tab with its action stubbed, and what each press sent the host. */
async function acting(
  options: Parameters<typeof shownPullRequest>[0] = {},
  answer: (input: { action: string }) => unknown = () => undefined,
) {
  const act = vi.fn((effect: { Input: { action: string } }) => answer(effect.Input));
  const app = await shownPullRequest({
    detail: () => READY,
    ...options,
    writes: { actOnPullRequest: act as never, ...options.writes },
  });
  return { ...app, sent: () => act.mock.calls.map(([effect]) => effect.Input) };
}

const MENU = "More pull request actions";

describe("acting on a pull request", () => {
  it("merges the commit shown on the second press, and shows the host's answer", async () => {
    const app = await acting({}, () => summary({ state: "merged" }));
    await app.press("Merge");
    expect(app.sent()).toEqual([]);
    await app.press("Confirm merge?");
    expect(app.sent()).toEqual([
      { action: "merge", mergeMethod: "merge", expectedHeadSha: DETAIL.headSha },
    ]);
    expect(app.host.textContent).toContain("Merged");
    expect(app.reads.pullRequestDetail).toHaveBeenCalledOnce();
  });

  it("merges, approves and offers a comment outside a thread, and a thread of its own to ask in", async () => {
    const review = vi.fn((_effect: object) => {});
    const app = await acting({ threadless: true, writes: { reviewPullRequest: review as never } });
    await app.press("Approve");
    await app.press("Confirm approve?");
    expect(review).toHaveBeenCalledOnce();
    await app.press("Merge");
    await app.press("Confirm merge?");
    expect(app.sent()).toMatchObject([{ action: "merge" }]);
    await app.press("Comment on pull request");
    expect(document.querySelector('textarea[placeholder="Leave a comment"]')).not.toBeNull();
    await app.press(MENU);
    const menu = document.querySelector("[role=menu]")!.textContent;
    expect(menu).toContain("Close pull request");
    expect(menu).toContain("Opens a thread that knows which pull request you mean.");
    expect(menu).toContain("Fix findings in a thread");
    expect(document.body.textContent).not.toMatch(/Add to chat|(?:in|to) this thread/u);
  });

  it.each([
    ["Escape", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))],
    [
      "a press elsewhere",
      () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    ],
  ])("stops asking on %s", async (_name, leave) => {
    const app = await acting();
    await app.press("Merge");
    leave();
    flush();
    expect(app.control("Confirm merge?")).toBeUndefined();
    await app.press("Merge");
    expect(app.sent()).toEqual([]);
  });

  it.each([
    ["the button", null, "Merge", "Confirm merge?", "merge"],
    ["the menu", MENU, "Close pull request", "Confirm close?", "close"],
  ])(
    "isn't confirmed on %s by a double-click or a held key",
    async (_name, menu, idle, asking, action) => {
      const app = await acting({}, () => summary({}));
      if (menu !== null) await app.press(menu);
      app.control(idle)!.click();
      flush();
      app.control(asking)!.click();
      flush();
      expect(app.control(asking), "a press straight after").toBeDefined();
      await app.press(asking);
      expect(app.sent(), "still too soon").toEqual([]);

      app.control(asking)!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
      flush();
      expect(app.control(asking), "a slow double-click").toBeDefined();
      for (const key of ["Enter", " "]) {
        const held = new KeyboardEvent("keydown", {
          key,
          repeat: true,
          bubbles: true,
          cancelable: true,
        });
        app.control(asking)!.dispatchEvent(held);
        flush();
        expect(held.defaultPrevented, `held ${key}`).toBe(true);
      }
      expect(app.sent()).toEqual([]);

      await app.press(asking);
      expect(app.sent()).toMatchObject([{ action }]);
      expect(app.control(asking)).toBeUndefined();
    },
  );

  it("asks in the menu without closing it, and Escape there only stops the asking", async () => {
    const app = await acting({}, () => summary({ state: "closed" }));
    await app.press(MENU);
    await app.press("Close pull request");
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    flush();
    await app.press("Close pull request");
    expect(app.sent()).toEqual([]);
    await app.press("Confirm close?");
    expect(app.sent()).toEqual([{ action: "close" }]);
    expect(app.host.textContent).toContain("Closed");
    expect(app.control("Refresh")).toBeUndefined();
  });

  it("says why the host refused a merge, and reads what it has now", async () => {
    const app = await acting({}, () => {
      throw serverFailure("Pull request operation runAction failed: GitHub CLI failed.");
    });
    await app.press("Merge");
    await app.press("Confirm merge?");
    expect(app.server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Could not merge this pull request",
        Description: expect.stringContaining("The host refused the merge."),
      },
    ]);
    expect(app.reads.pullRequestDetail).toHaveBeenCalledTimes(2);
    expect(app.control("Merge")).toBeDefined();
  });

  it("shows a close at once, and takes it back when the host refuses it", async () => {
    let refuse: (reason: unknown) => void = () => {};
    const app = await acting({}, () => new Promise((_answer, reject) => (refuse = reject)));
    await app.press(MENU);
    await app.press("Close pull request");
    app.control("Confirm close?")!.click();
    flush();
    await Promise.resolve();
    flush();
    expect(app.host.textContent).toContain("Closed");
    refuse(serverFailure("Not yours to close."));
    await settled();
    flush();
    expect(app.host.textContent).not.toContain("Closed");
    expect(app.server.takeToasts()[0]).toMatchObject({ Description: "Not yours to close." });
  });

  it("keeps a merge on the commit first shown until the new ones are loaded", async () => {
    let headSha = DETAIL.headSha;
    const app = await acting({ detail: () => ({ ...READY, headSha }) });
    headSha = "bbbbbbbb2";
    await app.changed("all");
    expect(app.host.textContent).toContain("still applies to aaaaaaa.");
    await app.press("Merge");
    await app.press("Confirm merge?");
    await app.press("Load new commits");
    expect(app.host.textContent).not.toContain("New commits were pushed");
    await app.press("Merge");
    await app.press("Confirm merge?");
    expect(app.sent()).toMatchObject([
      { expectedHeadSha: DETAIL.headSha },
      { expectedHeadSha: headSha },
    ]);
  });

  it("offers auto-merge while checks aren't passing, with merging now in the menu", async () => {
    const app = await acting({ detail: () => DETAIL }, () =>
      summary({ autoMergeEnabled: true, autoMergeMethod: "squash" }),
    );
    expect(app.control("Merge")).toBeUndefined();
    await app.press(MENU);
    expect(app.control("Merge now")).toBeDefined();
    await app.press("Squash and merge");
    await app.press("Auto-merge (squash and merge)");
    await app.press("Confirm auto-merge?");
    expect(app.sent()).toMatchObject([{ action: "enable-auto-merge", mergeMethod: "squash" }]);
    expect(app.host.textContent).toContain("Auto-merge (squash and merge)");
    expect(app.server.device.Preferences.MergeMethod).toBe("squash");
  });

  it("asks in a dialog before deleting the branch of a merged one", async () => {
    const app = await acting({ detail: () => ({ ...READY, state: "merged" }) });
    await app.press(MENU);
    await app.press(`Delete branch${DETAIL.headBranch}`);
    expect(document.body.textContent).toContain("Delete branch panel?");
    expect(app.sent()).toEqual([]);
    await app.press("Delete branch");
    expect(app.sent()).toEqual([{ action: "delete-branch" }]);
    expect(app.server.takeToasts()).toMatchObject([{ Kind: "success", Title: "Branch deleted" }]);
  });

  it("updates a branch behind its base, and asks the host what changed", async () => {
    const app = await acting({
      detail: () => ({ ...READY, baseComparison: "behind", behindBy: 2 }),
    });
    await app.press("This branch is out-of-date with main by 2 commits.");
    await app.press("Update with rebase");
    expect(app.sent()).toEqual([{ action: "update-branch", updateMethod: "rebase" }]);
    expect(app.reads.forgetPullRequest).toHaveBeenCalledOnce();
    expect(app.reads.pullRequestDetail).toHaveBeenCalledTimes(2);
  });

  it("approves workflows in place of the checks", async () => {
    let waiting = 1;
    const app = await acting(
      { detail: () => ({ ...READY, workflowApprovalsRequired: waiting }) },
      () => {
        waiting = 0;
        return summary({});
      },
    );
    await app.press("Approve workflows to run");
    await app.press("Confirm approve?");
    expect(app.sent()).toEqual([{ action: "approve-workflows" }]);
    expect(app.control("Approve workflows to run")).toBeUndefined();
    expect(app.host.textContent).toContain("All checks passed");
  });

  it("offers nothing that writes to someone who may not", async () => {
    const app = await acting({
      detail: () => ({
        ...READY,
        viewerPermissions: { ...PERMISSIONS, actions: [], verdicts: [] },
      }),
    });
    await app.press(MENU);
    for (const name of ["Merge", "Approve", "Close pull request", "Convert to draft"])
      expect(app.control(name), name).toBeUndefined();
  });

  it("waits for the stack before a lone merge", async () => {
    let stack: () => unknown = () => {
      throw serverFailure("Rate limited.");
    };
    const app = await acting({
      capabilities: { threadPullRequests: true },
      detail: () => ({
        ...READY,
        capabilities: { ...DETAIL.capabilities, stacks: true, stackActions: true },
      }),
      stack: () => stack() as null,
    });
    await app.press("Merge");
    expect(app.control("Confirm merge?")).toBeUndefined();
    stack = () => null;
    await app.press("Retry stack lookup");
    await app.press("Merge");
    expect(app.control("Confirm merge?")).toBeDefined();
  });
});

describe("approving a pull request", () => {
  const approval = {
    id: "r1",
    kind: "review",
    author: { login: "tam", avatarUrl: null },
    body: "",
    createdAt: AT,
    url: null,
    path: null,
    reviewState: "APPROVED",
  };

  it("approves the commit shown on the second press", async () => {
    const review = vi.fn();
    let approved = false;
    const app = await shownPullRequest({
      detail: () => READY,
      activity: () =>
        approved ? { ...ACTIVITY, comments: [...ACTIVITY.comments, approval] } : ACTIVITY,
      writes: {
        reviewPullRequest: ((effect: { Input: object }) => {
          approved = true;
          review(effect.Input);
        }) as never,
      },
    });
    await app.press("Approve");
    expect(review).not.toHaveBeenCalled();
    await app.press("Confirm approve?");
    expect(review.mock.calls).toEqual([
      [{ expectedHeadSha: DETAIL.headSha, verdict: "approve", body: "", comments: [] }],
    ]);
    expect(app.control("Approve")).toBeUndefined();
    expect(app.host.textContent).toContain("You approved");
  });

  it("isn't offered on your own, a draft or a closed one", async () => {
    for (const extra of [
      { author: { login: "Tam", avatarUrl: null } },
      { isDraft: true },
      { state: "closed" },
    ]) {
      const app = await shownPullRequest({ detail: () => ({ ...READY, ...extra }) });
      expect(app.control("Approve"), JSON.stringify(extra)).toBeUndefined();
    }
  });
});

describe("linking from the menu", () => {
  it("links the pull request to the thread, or unlinks one it has", async () => {
    const said = vi.spyOn(toastManager, "add");
    onTestFinished(() => said.mockRestore());
    let refuse = true;
    const threadCommand = vi.fn((effect: { Command: { Kind: string } }): void => {
      if (refuse && effect.Command.Kind === "linkPullRequest") throw serverFailure("No.");
    });
    const app = await shownPullRequest({
      capabilities: {},
      writes: { threadCommand: threadCommand as never },
    });
    const key = { host: "github.com", repository: "acme/app", number: 7 };
    let sequence = 10;
    const linked = async (pullRequests: object[]) => {
      await app.server.sendShell({
        kind: "thread.updated",
        sequence: (sequence += 1),
        location: "active",
        thread: { ...thread(), archivedAt: null, settledAt: null, pullRequests },
      } as unknown as IWireShellItem);
      await settled();
      flush();
      threadCommand.mockClear();
    };
    const sent = () => threadCommand.mock.calls.map(([effect]) => effect.Command);
    const Key = { Host: key.host, Repository: key.repository, Number: key.number };

    await linked([]);
    await app.press(MENU);
    await app.press("Link to this thread");
    expect(sent()).toMatchObject([{ Kind: "linkPullRequest", ...Key, Url: DETAIL.url }]);
    expect(said).toHaveBeenCalledWith({
      type: "error",
      title: "Could not link the pull request",
      description: "No.",
    });

    refuse = false;
    await linked([{ ...key, url: DETAIL.url, source: "manual", linkedAt: AT, snapshot: null }]);
    await app.press(MENU);
    await app.press("Unlink from this thread");
    expect(sent()).toEqual([{ Kind: "unlinkPullRequest", ...Key }]);
  });
});

describe("letting maintainers push", () => {
  it("shows the choice at once, and puts it back when the host refuses it", async () => {
    let refuse = false;
    let allowed = false;
    const app = await shownPullRequest({
      detail: () => ({
        ...READY,
        maintainerCanModify: allowed,
        viewerPermissions: { ...PERMISSIONS, maintainerEdits: true },
      }),
      writes: {
        updatePullRequest: ((effect: { Input: { maintainerCanModify: boolean } }) => {
          if (refuse) throw serverFailure("No.");
          allowed = effect.Input.maintainerCanModify;
        }) as never,
      },
    });
    const name = "Allow edits from maintainers";
    const checked = () => app.control(name)?.getAttribute("aria-checked");
    await app.press(MENU);
    await app.press(name);
    expect([allowed, checked()]).toEqual([true, "true"]);
    refuse = true;
    await app.press(name);
    expect([allowed, checked()]).toEqual([true, "true"]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not save maintainer access", Description: "No." },
    ]);
  });
});
