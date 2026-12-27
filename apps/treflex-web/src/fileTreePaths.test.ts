import { describe, expect, it } from "vite-plus/test";

import { rebuildsTree, treePathUpdates } from "./fileTreePaths";

describe("a listing's changes to the tree", () => {
  it("adds a folder before its files, and removes one with everything in it", () => {
    expect(treePathUpdates(["old/", "old/a.ts", "old/b/", "keep.ts"], ["keep.ts"])).toEqual([
      { type: "remove", path: "old/", recursive: true },
    ]);
    expect(treePathUpdates([], ["src/a.ts", "src/"])).toEqual([
      { type: "add", path: "src/" },
      { type: "add", path: "src/a.ts" },
    ]);
    expect(treePathUpdates(["a", "b/"], ["a", "b/"])).toEqual([]);
  });

  it("rebuilds for a change that reworks one large folder many times over", () => {
    const flat = Array.from({ length: 2_000 }, (_, index) => `f${index}`);
    expect(rebuildsTree([], flat, treePathUpdates([], flat))).toBe(true);
    const few = flat.slice(0, 200);
    expect(rebuildsTree(few, flat, treePathUpdates(flat.slice(0, 1_800), flat))).toBe(false);
  });
});
