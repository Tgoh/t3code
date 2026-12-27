import { beginVcsActionState, EMPTY_VCS_ACTION_STATE } from "@t3tools/client-runtime/state/vcs";
import type { VcsStatusResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { gitBusy, gitProgressText, menuItemDisabledReason, resolveQuickAction } from "./gitActions";

const status = (fields: Partial<VcsStatusResult> = {}) =>
  ({
    refName: "main",
    hasWorkingTreeChanges: false,
    hasUpstream: true,
    aheadCount: 0,
    behindCount: 0,
    pr: null,
    ...fields,
  }) as VcsStatusResult;

describe("gitProgressText", () => {
  const running = beginVcsActionState({
    operation: "run_change_request",
    label: "Running source control action",
  });

  it("names the hook that is running, its last line, and when the hook began", () => {
    expect(gitProgressText(running)?.Status).toBe("Starting source control action...");
    expect(
      gitProgressText({
        ...running,
        currentLabel: "Running pre-commit...",
        hookName: "pre-commit",
        lastOutputLine: "  12 files checked \n",
        phaseStartedAtMs: 1_000,
        hookStartedAtMs: 5_000,
      }),
    ).toEqual({ Status: "Running pre-commit...", Output: "12 files checked", StartedAt: 5_000 });
  });

  it("shows nothing for idle or unrelated work, and a publish still blocks the actions", () => {
    expect(gitProgressText(EMPTY_VCS_ACTION_STATE)).toBeNull();
    const publishing = beginVcsActionState({
      operation: "publish_repository",
      label: "Publishing",
    });
    expect([gitProgressText(publishing), gitBusy(publishing)]).toEqual([null, true]);
    expect(gitBusy(beginVcsActionState({ operation: "init", label: "Initializing" }))).toBe(false);
  });
});

describe("resolveQuickAction", () => {
  it("pushes, without committing, local commits on the default ref", () => {
    expect(resolveQuickAction(status({ aheadCount: 1 }), false, true)).toMatchObject({
      kind: "run_action",
      action: "push",
    });
    expect(
      resolveQuickAction(status({ aheadCount: 1, hasUpstream: false }), false, true),
    ).toMatchObject({ kind: "run_action", action: "push" });
  });

  it("offers to publish, not push, when the tracked branch has no primary remote", () => {
    const ahead = status({ refName: "feature", aheadCount: 1 });
    expect(resolveQuickAction(ahead, false, false, false)).toMatchObject({
      kind: "open_publish",
    });
    expect(
      resolveQuickAction(
        status({ refName: "feature", aheadOfDefaultCount: 2 }),
        false,
        false,
        false,
      ),
    ).toMatchObject({ kind: "open_publish" });
    expect(
      resolveQuickAction(status({ hasWorkingTreeChanges: true }), false, false, false),
    ).toMatchObject({ kind: "run_action", action: "commit" });
  });
});

describe("menuItemDisabledReason", () => {
  it("asks for an origin remote even when the branch tracks an upstream", () => {
    const gitStatus = status({ refName: "feature", aheadCount: 1 });
    const item = { id: "push", label: "Push", disabled: true, icon: "push", dialogAction: "push" };
    expect(
      menuItemDisabledReason({
        item: item as never,
        gitStatus,
        isBusy: false,
        hasPrimaryRemote: false,
      }),
    ).toBe('Add an "origin" remote before pushing.');
  });
});
