import { describe, expect, it } from "vite-plus/test";

import { expandedFiles } from "./diffFileContents";
import { gitPatch } from "./diffRendering";

// Follows apps/web/src/lib/diffFileContents.test.ts.

const oldLines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
const newLines = oldLines.with(29, "line 30 changed");
const text = (lines: readonly string[]) => `${lines.join("\n")}\n`;

function parsed(lines: string[]) {
  const patch = gitPatch([...lines, ""].join("\n"), "light");
  if (patch?.Kind !== "files") throw new Error("Expected a parsed patch.");
  return patch.Files[0]!;
}

const edit = () =>
  parsed([
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -27,7 +27,7 @@",
    " line 27",
    " line 28",
    " line 29",
    "-line 30",
    "+line 30 changed",
    " line 31",
    " line 32",
    " line 33",
  ]);

describe("a file read whole to expand its diff", () => {
  it("takes the two sides the patch was made from", () => {
    const files = expandedFiles(edit(), { Old: text(oldLines), New: text(newLines) });
    expect(files).toMatchObject({
      oldFile: { name: "src/a.ts", contents: text(oldLines) },
      newFile: { name: "src/a.ts", contents: text(newLines) },
    });
  });

  it.each([
    ["grew a line after the last hunk", [...newLines, "line 41"]],
    ["changed a line in a hunk", newLines.with(30, "edited since")],
    ["swapped a space for a non-breaking one", newLines.with(30, "line\u00a031")],
  ])("refuses a file that %s since", (_, lines) => {
    expect(expandedFiles(edit(), { Old: text(oldLines), New: text(lines) })).toBeNull();
  });

  it("takes a patch that ignored whitespace, whose context shows one side's", () => {
    const patch = parsed([
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -2,4 +2,4 @@ a",
      " b",
      " c",
      " d",
      "-e",
      "\\ No newline at end of file",
      "+E",
      "\\ No newline at end of file",
    ]);
    const files = expandedFiles(patch, { Old: "a\nb\n  c\nd\ne", New: "a\nb\nc\nd\nE" });
    expect(files?.oldFile?.contents).toBe("a\nb\n  c\nd\ne");
  });

  it("gives a pure rename only its new side", () => {
    const rename = parsed([
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
    ]);
    expect(expandedFiles(rename, { Old: "a\n", New: "a\n" })).toMatchObject({
      oldFile: null,
      newFile: { name: "new.ts", contents: "a\n" },
    });
  });
});
