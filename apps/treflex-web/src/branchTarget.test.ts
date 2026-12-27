import { describe, expect, it } from "vite-plus/test";

import { branchBadge, branchMatchesQuery, branchTarget, mergeBranches } from "./branchTarget";
import type { IBranchRef } from "./Infrastructure/sourceControlEffects";

const ref = (Name: string, fields: Partial<IBranchRef> = {}): IBranchRef => ({
  Name,
  IsRemote: false,
  Current: false,
  IsDefault: false,
  WorktreePath: null,
  ...fields,
});

const ROOT = "G:\\repo";
const TREE = "G:\\trees\\one";

describe("branchTarget", () => {
  const inProject = { ProjectRoot: ROOT, WorktreePath: null };
  const inTree = { ProjectRoot: ROOT, WorktreePath: TREE };

  it("checks a free branch out where the thread is", () => {
    expect(branchTarget(ref("a"), inProject)).toEqual({
      CheckoutCwd: ROOT,
      WorktreePath: null,
      Moves: false,
    });
    expect(branchTarget(ref("a"), inTree)).toEqual({
      CheckoutCwd: TREE,
      WorktreePath: TREE,
      Moves: false,
    });
  });

  it("goes back to the project's folder for the default branch", () => {
    expect(branchTarget(ref("main", { IsDefault: true }), inTree)).toEqual({
      CheckoutCwd: ROOT,
      WorktreePath: null,
      Moves: true,
    });
  });

  it("goes to the folder that already has the branch, with nothing to check out", () => {
    const elsewhere = ref("two", { WorktreePath: "G:/trees/two" });
    expect(branchTarget(elsewhere, inTree)).toEqual({
      CheckoutCwd: null,
      WorktreePath: "G:/trees/two",
      Moves: true,
    });
    expect(branchTarget(ref("work", { WorktreePath: "g:/repo/" }), inTree)).toEqual({
      CheckoutCwd: null,
      WorktreePath: null,
      Moves: true,
    });
  });

  it("stays put when the branch's folder is the thread's own, however the path is written", () => {
    expect(branchTarget(ref("work", { WorktreePath: "g:/repo/" }), inProject)).toMatchObject({
      CheckoutCwd: ROOT,
      Moves: false,
    });
    expect(branchTarget(ref("one", { WorktreePath: "G:/trees/one" }), inTree)).toEqual({
      CheckoutCwd: TREE,
      WorktreePath: TREE,
      Moves: false,
    });
  });

  it("takes a checkout around the project's folder as the project's own", () => {
    const nested = { ProjectRoot: "G:\\repo\\packages\\app", WorktreePath: null };
    expect(branchTarget(ref("work", { WorktreePath: "G:/repo" }), nested).Moves).toBe(false);
  });
});

describe("branchMatchesQuery", () => {
  it("keeps only branches the query names, so a stale search's rows drop out", () => {
    expect(branchMatchesQuery("treflex-main", "")).toBe(true);
    expect(branchMatchesQuery("treflex-main", " Main ")).toBe(true);
    expect(branchMatchesQuery("treflex-main", "new-feature")).toBe(false);
    expect(branchMatchesQuery("feature/my-branch", "my branch")).toBe(true);
  });
});

it("a page's local branch replaces a remote one of the same name, but not the reverse", () => {
  const local = ref("a", { Current: true });
  const remote = ref("a", { IsRemote: true });
  expect(mergeBranches([remote], [local, ref("b")])).toEqual([local, ref("b")]);
  expect(mergeBranches([local], [remote])).toEqual([local]);
});

it("the badge names what matters most about a branch", () => {
  const worktree = { WorktreePath: "G:/trees/two" };
  expect(branchBadge(ref("a", { Current: true, ...worktree }), ROOT)).toBe("current");
  expect(branchBadge(ref("a", worktree), ROOT)).toBe("worktree");
  expect(branchBadge(ref("a", { WorktreePath: "G:/repo", IsDefault: true }), ROOT)).toBe("default");
  expect(branchBadge(ref("a", { IsRemote: true, IsDefault: true }), ROOT)).toBe("remote");
  expect(branchBadge(ref("a"), ROOT)).toBeNull();
});
