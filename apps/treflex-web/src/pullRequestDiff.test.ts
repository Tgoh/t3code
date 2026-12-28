import { describe, expect, it } from "vite-plus/test";

import { gitPatch } from "./diffRendering";
import {
  drawnPoint,
  foldAll,
  foldAsViewed,
  foldFile,
  getDefaultFolds,
  type IDiffSlice,
  isFolded,
  isStale,
  isViewed,
  lineAnchor,
  linkedLines,
  tickedRange,
  withSlice,
} from "./pullRequestDiff";
import { createReviewFiles, placeReview } from "./pullRequestDiffFiles";
import { pathDigest } from "./testing/pathDigest";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,3 +10,4 @@",
  " ten",
  "-eleven",
  "+eleven changed",
  "+and more",
  " twelve",
  "@@ -40,2 +41,2 @@",
  "-forty",
  "+forty changed",
  " forty one",
  "",
].join("\n");

const slice = (Patch: string, extra: Partial<IDiffSlice> = {}): IDiffSlice => ({
  Cursor: null,
  Patch,
  Truncated: false,
  Next: null,
  Omitted: [],
  WithheldReadable: true,
  ...extra,
});

function parsed() {
  const patch = gitPatch(PATCH, "light");
  if (patch?.Kind !== "files") throw new Error("Expected a parsed patch.");
  return patch.Files[0]!;
}

describe("a pull request's pages", () => {
  const first = slice("one", { Next: "2" });
  const second = slice("two", { Cursor: "2" });

  it("keeps the later pages when one reads the same, and drops them when it changed", () => {
    expect(withSlice([first], second)).toEqual([first, second]);
    expect(withSlice([first, second], { ...first })).toBeNull();
    const changed = { ...first, Patch: "pushed" };
    expect(withSlice([first, second], changed)).toEqual([changed]);
  });
});

describe("folding files", () => {
  const none = { ByDefault: false, Viewed: false };

  it("folds a viewed file, until it's opened by hand", () => {
    const folds = getDefaultFolds();
    expect(isFolded(folds, "a.ts", { ...none, Viewed: true })).toBe(true);
    foldFile(folds, "a.ts", false);
    expect(isFolded(folds, "a.ts", { ...none, Viewed: true })).toBe(false);
    foldAsViewed(folds, "a.ts", true, false);
    expect(isFolded(folds, "a.ts", { ...none, Viewed: true })).toBe(true);
  });

  it("leaves hidden tests as they were when everything is folded", () => {
    const folds = getDefaultFolds();
    foldAll(folds, true, ["shown.test.ts"]);
    expect(isFolded(folds, "a.ts", none)).toBe(true);
    expect(isFolded(folds, "shown.test.ts", none)).toBe(true);
    expect(isFolded(folds, "hidden.test.ts", none)).toBe(false);
    foldAll(folds, false, null);
    expect(isFolded(folds, "shown.test.ts", { ByDefault: true, Viewed: true })).toBe(false);
  });
});

describe("ticking files", () => {
  it("lets a press here stand over what the host said", () => {
    const States = { "a.ts": "viewed", "b.ts": "dismissed" } as const;
    const press = { Viewed: false, Press: 1, State: "sent" } as const;
    expect(isViewed({ States, Pressed: {} }, "a.ts")).toBe(true);
    expect(isViewed({ States, Pressed: { "a.ts": press } }, "a.ts")).toBe(false);
    expect(isStale({ States, Pressed: {} }, "b.ts")).toBe(true);
    expect(isStale({ States, Pressed: { "b.ts": press } }, "b.ts")).toBe(false);
  });

  it("reaches from the last tick in either direction", () => {
    const paths = ["a", "b", "c", "d"];
    expect(tickedRange(paths, "a", "c")).toEqual(["a", "b", "c"]);
    expect(tickedRange(paths, "d", "c")).toEqual(["c", "d"]);
    expect(tickedRange(paths, "b", "gone")).toEqual(["b"]);
  });
});

