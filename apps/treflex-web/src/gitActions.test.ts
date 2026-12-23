import type { VcsStatusResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { menuItemDisabledReason, resolveQuickAction } from "./gitActions";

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
