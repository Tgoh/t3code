import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import { settled } from "treflex";
import { expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import { dropFileDraft, editFile, fileDraftKey, saveFiles, saveOverDisk } from "./FileDrafts";
import type { IProjectFileWrite } from "./Infrastructure/commandEffects";
import type { IWireShellItem } from "./Infrastructure/wire";
import { fileOf, surfaceId } from "./RightPanel";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import { closeSurfaces, followWorkspace, openFile } from "./ThreadSession";

const FILE = { Cwd: "/repo", Path: "a.txt" };

interface IWrite {
  Contents: string;
  Replaces: string[] | null;
  answer: (answer?: IProjectFileWrite) => Promise<void>;
}

/** `a.txt` open on a server that compares revisions as the real one does, and answers when told. */
async function opened({ disk: text = "one" }: { disk?: string } = {}) {
  const disk = { text };
  const delays: (() => void)[] = [];
  const writes: IWrite[] = [];
  const dismissed: string[] = [];
  let holdReads = false;
  const reads: (() => void)[] = [];
  const server = await connect({
    commands: {
      listEntries: () => ({ Entries: [], Truncated: false }),
      readProjectFile: async () => {
        const Contents = disk.text;
        if (holdReads) await new Promise<void>((resolve) => reads.push(resolve));
        return { Kind: "text", Contents, ByteLength: Contents.length, Truncated: false };
      },
      delay: () => new Promise<void>((resolve) => delays.push(resolve)),
      dismissToast: ({ Id }: { Id: string }) => {
        dismissed.push(Id);
      },
      writeProjectFile: ({ Contents, Replaces }) =>
        new Promise<IProjectFileWrite>((resolve) => {
          writes.push({
            Contents,
            Replaces,
            answer: async (answer) => {
              const may =
                Replaces === null ||
                disk.text === Contents ||
                Replaces.includes(fileContentRevision(disk.text));
              if (answer !== undefined) resolve(answer);
              else if (!may) resolve({ Kind: "changed" });
              else {
                disk.text = Contents;
                resolve({ Kind: "saved" });
              }
              await settled();
            },
          });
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
  } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await server.runtime.dispatch(openFile, server.sessionId(), FILE.Path, null);
  await settled();
  expect(fileOf(server.session().Panels.Right)?.Read).toMatchObject({ Contents: text });
  const session = server.sessionId();
  const environment = () => server.environment();
  const file = () => fileOf(server.session().Panels.Right);
  const draft = () => environment().Local.FileDrafts[fileDraftKey(FILE)] ?? null;
  return {
    ...server,
    disk,
    writes,
    dismissed,
    draft,
    file,
    /** What the tab shows. */
    shown: () => {
      const read = file()?.Read;
      return draft()?.Contents ?? (read?.Kind === "text" ? read.Contents : null);
    },
    type: async (contents: string, base: string) => {
      await server.runtime.dispatch(editFile, environment(), FILE, contents, base);
      await settled();
    },
    /** Ends every wait for more typing. */
    pause: async () => {
      for (const resolve of delays.splice(0)) resolve();
      await settled();
    },
    closeFile: async () => {
      const ids = server.session().Panels.Right.Surfaces.map(surfaceId);
      await server.runtime.dispatch(closeSurfaces, session, ids);
      await settled();
    },
    readAgain: async () => {
      await server.runtime.dispatch(followWorkspace, session);
      await settled();
    },
    holdReads: () => {
      holdReads = true;
    },
    answerReads: async () => {
      holdReads = false;
      for (const resolve of reads.splice(0)) resolve();
      await settled();
    },
  };
}

it("saves once typing pauses, over the text the edit was made in, and shows the edit throughout", async () => {
  const files = await opened();
  await files.type("one t", "one");
  await files.type("one two", "one t");
  expect(files.writes).toHaveLength(0);
  expect(files.shown()).toBe("one two");
  await files.pause();
  expect(files.writes).toMatchObject([
    { Contents: "one two", Replaces: [fileContentRevision("one")] },
  ]);
  await files.writes[0]!.answer();
  expect(files.draft()).toBeNull();
  expect(files.shown()).toBe("one two");
  expect(files.disk.text).toBe("one two");
});

it("keeps what's typed during a save, and saves it over what that save wrote", async () => {
  const files = await opened();
  await files.type("A", "one");
  await files.pause();
  await files.type("AB", "A");
  await files.pause();
  expect(files.writes).toHaveLength(1);
  await files.writes[0]!.answer();
  expect(files.shown()).toBe("AB");
  expect(files.writes[1]).toMatchObject({
    Contents: "AB",
    Replaces: [fileContentRevision("A")],
  });
  await files.writes[1]!.answer();
  expect(files.disk.text).toBe("AB");
  expect(files.draft()).toBeNull();
});

it("saves an edit whose tab and thread closed before the save began", async () => {
  const files = await opened();
  await files.type("edited", "one");
  await files.closeFile();
  await files.runtime.dispatch(selectThread, files.environment(), "other");
  await settled();
  await files.pause();
  await files.writes[0]!.answer();
  expect(files.disk.text).toBe("edited");
  expect(files.takeToasts()).toEqual([]);
});

it("never replaces a file that changed on disk until the person chooses their text", async () => {
  const files = await opened();
  await files.type("mine", "one");
  files.disk.text = "theirs";
  await files.pause();
  await files.writes[0]!.answer();
  expect(files.disk.text).toBe("theirs");
  expect(files.shown()).toBe("mine");
  expect(files.draft()).toMatchObject({ ChangedOnDisk: true });
  expect(files.takeToasts()).toEqual([]);

  await files.type("mine too", "mine");
  await files.pause();
  await files.runtime.dispatch(saveFiles, files.environment());
  await settled();
  expect(files.writes).toHaveLength(1);

  await files.runtime.dispatch(saveOverDisk, files.environment(), FILE);
  await settled();
  expect(files.writes[1]).toMatchObject({ Contents: "mine too", Replaces: null });
  await files.writes[1]!.answer();
  expect(files.disk.text).toBe("mine too");
  expect(files.draft()).toBeNull();
});

it("asks again when the chosen save fails, rather than replacing the file later unasked", async () => {
  const files = await opened();
  await files.type("mine", "one");
  files.disk.text = "theirs";
  await files.pause();
  await files.writes[0]!.answer();
  await files.runtime.dispatch(saveOverDisk, files.environment(), FILE);
  await settled();
  await files.writes[1]!.answer({ Kind: "failed", Message: "Disk full.", Unanswered: false });
  expect(files.draft()).toMatchObject({ ChangedOnDisk: true, Replaces: [], Contents: "mine" });
  expect(files.takeToasts()).toMatchObject([{ Description: "Disk full." }]);
  await files.runtime.dispatch(saveFiles, files.environment());
  await settled();
  expect(files.writes).toHaveLength(2);
});

it("takes the file's text when the person drops theirs", async () => {
  const files = await opened();
  await files.type("mine", "one");
  files.disk.text = "theirs";
  await files.pause();
  await files.writes[0]!.answer();
  await files.runtime.dispatch(dropFileDraft, files.environment(), FILE);
  await settled();
  expect(files.draft()).toBeNull();
  expect(files.shown()).toBe("theirs");
  expect(files.writes).toHaveLength(1);
});

it("says so when a closed file changed on disk, and keeps the text for when it's opened again", async () => {
  const files = await opened();
  await files.type("mine", "one");
  files.disk.text = "theirs";
  await files.closeFile();
  await files.pause();
  await files.writes[0]!.answer();
  expect(files.takeToasts()).toMatchObject([
    { Title: "Could not save file", Description: expect.stringContaining("Open it again") },
  ]);
  await files.runtime.dispatch(openFile, files.sessionId(), FILE.Path, null);
  await settled();
  expect(files.shown()).toBe("mine");
  expect(files.draft()).toMatchObject({ ChangedOnDisk: true });
});

it("keeps a failed save's text, and saves it when the file is opened again", async () => {
  const files = await opened();
  await files.type("mine", "one");
  await files.pause();
  await files.writes[0]!.answer({ Kind: "failed", Message: "No access.", Unanswered: false });
  expect(files.takeToasts()).toMatchObject([
    { Title: "Could not save file", Description: "No access." },
  ]);
  expect(files.shown()).toBe("mine");
  await files.closeFile();
  expect(files.writes).toHaveLength(1);
  await files.runtime.dispatch(openFile, files.sessionId(), FILE.Path, null);
  await settled();
  expect(files.writes[1]).toMatchObject({ Contents: "mine" });
  await files.writes[1]!.answer();
  expect(files.disk.text).toBe("mine");
  expect(files.dismissed).toEqual([`file-save:${fileDraftKey(FILE)}`]);
});

it("doesn't take its own save, which arrived unanswered, for somebody else's change", async () => {
  const files = await opened();
  await files.type("mine", "one");
  await files.pause();
  files.disk.text = "mine";
  await files.type("mine too", "mine");
  await files.writes[0]!.answer({ Kind: "failed", Message: "Dropped.", Unanswered: true });
  await files.pause();
  await files.writes[1]!.answer();
  expect(files.disk.text).toBe("mine too");
  expect(files.draft()).toBeNull();
});

it("drops a read that began before the save, whose text is older", async () => {
  const files = await opened();
  await files.type("mine", "one");
  await files.pause();
  files.holdReads();
  await files.readAgain();
  await files.writes[0]!.answer();
  expect(files.shown()).toBe("mine");
  await files.answerReads();
  expect(files.shown()).toBe("mine");
});

it("shows a change on disk to a file nobody is editing", async () => {
  const files = await opened();
  files.disk.text = "theirs";
  await files.readAgain();
  expect(files.shown()).toBe("theirs");
});

it("saves an undo back to the first text over the edit it saved", async () => {
  const files = await opened();
  await files.type("first", "one");
  await files.pause();
  await files.writes[0]!.answer();
  await files.type("one", "first");
  await files.pause();
  expect(files.writes[1]).toMatchObject({
    Contents: "one",
    Replaces: [fileContentRevision("first")],
  });
});