describe("a comment's place", () => {
  it("names a line by what it is: added, removed or unchanged", () => {
    const at = (start: number, side: "additions" | "deletions") =>
      lineAnchor(parsed(), { start, end: start, side }, true);
    expect(at(11, "additions")).toEqual({ Position: { kind: "added", newLine: 11 } });
    expect(at(11, "deletions")).toEqual({ Position: { kind: "deleted", oldLine: 11 } });
    expect(at(12, "deletions")).toEqual({
      Position: { kind: "context", oldLine: 12, newLine: 13, side: "left" },
    });
    expect(at(25, "additions")).toBeNull();
  });

  it("keeps a range within one hunk, in order, for a host that takes one", () => {
    const up = { start: 12, end: 11, side: "additions" } as const;
    expect(lineAnchor(parsed(), up, true)).toEqual({
      StartPosition: { kind: "added", newLine: 11 },
      Position: { kind: "added", newLine: 12 },
    });
    expect(lineAnchor(parsed(), up, false)).toEqual({ Position: { kind: "added", newLine: 11 } });
    const across = { start: 11, end: 41, side: "additions" } as const;
    expect(lineAnchor(parsed(), across, true)).toEqual({
      Position: { kind: "added", newLine: 41 },
    });
  });

  it("draws an unchanged line's old side on its new one in a single column", () => {
    const old = { Side: "left", Line: 12 } as const;
    expect(drawnPoint(parsed(), old, false)).toEqual({ Side: "right", Line: 13 });
    expect(drawnPoint(parsed(), old, true)).toEqual(old);
    expect(drawnPoint(parsed(), { Side: "left", Line: 11 }, false)).toEqual({
      Side: "left",
      Line: 11,
    });
  });
});

describe("a link to a pull request's changes", () => {
  it("finds its file whether it was renamed, deleted or named with odd characters", async () => {
    const patch = [
      PATCH.trimEnd(),
      "diff --git a/old name.ts b/new name.ts",
      "similarity index 100%",
      "rename from old name.ts",
      "rename to new name.ts",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-gone",
      'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
      "old mode 100644",
      "new mode 100755",
      "",
    ].join("\n");
    for (const path of ["src/a.ts", "new name.ts", "gone.ts", "café.ts"])
      expect(linkedLines([slice(""), slice(patch)], await pathDigest(path), null)).toEqual({
        Path: path,
        Range: null,
      });
    expect(linkedLines([slice(patch)], await pathDigest("old name.ts"), null)).toBeNull();
  });
});

describe("drawing a review on its files", () => {
  const files = (patch: string, extra?: Partial<IDiffSlice>, withheld = {}) =>
    createReviewFiles()([slice(patch, extra)], withheld, {
      HidesWhitespace: false,
      Scheme: "light",
    });

  const thread = (id: string, line: number | null, side = "right", path = "src/a.ts") =>
    ({ id, line, side, path, isResolved: false, isOutdated: false, comments: [] }) as never;

  const place = (Threads: never[], extra: object = {}) =>
    placeReview(files(PATCH).Files, {
      Threads,
      Pending: [],
      Draft: null,
      Split: false,
      ImageUrl: () => null,
      ...extra,
    });

  it("groups what shares a line, and leaves out what has none", () => {
    const placed = place(
      [thread("a", 13), thread("b", 12, "left"), thread("c", 200), thread("d", null)],
      {
        Pending: [{ id: "mine", path: "src/a.ts", position: { kind: "added", newLine: 11 } }],
      },
    );
    expect([...placed.Threads]).toEqual(["a", "b"]);
    const marks = [...placed.ByFile.values()].flat();
    expect(marks.map(({ side, lineNumber }) => [side, lineNumber])).toEqual([
      ["additions", 13],
      ["additions", 11],
    ]);
    expect(marks[0]!.metadata.Threads).toEqual(["a", "b"]);
    expect(marks[1]!.metadata.Pending).toEqual(["mine"]);
  });

  it("offers a file its host held back, and shows it once it's read by itself", () => {
    const bare = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n";
    const Omitted = [{ path: "src/a.ts", additions: 900, deletions: 4 }] as never;
    const before = files(bare, { Omitted }).Files[0]!;
    expect(before).toMatchObject({ Withheld: "idle", Stat: { additions: 900, deletions: 4 } });
    const held = (extra: object) => ({ "src/a.ts": { Patch: null, Reading: false, ...extra } });
    const state = (extra: object) => files(bare, { Omitted }, held(extra)).Files[0]!.Withheld;
    expect(state({ Reading: true })).toBe("loading");
    expect(state({ Error: "No." })).toBe("error");
    expect(state({ Patch: "" })).toBe("empty");
    const after = files(bare, { Omitted }, held({ Patch: PATCH })).Files[0]!;
    expect(after.Withheld).toBeNull();
    expect(after.Entry.FileDiff.hunks).toHaveLength(2);
  });
});
