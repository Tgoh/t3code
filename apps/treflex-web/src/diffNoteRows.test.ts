import { hydratePartialDiff } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";

import { fileDiffRows, movedRecord, noteRange, noteRecord, patchRows } from "./diffNoteRows";
import { renderablePatch } from "./diffRendering";

const HEADER = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n";
const PATCH = `${HEADER}@@ -3,3 +3,4 @@
 three
-four
+FOUR
+extra
 five
@@ -10,2 +11,1 @@ tail
 ten
--- eleven
`;

function file(patch: string) {
  const held = renderablePatch(patch, "test");
  if (held?.Kind !== "files") throw new Error("no file");
  return held.Files[0]!;
}
const NOTE = {
  Id: "review-comment_1",
  SectionId: "unstaged",
  SectionTitle: "Uncommitted",
  Path: "a.ts",
};
const note = (patch: string, start: number, end: number, side: "additions" | "deletions") =>
  noteRecord(fileDiffRows(file(patch)), { start, end, side }, NOTE)!;

describe("a diff's rows", () => {
  it("are the same from the patch and from the parsed file", () => {
    const rows = patchRows(PATCH);
    expect(rows).toEqual(fileDiffRows(file(PATCH)));
    expect(rows.map((row) => [row.change, row.oldLineNumber, row.newLineNumber])).toEqual([
      ["context", 3, 3],
      ["delete", 4, null],
      ["add", null, 4],
      ["add", null, 5],
      ["context", 5, 6],
      ["context", 10, 11],
      ["delete", 11, null],
    ]);
    expect(rows.at(-1)?.content).toBe("-- eleven");
  });

  it("number a new and a deleted file from its first line", () => {
    const added =
      "diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+a\n+b\n";
    const deleted =
      "diff --git a/n b/n\ndeleted file mode 100644\n--- a/n\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n\\ No newline at end of file\n";
    for (const patch of [added, deleted])
      expect(patchRows(patch)).toEqual(fileDiffRows(file(patch)));
    expect(patchRows(added).map((row) => row.newLineNumber)).toEqual([1, 2]);
    expect(patchRows(deleted).map((row) => row.oldLineNumber)).toEqual([1]);
  });
});

describe("a comment on a diff's lines", () => {
  it("carries the lines as a patch, whichever way they were picked", () => {
    const record = noteRecord(
      fileDiffRows(file(PATCH)),
      { start: 5, side: "additions", end: 4, endSide: "deletions" },
      NOTE,
    );
    expect(record).toMatchObject({
      label: "a.ts L4 to L5",
      rangeLabel: "4 to 5",
      fenceLanguage: "diff",
      diff: "@@ -4,1 +4,2 @@\n-four\n+FOUR\n+extra",
      startIndex: 1,
      endIndex: 3,
    });
    expect(note(PATCH, 4, 5, "additions").rangeLabel).toBe("+4 to +5");
    expect(note(PATCH, 4, 4, "deletions").label).toBe("a.ts L4 (before)");
    expect(
      noteRecord(fileDiffRows(file(PATCH)), { start: 90, end: 90, side: "additions" }, NOTE),
    ).toBeNull();
  });

  it("follows its lines when others are added above them", () => {
    const record = { ...note(PATCH, 4, 5, "additions"), text: "Why?" };
    const patch = `${HEADER}@@ -1,5 +1,7 @@
+FOUR
 one
 two
 three
-four
+FOUR
+extra
 five
`;
    const rows = fileDiffRows(file(patch));
    expect(noteRange(rows, record, false)).toEqual({
      start: 5,
      side: "additions",
      end: 6,
      endSide: "additions",
    });
    expect(movedRecord(rows, record)).toMatchObject({
      contextId: "review-comment_1",
      text: "Why?",
      rangeLabel: "+5 to +6",
      label: "a.ts L5 to L6",
      diff: "@@ -4,0 +5,2 @@\n+FOUR\n+extra",
    });
  });

  it("keeps to its own copy of repeated lines", () => {
    const patch = (count: number) => `${HEADER}@@ -1,0 +1,${count} @@\n${"+same\n".repeat(count)}`;
    const record = note(patch(5), 3, 3, "additions");
    expect(movedRecord(fileDiffRows(file(patch(8))), record).rangeLabel).toBe("+3");
  });

  it("falls back to its line number, then to the nearest line only while it's being written", () => {
    const record = note(PATCH, 4, 5, "additions");
    const changed = fileDiffRows(file(PATCH.replace("+extra", "+other")));
    expect(movedRecord(changed, record)).toBe(record);
    expect(noteRange(changed, record, false)).toMatchObject({ start: 5, end: 5 });
    const elsewhere = fileDiffRows(file(`${HEADER}@@ -10,2 +10,2 @@\n ten\n-eleven\n+ELEVEN\n`));
    expect(noteRange(elsewhere, record, false)).toBeNull();
    expect(noteRange(elsewhere, record, true)).toMatchObject({ end: 10, endSide: "additions" });
  });

  it("reaches the lines between hunks once they've been read", () => {
    const expanded = file(PATCH);
    expect(fileDiffRows(expanded)).toHaveLength(7);
    const old = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    hydratePartialDiff("merge", expanded, {
      oldFile: { name: "a.ts", contents: [...old, "-- eleven", ""].join("\n") },
      newFile: { name: "a.ts", contents: [...old.toSpliced(3, 1, "FOUR", "extra"), ""].join("\n") },
    });
    const rows = fileDiffRows(expanded);
    expect(rows.map((row) => row.content).join(" ")).toBe(
      "one two three four FOUR extra five six seven eight nine ten -- eleven",
    );
    const record = noteRecord(rows, { start: 8, end: 9, side: "additions" }, NOTE)!;
    expect(record.diff).toBe("@@ -7,2 +8,2 @@\n seven\n eight");
    // The same comment read from the patch alone, which starts its rows later.
    expect(noteRange(rows, { ...record, startIndex: 0, endIndex: 1 }, false)).toMatchObject({
      start: 8,
      end: 9,
    });
  });
});
