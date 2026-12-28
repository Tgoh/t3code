import { describe, expect, it } from "vite-plus/test";

import { isReviewComment } from "./contextRecords";
import {
  beginNote,
  finishNote,
  type INoteMove,
  moveNotes,
  quoteLines,
  shownNotes,
  writeNote,
} from "./FileNotes";
import { openTreeFile } from "./Files";
import { fileOf } from "./RightPanel";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import { removeContextRecord } from "./ThreadSession";

const TEXT = "one\r\ntwo\rthree\nfour\nfive";

async function mount() {
  const server = await connect({
    commands: {
      composerCaret: () => null,
      listEntries: () => ({ Entries: [], Truncated: false }),
      readProjectFile: () => ({
        Kind: "text",
        Contents: TEXT,
        ByteLength: TEXT.length,
        Truncated: false,
      }),
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
      threads: [],
    },
  } as never);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const { runtime } = server;
  const session = server.sessionId();
  const open = (path: string) => runtime.dispatch(openTreeFile, session, path, false);
  await open("src/a.ts");
  const panel = (path = "src/a.ts") => {
    const held = fileOf(server.session().Panels.Right);
    if (held?.Source.Kind !== "workspace" || held.Source.Path !== path) throw new Error("no tab");
    return held;
  };
  const file = panel().$Id;
  return {
    panel,
    open,
    begin: (Id: string, Start: number, End: number) =>
      runtime.dispatch(beginNote, session, file, { Id, Start, End }, TEXT),
    write: (text: string) => runtime.dispatch(writeNote, session, file, text),
    finish: (text: string, contents = TEXT) =>
      runtime.dispatch(finishNote, session, file, text, contents),
    quote: (Start: number, End: number) =>
      runtime.dispatch(quoteLines, session, "src/a.ts", { Start, End }, TEXT),
    move: (moves: INoteMove[], contents: string, base = TEXT) =>
      runtime.dispatch(moveNotes, session, file, moves, contents, base),
    remove: (id: string) => runtime.dispatch(removeContextRecord, session, id),
    draft: () => server.session().Draft,
    records: () => server.session().Contexts.filter(isReviewComment),
    shown: (contents = TEXT) =>
      shownNotes(server.session(), panel(), contents).map(({ Id, Start, End, Text, Draft }) =>
        [Draft ? "draft" : "comment", Id, Start, End, Text].join(" "),
      ),
  };
}

describe("notes on a file's lines", () => {
  it("keeps a half-written note while another tab is in front, and its preview tab with it", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 3);
    await at.write("half a");
    await at.open("src/b.ts");
    expect(at.panel("src/b.ts").Note).toBeNull();
    await at.open("src/a.ts");
    expect(at.shown()).toEqual(["draft review-comment_1 2 3 half a"]);
  });

  it("puts a comment in the message with its lines, and shows it until its chip goes", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 3);
    await at.finish("Rename");
    expect(at.records()).toMatchObject([
      { diff: "two\nthree", rangeLabel: "L2 to L3", text: "Rename", label: "a.ts L2 to L3" },
    ]);
    expect(at.shown()).toEqual(["comment review-comment_1 2 3 Rename"]);
    await at.remove("review-comment_1");
    expect(at.draft()).toBe("");
    expect(at.shown()).toEqual([]);
  });

  it("puts a quote in the message and draws nothing for it", async () => {
    const at = await mount();
    await at.quote(4, 9);
    expect(at.records()).toMatchObject([{ diff: "four\nfive", rangeLabel: "L4 to L5", text: "" }]);
    expect(at.shown()).toEqual([]);
  });

  it("moves notes with an edit, sending the lines as they are now", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 3);
    await at.finish("Rename");
    await at.begin("review-comment_2", 1, 1);
    await at.write("later");
    const moves = [
      { Id: "review-comment_1", End: 4 },
      { Id: "review-comment_2", End: 2 },
    ];
    const edited = "new\none\ntwo\nTHREE\nfour";
    await at.move(moves, edited);
    expect(at.records()).toMatchObject([{ diff: "two\nTHREE", startIndex: 2, endIndex: 3 }]);
    expect(at.shown(edited)).toEqual([
      "comment review-comment_1 3 4 Rename",
      "draft review-comment_2 2 2 later",
    ]);
  });

  it("stops drawing a comment whose line was deleted until an undo, but keeps one being written", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 3, 3);
    await at.finish("Rename");
    await at.begin("review-comment_2", 3, 3);
    await at.write("later");
    const gone = ["review-comment_1", "review-comment_2"].map((Id) => ({ Id, End: null }));
    await at.move(gone, "one\ntwo");
    expect(at.records()).toMatchObject([{ diff: "three" }]);
    expect(at.shown("one\ntwo")).toEqual(["draft review-comment_2 3 3 later"]);
    await at.move([{ Id: "review-comment_1", End: 3 }], TEXT, "one\ntwo");
    expect(at.shown()).toContain("comment review-comment_1 3 3 Rename");
  });

  it("follows its lines to their nearest copy when the file changes on disk", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 3);
    await at.finish("Rename");
    await at.begin("review-comment_2", 4, 4);
    await at.write("later");
    const changed = "four\nnew\none\ntwo\nthree\nfour\ntwo\nthree";
    expect(at.shown(changed)).toEqual([
      "comment review-comment_1 4 5 Rename",
      "draft review-comment_2 6 6 later",
    ]);
    expect(at.records()).toMatchObject([{ diff: "two\nthree", startIndex: 1, endIndex: 2 }]);
    await at.finish("later", changed);
    expect(at.records()[1]).toMatchObject({ diff: "four", rangeLabel: "L6", startIndex: 5 });
  });

  it("stays on its line numbers when the change on disk took its lines out", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 3);
    expect(at.shown("new\none\ntwo\nTHREE\nfour")).toEqual(["draft review-comment_1 2 3 "]);
  });

  it("stays where the file showed it when the person deletes its line after a change on disk", async () => {
    const at = await mount();
    await at.begin("review-comment_1", 2, 2);
    await at.move(
      [{ Id: "review-comment_1", End: null }],
      "new\none\nthree\ntwo",
      "new\none\ntwo\nthree\ntwo",
    );
    expect(at.shown("new\none\nthree\ntwo")).toEqual(["draft review-comment_1 3 3 "]);
  });

  it("keeps the lines the message holds through an edit when the file no longer shows them, or they were cut short", async () => {
    const at = await mount();
    const long = "x".repeat(40_000);
    await at.begin("review-comment_1", 2, 3);
    await at.finish("Rename");
    await at.begin("review-comment_2", 5, 5);
    await at.finish("Split", `one\ntwo\nthree\nfour\n${long}`);
    const cut = at.records()[1]!.diff;
    expect(cut.length).toBeLessThan(long.length);
    const base = `one\nTWO\nTHREE\nfour\n${long}`;
    const moves = [
      { Id: "review-comment_1", End: 4 },
      { Id: "review-comment_2", End: 6 },
    ];
    await at.move(moves, `new\none\nTWO\nTHREE\nfour\ny${long}`, base);
    expect(at.records()).toMatchObject([
      { diff: "two\nthree", rangeLabel: "L3 to L4" },
      { diff: cut, rangeLabel: "L6" },
    ]);
  });
});
