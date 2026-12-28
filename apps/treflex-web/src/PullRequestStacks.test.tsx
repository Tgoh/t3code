import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { DETAIL, PERMISSIONS, shownPullRequest } from "./testing/pullRequest";

const layer = (number: number, extra: object = {}) => ({
  number,
  title: `Layer ${number}`,
  headBranch: `layer-${number}`,
  headSha: `head${number}`,
  state: "open",
  isDraft: false,
  ...extra,
});

const STACK = {
  id: "stack",
  number: 3,
  url: "https://github.com/acme/app/stacks/3",
  base: "main",
  layers: [layer(5, { state: "merged" }), layer(6), layer(7), layer(8)],
};

const STACKED = {
  ...DETAIL,
  checks: [],
  baseBranch: "layer-6",
  capabilities: {
    ...DETAIL.capabilities,
    stacks: true,
    stackActions: true,
    stackAutoMerge: true,
  },
  viewerPermissions: { ...PERMISSIONS, stackRebase: true },
};

const TRIGGER = "Stack 3, layer 3 of 4";

/** The tab on a stack's third layer, with its actions stubbed, and what each sent the host. */
async function stacked(
  options: Parameters<typeof shownPullRequest>[0] = {},
  answer: () => unknown = () => undefined,
) {
  const act = vi.fn((_effect: { Reference: { Number: number }; Input: object }) => answer());
  const app = await shownPullRequest({
    detail: () => STACKED,
    stack: () => STACK,
    capabilities: { threadPullRequests: true },
    ...options,
    writes: { actOnPullRequest: act as never },
  });
  const inDialog = async (name: string) => {
    const button = [...document.querySelectorAll<HTMLElement>("dialog button")].find(
      (held) => held.textContent === name,
    );
    expect(button, name).toBeDefined();
    button!.click();
    flush();
    await settled();
    flush();
  };
  return {
    ...app,
    inDialog,
    sent: () =>
      act.mock.calls.map(([{ Reference, Input }]) => ({ Number: Reference.Number, ...Input })),
  };
}

describe("a pull request in a stack", () => {
  it("merges it and the layers below, once the dialog is agreed to", async () => {
    const app = await stacked();
    expect(app.control("Merge")).toBeUndefined();
    await app.press("Merge stack");
    expect(document.querySelector("dialog")!.textContent).toContain("Merge 2 pull requests?");
    await app.inDialog("Cancel");
    expect(app.sent()).toEqual([]);
    await app.press("Merge stack");
    await app.inDialog("Merge stack");
    expect(app.sent()).toEqual([
      {
        Number: 7,
        action: "merge",
        stackNumber: 3,
        expectedStackHeads: [
          { number: 6, headSha: "head6" },
          { number: 7, headSha: "head7" },
        ],
        expectedHeadSha: DETAIL.headSha,
        mergeMethod: "merge",
      },
    ]);
    expect(app.server.takeToasts()[0]).toMatchObject({ Title: "Stack merge request completed" });
  });

  it("only reports the merge when a change on the host overtakes the read after it", async () => {
    const reads: (() => void)[] = [];
    let held = false;
    const app = await stacked({
      detail: () =>
        held ? new Promise((resolve) => reads.push(() => resolve(STACKED))) : (STACKED as never),
    });
    await app.press("Merge stack");
    held = true;
    await app.inDialog("Merge stack");
    await app.changed("all");
    expect(reads).toHaveLength(2);
    for (const answer of reads) answer();
    await settled();
    expect(app.server.takeToasts().map((toast) => toast.Title)).toEqual([
      "Stack merge request completed",
    ]);
  });

  it("rebases every unmerged layer through the top one", async () => {
    const app = await stacked({}, () => {
      throw serverFailure("Pull request operation runAction failed: GitHub CLI failed.");
    });
    await app.press(TRIGGER);
    await app.press("Rebase stack");
    expect(app.sent()).toEqual([]);
    await app.inDialog("Rebase stack");
    expect(app.sent()).toEqual([
      {
        Number: 8,
        action: "update-branch",
        stackNumber: 3,
        expectedStackHeads: [6, 7, 8].map((number) => ({ number, headSha: `head${number}` })),
        updateMethod: "rebase",
      },
    ]);
    expect(app.server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Could not rebase the stack",
        Description:
          "The host refused the rebase. A rebase stops at the first commit that does not apply cleanly.",
      },
    ]);
  });

  it("leads with auto-merge while checks aren't passing, and cancels it without asking", async () => {
    let detail: object = { ...STACKED, checks: DETAIL.checks };
    const app = await stacked({ detail: () => detail });
    detail = { ...detail, autoMergeEnabled: true };
    await app.press("Auto-merge stack");
    await app.inDialog("Enable auto-merge");
    expect(app.sent()).toMatchObject([{ action: "enable-auto-merge", Number: 7 }]);
    expect(app.control("Auto-merge stack")).toBeUndefined();
    await app.press(TRIGGER);
    await app.press("Cancel stack auto-merge");
    expect(app.sent()[1]).toEqual({ Number: 7, action: "disable-auto-merge", stackNumber: 3 });
  });

  it("won't act on a stack it couldn't read again", async () => {
    let stack: () => object = () => STACK;
    const app = await stacked({ stack: () => stack() });
    stack = () => {
      throw serverFailure("Rate limited.");
    };
    await app.changed("all");
    await app.press("Merge stack");
    expect(document.querySelector("dialog")).toBeNull();
    stack = () => STACK;
    await app.press(TRIGGER);
    await app.press("Retry stack refresh");
    await app.press("Merge stack");
    expect(document.querySelector("dialog")).not.toBeNull();
  });

  it("opens another layer in a tab of its own", async () => {
    const app = await stacked();
    await app.press(TRIGGER);
    const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((held) =>
      held.textContent.includes("Layer 8"),
    );
    row!.click();
    await settled();
    flush();
    expect(app.panels().map((panel) => panel.Reference.Number)).toEqual([7, 8]);
  });

  it("marks a base that isn't the default branch", async () => {
    const app = await stacked();
    expect(app.host.querySelector('[aria-label="Stacked pull request"]')).not.toBeNull();
    const alone = await shownPullRequest();
    expect(alone.host.querySelector('[aria-label="Stacked pull request"]')).toBeNull();
  });
});
