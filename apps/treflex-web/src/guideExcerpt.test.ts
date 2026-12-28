import { describe, expect, it } from "vite-plus/test";

import { renderablePatch } from "./diffRendering";
import { excerptLoader, excerptSlice } from "./guideExcerpt";

const fileOf = (patch: string) => {
  const parsed = renderablePatch(patch, "test");
  if (parsed?.Kind !== "files") throw new Error("Unreadable patch.");
  return parsed.Files[0]!;
};

const file = fileOf(
  [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,3 +1,3 @@",
    " one",
    "-two",
    "+two changed",
    " three",
    "@@ -20,3 +20,4 @@",
    " twenty",
    "+added",
    " twenty one",
    " twenty two",
    "",
  ].join("\n"),
);

const excerpt = (start: number, end: number, side: "new" | "old" = "new") => ({
  path: "src/a.ts",
  side,
  start,
  end,
  caption: "",
});

const whole = async () => ({
  oldFile: { name: "src/a.ts", contents: "old" },
  newFile: {
    name: "src/a.ts",
    contents: `${["one", "two changed", "three", ...Array.from({ length: 16 }, (_, at) => `line ${at + 4}`), "twenty", "added", "twenty one", "twenty two"].join("\n")}\n`,
  },
});

describe("an excerpt of a file's diff", () => {
  it("shows its own lines, counted against the file's", () => {
    const slice = excerptSlice(file, excerpt(20, 21))!;
    expect(slice.Rows).toHaveLength(2);
    expect(slice.Total).toBe(8);
    expect([...slice.Drawn.additions]).toEqual([20, 21]);
    expect([...slice.Drawn.deletions]).toEqual([20]);
  });

  it("is nothing where the diff doesn't have its lines", () => {
    expect(excerptSlice(file, excerpt(10, 12))).toBeNull();
  });

  it("can be widened within one hunk only, and not in a file with one side", () => {
    const { Rows } = excerptSlice(file, excerpt(20, 21))!;
    const across = excerptSlice(file, excerpt(1, 21))!;
    expect(excerptLoader(excerpt(20, 21), file, Rows, whole)).not.toBeNull();
    expect(excerptLoader(excerpt(1, 21), file, across.Rows, whole)).toBeNull();
    expect(excerptLoader(excerpt(20, 21), { ...file, type: "new" }, Rows, whole)).toBeNull();
  });

  it("widens over an old side without the file's other changes", async () => {
    const at = excerpt(20, 21);
    const { Rows } = excerptSlice(file, at)!;
    const { oldFile, newFile } = await excerptLoader(at, file, Rows, whole)!(file);
    expect(newFile.contents).toContain("added");
    expect(oldFile!.contents).toContain("two changed");
    expect(oldFile!.contents).not.toContain("added");
  });
});
