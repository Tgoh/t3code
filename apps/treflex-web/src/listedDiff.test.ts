import { FileTree } from "@pierre/trees";
import { describe, expect, it } from "vite-plus/test";

import type { IFilePatch } from "./Diff";
import { fileDiffEntries } from "./diffRendering";
import { diffTreeFiles, foldersOf, listedOrder, treeNames } from "./diffTree";
import type { IDiffFile } from "./Infrastructure/sourceControlEffects";
import { createListedDiffs } from "./listedDiff";

const file = (path: string, extra: Partial<IDiffFile> = {}): IDiffFile => ({
  Path: path,
  PreviousPath: null,
  ChangeType: "change",
  Additions: 1,
  Deletions: 1,
  Fingerprint: "1",
  ...extra,
});
const patch = (diff: string | null, extra: Partial<IFilePatch> = {}): IFilePatch => ({
  Diff: diff,
  Truncated: false,
  Fingerprint: "1",
  State: "read",
  ReadId: "read",
  Overtaken: false,
  ...extra,
});
const edit = (path: string, line = 40) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${line} +${line} @@\n-old\n+new\n`;

describe("a listed file's lines", () => {
  it("keeps a file's key as its patch lands, and parses it once", () => {
    const list = createListedDiffs();
    const [unread] = list([file("a.ts")], {}, "light");
    expect(unread).toMatchObject({ HasLines: false, Problem: null });
    const patches = { "a.ts": patch(edit("a.ts")) };
    const [read] = list([file("a.ts")], patches, "light");
    expect(read).toMatchObject({ HasLines: true, Problem: null });
    expect(fileDiffEntries(read!.Blocks, "git")[0]!.Key).toBe(
      fileDiffEntries(unread!.Blocks, "git")[0]!.Key,
    );
    expect(list([file("a.ts")], { ...patches }, "light")[0]!.Blocks).toBe(read!.Blocks);
    // Pierre would put the hunk at row 39 of a file whose first 39 lines aren't there.
    expect(read!.Blocks[0]!.hunks[0]).toMatchObject({ splitLineStart: 0, unifiedLineStart: 0 });
  });

  it("offers a retry when a read failed or left the file out, and keeps the old lines", () => {
    const list = createListedDiffs();
    const files = [file("a.ts"), file("b.ts"), file("c.ts"), file("d.ts")];
    const listed = list(
      files,
      {
        "a.ts": patch(null, { State: "failed" }),
        "b.ts": patch(""),
        "c.ts": patch(edit("c.ts"), { State: "failed" }),
        "d.ts": patch(edit("d.ts"), { Truncated: true }),
      },
      "light",
    );
    expect(listed.map((held) => [held.HasLines, held.Problem])).toEqual([
      [false, "failed"],
      [false, "failed"],
      [true, "failed"],
      [true, "truncated"],
    ]);
  });
});

describe("the changed files' tree", () => {
  it("shows a path once, as modified when its blocks disagree", () => {
    const list = createListedDiffs();
    const [held] = list([file("a.ts", { ChangeType: "new" })], {}, "light");
    const [deleted] = list([file("a.ts", { ChangeType: "deleted" })], {}, "light");
    const added = held!.Blocks[0]!;
    expect(diffTreeFiles([added])).toEqual([{ Path: "a.ts", Status: "added" }]);
    expect(diffTreeFiles([added, deleted!.Blocks[0]!])).toEqual([
      { Path: "a.ts", Status: "modified" },
    ]);
  });

  it("gives a file that shares a folder's path a name of its own", () => {
    expect(foldersOf(["a/b/c.ts", "a/d.ts"])).toEqual(["a/", "a/b/"]);
    const names = treeNames(["src", "src/a.ts"]);
    expect(names.Names).toEqual(["src\u200b", "src/a.ts"]);
    expect(names.Names.map(names.pathOf)).toEqual(["src", "src/a.ts"]);
  });

  it("orders Pierre's rows as the diff lists its files", () => {
    const paths = ["b/a2.ts", "b/a10.ts", "a.ts", "c/d.ts"];
    const tree = new FileTree({
      paths,
      initialExpansion: "open",
      sort: listedOrder(paths),
      search: false,
    });
    tree.focusFirstItem();
    const rows: (string | null)[] = [];
    for (let index = 0; index < 6; index += 1) {
      rows.push(tree.getFocusedPath());
      tree.focusNextItem();
    }
    tree.cleanUp();
    expect(rows).toEqual(["b/", "b/a2.ts", "b/a10.ts", "a.ts", "c/", "c/d.ts"]);
  });
});
