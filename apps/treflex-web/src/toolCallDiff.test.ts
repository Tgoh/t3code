import { describe, expect, it } from "vite-plus/test";

import { diffLineStat, fileDiffPath } from "./diffRendering";
import { recordedPatch, toolCallDiff } from "./toolCallDiff";

// Follows apps/web/src/lib/toolCallDiff.test.ts.

const HUNK = "@@ -1 +1 @@\n-x\n+y\n";
const CUT = "\n… output truncated for transport";

function filesOf(patch: string | undefined, ignoreWhitespace = false) {
  const held = recordedPatch(patch, "light", ignoreWhitespace);
  if (held?.Kind !== "files") throw new Error("Expected a file diff");
  return held.Files;
}
const paths = (patch: string | undefined) => filesOf(patch).map(fileDiffPath);
const openCode = (path: string, hunk = "") =>
  `Index: ${path}\n${"=".repeat(67)}\n--- ${path}\n+++ ${path}\n${hunk}\n`;

describe("a tool call's recorded edit", () => {
  it("compares the before and after text of a completed edit that has no patch", () => {
    const { Patch, Content } = toolCallDiff(
      {
        fileName: "/workspace/src/file with spaces.ts",
        oldStr: "  one();\n  return options;",
        newStr: "  one();\n  two();\n  return options;",
        status: "completed",
      },
      "/workspace",
    );
    expect(Content).toEqual([]);
    expect(paths(Patch)).toEqual(["src/file with spaces.ts"]);
    expect(diffLineStat(filesOf(Patch))).toEqual({ additions: 1, deletions: 0 });
  });

  it("gives bare hunks the file's name, renamed or not", () => {
    const rename = [{ operation: "update", oldPath: "old.ts", path: "new.ts" }];
    expect(paths(toolCallDiff({ fileName: "old.ts", diffStr: HUNK }).Patch)).toEqual(["old.ts"]);
    expect(
      paths(toolCallDiff({ fileName: "old.ts", diffStr: HUNK, changes: rename }).Patch),
    ).toEqual(["new.ts"]);
  });

  it("shows an added or deleted file recorded as its contents, even ones that read as a patch", () => {
    for (const operation of ["add", "delete"])
      for (const contents of [
        "first\nsecond",
        "@@ -0,0 +1 @@\n+content\n",
        "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-before\n+after\n",
      ]) {
        const [file] = filesOf(
          toolCallDiff({
            fileName: "a.ts",
            diffStr: contents,
            changes: [{ operation, path: "a.ts" }],
          }).Patch,
        );
        expect(file?.type).toBe(operation === "add" ? "new" : "deleted");
        const lines = operation === "add" ? file?.additionLines : file?.deletionLines;
        expect(lines?.join("")).toBe(contents);
      }
  });

  it("drops the transport's cut mark, and shows content it can't compare", () => {
    const diff = toolCallDiff({
      fileName: "a.ts",
      diffStr: `first\nsecond${CUT}`,
      changes: [{ operation: "add", path: "a.ts" }],
    });
    expect(diff.Truncated).toBe(true);
    expect(diff.Patch).not.toContain("output truncated");
    expect(toolCallDiff({ fileName: "a.ts", oldStr: `before${CUT}`, newStr: "" })).toEqual({
      Patch: undefined,
      Content: [
        { Label: "Recorded content before", Text: "before" },
        { Label: "Recorded content after", Text: "" },
      ],
      Truncated: true,
    });
  });

  it("names files from the workspace in headers only", () => {
    const root = "/Users/me/project";
    const claude = `--- ${root}/a.md\n+++ ${root}/a.md\n@@ -2 +2 @@\n-- ${root}/x\n++ ${root}/y\n`;
    const { Patch } = toolCallDiff({ fileName: `${root}/a.md`, diffStr: claude }, root);
    expect(paths(Patch)).toEqual(["a.md"]);
    expect(Patch).toContain(`\n-- ${root}/x\n++ ${root}/y\n`);
    const named = (fileName: string, workspace: string) =>
      paths(toolCallDiff({ fileName, diffStr: HUNK }, workspace).Patch);
    expect(named("/elsewhere/b.ts", root)).toEqual(["/elsewhere/b.ts"]);
    expect(named(`/backup ${root}/a.md`, root)).toEqual([`/backup ${root}/a.md`]);
    expect(named("C:\\repo\\src\\a.ts", "c:\\repo")).toEqual(["src\\a.ts"]);
    const acp = `--- ${root}/a.ts\n+++ ${root}/a.ts\n${HUNK}\n--- ${root}/b.ts\n+++ ${root}/b.ts\n${HUNK}`;
    expect(paths(toolCallDiff({ fileName: `${root}/a.ts`, diffStr: acp }, root).Patch)).toEqual([
      "a.ts",
      "b.ts",
    ]);
  });

  it("keeps an OpenCode patch of several files whole, and marks a lone new file as added", () => {
    const add = { operation: "add", path: "/w/new.txt" };
    const created = openCode("/w/new.txt", "@@ -0,0 +1,1 @@\n+new\n");
    const several = created + openCode("/w/empty.txt");
    expect(
      toolCallDiff({
        fileName: add.path,
        diffStr: several,
        changes: [add, { operation: "add", path: "/w/empty.txt" }],
      }).Patch,
    ).toBe(several);
    const [file] = filesOf(
      toolCallDiff({ fileName: add.path, diffStr: created, operation: "create" }, "/w").Patch,
    );
    expect([file?.name, file?.type]).toEqual(["new.txt", "new"]);
  });

  it("leaves a complete patch, no patch and unknown text as they were", () => {
    for (const diffStr of ["", "provider output", `--- a/a.ts\n+++ b/a.ts\n${HUNK}`])
      expect(toolCallDiff({ fileName: "a.ts", diffStr }).Patch).toBe(diffStr);
    expect(toolCallDiff({ fileName: "a.ts" }).Patch).toBeUndefined();
  });
});

describe("hiding a recorded patch's whitespace changes", () => {
  it("keeps the real change and turns the reindented lines into context", () => {
    const patch =
      "--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n-one\n-two\n-three\n+  one\n+  TWO\n+  three\n";
    expect(diffLineStat(filesOf(patch))).toEqual({ additions: 3, deletions: 3 });
    const [file] = filesOf(patch, true);
    expect(diffLineStat([file!])).toEqual({ additions: 1, deletions: 1 });
    expect(file).toMatchObject({ unifiedLineCount: 4, splitLineCount: 3 });
  });

  it("empties a hunk that only moved whitespace, and closes the rows up after it", () => {
    const patch = "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-one\n+ one\n@@ -10 +10 @@\n-two\n+TWO\n";
    const [plain] = filesOf(patch);
    const [file] = filesOf(patch, true);
    expect(file!.hunks[0]).toMatchObject({ additionLines: 0, deletionLines: 0 });
    expect(file!.hunks[1]!.unifiedLineStart).toBe(plain!.hunks[1]!.unifiedLineStart - 1);
  });
});
