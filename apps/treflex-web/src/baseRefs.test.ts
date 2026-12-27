import { describe, expect, it } from "vite-plus/test";

import { matchesBaseRef, pairBaseRefs } from "./baseRefs";

describe("the branches a diff can compare with", () => {
  it("pairs a branch with its remote copy, origin's first, and lists the rest by themselves", () => {
    expect(
      pairBaseRefs(
        [{ name: "main" }, { name: "local-only" }],
        [
          { name: "fork/main", remoteName: "fork" },
          { name: "origin/main", remoteName: "origin" },
          { name: "origin/other", remoteName: "origin" },
        ],
      ),
    ).toEqual([
      { Label: "main", Local: "main", Remote: "origin/main" },
      { Label: "local-only", Local: "local-only", Remote: null },
      { Label: "fork/main", Local: null, Remote: "fork/main" },
      { Label: "origin/other", Local: null, Remote: "origin/other" },
    ]);
  });

  it("finds a branch by its remote's name too", () => {
    const ref = { Label: "main", Local: "main", Remote: "origin/main" };
    expect(matchesBaseRef(ref, " origin ")).toBe(true);
    expect(matchesBaseRef(ref, "")).toBe(true);
    expect(matchesBaseRef(ref, "zzz")).toBe(false);
  });
});
