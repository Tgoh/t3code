import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { isReviewComment } from "./contextRecords";
import {
  beginDiffNote,
  diffComments,
  diffNote,
  diffSectionId,
  dropDiffNote,
  finishDiffNote,
  writeDiffNote,
} from "./DiffNotes";
import { noteRecord, patchRows } from "./diffNoteRows";
import type { IBranchDiff } from "./Infrastructure/sourceControlEffects";
import { diffOf } from "./RightPanel";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import { openDiff, refreshDiff, removeContextRecord } from "./ThreadSession";

const patchOf = (...added: string[]) =>
  [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    `@@ -1,1 +1,${added.length + 1} @@`,
    ...added.map((line) => `+${line}`),
    " end",
    "",
  ].join("\n");

async function mount() {
  const disk = { Patch: patchOf("one", "two") };
  const server = await connect({
    commands: {
      composerCaret: () => null,
      branchDiff: (): IBranchDiff => ({
        Diff: "",
        HeadRef: null,
        BaseRef: null,
        Truncated: false,
        Files: [
          {
            Path: "a.ts",
            PreviousPath: null,
            ChangeType: "change",
            Additions: 2,
            Deletions: 0,
            Fingerprint: disk.Patch,
          },
        ],
      }),
      filePatches: () => [
        { Path: "a.ts", Diff: disk.Patch, Truncated: false, Fingerprint: disk.Patch },
      ],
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
  const panel = () => diffOf(server.session().Panels.Right)!;
  const show = async (scope: "unstaged" | "branch") => {
    await runtime.dispatch(openDiff, session, scope, null);
    await settled();
  };
  await show("unstaged");
  const section = () => diffSectionId(panel(), []);
  const recordAt = (line: number, id = "review-comment_1") =>
    noteRecord(
      patchRows(disk.Patch),
      { start: line, end: line, side: "additions" },
      { Id: id, SectionId: section(), SectionTitle: "Uncommitted", Path: "a.ts" },
    )!;
  return {
    show,
    recordAt,
    change: async (...added: string[]) => {
      disk.Patch = patchOf(...added);
      await runtime.dispatch(refreshDiff, session);
      await settled();
    },
    begin: (line: number) =>
      runtime.dispatch(beginDiffNote, panel(), { FileKey: "a.ts", Record: recordAt(line) }),
    write: (text: string) => runtime.dispatch(writeDiffNote, panel(), text),
    drop: () => runtime.dispatch(dropDiffNote, panel()),
    finish: (line: number, text: string) =>
      runtime.dispatch(finishDiffNote, session, recordAt(line), text),
    remove: (id: string) => runtime.dispatch(removeContextRecord, session, id),
    note: () => diffNote(panel(), section()),
    comments: () => diffComments(server.session(), section()),
    records: () => server.session().Contexts.filter(isReviewComment),
    draft: () => server.session().Draft,
  };
}

describe("comments on a diff's lines", () => {
  it("puts a note in the message, and takes it out again", async () => {
    const at = await mount();
    await at.begin(2);
    await at.write("Why ");
    expect(at.note()).toMatchObject({ Text: "Why ", Record: { rangeLabel: "+2" } });
    await at.finish(2, " Why two? ");
    expect(at.note()).toBeNull();
    expect(at.draft()).toContain("a.ts L2");
    expect(at.comments()).toMatchObject([
      { text: "Why two?", sectionId: "unstaged", filePath: "a.ts", diff: "@@ -0,0 +2,1 @@\n+two" },
    ]);
    await at.remove("review-comment_1");
    expect(at.comments()).toEqual([]);
    expect(at.draft()).not.toContain("a.ts");
  });

  it("keeps a half-written note while another scope shows", async () => {
    const at = await mount();
    await at.begin(1);
    await at.write("half");
    await at.show("branch");
    expect(at.note()).toBeNull();
    await at.show("unstaged");
    expect(at.note()?.Text).toBe("half");
    await at.drop();
    expect(at.note()).toBeNull();
  });

  it("moves the message's comments with their lines when the diff is read again", async () => {
    const at = await mount();
    await at.begin(2);
    await at.finish(2, "Why?");
    await at.change("zero", "one", "two");
    expect(at.records()).toMatchObject([
      { rangeLabel: "+3", label: "a.ts L3", text: "Why?", diff: "@@ -0,0 +3,1 @@\n+two" },
    ]);
    await at.change("zero", "one", "TWO");
    expect(at.records()).toMatchObject([{ rangeLabel: "+3", diff: "@@ -0,0 +3,1 @@\n+two" }]);
  });

  it("quotes lines with an empty note, which moves with them but isn't drawn", async () => {
    const at = await mount();
    await at.begin(2);
    await at.finish(2, "");
    expect(at.draft()).toContain("a.ts L2");
    expect(at.comments()).toEqual([]);
    await at.change("zero", "one", "two");
    expect(at.records()).toMatchObject([{ rangeLabel: "+3", text: "" }]);
  });
});
