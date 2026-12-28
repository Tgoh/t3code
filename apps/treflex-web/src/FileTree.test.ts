import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  type IFileTree,
  refreshTree,
  retryFailedFolders,
  revalidateFolders,
  searchTree,
  setAllExpanded,
  setFoldersExpanded,
  treeEntries,
  treeStatus,
} from "./FileTree";
import {
  type IAgentReply,
  linkedFilePath,
  navigateFolder,
  openFiles,
  openLinkedFile,
  openTreeFile,
  toggleExplorer,
} from "./Files";
import type { IFileEntry } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { fileOf, shownTree, surfaceId } from "./RightPanel";
import { followWorkspace, openFile } from "./ThreadSession";
import { connect, type IEffectStubs, type IStoredDrafts } from "./testing/server";
import {
  assistantItem,
  commandItem,
  emptyProjection,
  localRow,
  snapshotOf,
  thread,
  THREAD_ID,
} from "./testing/threadFixture";

/** Each folder's listing by its path, where a trailing slash marks a folder. */
type IDisk = Record<string, string[]>;

const listed = (disk: IDisk, folder: string, ignored: readonly string[] = []): IFileEntry[] =>
  (disk[folder] ?? []).map((name) => {
    const path = `${folder === "" ? "" : `${folder}/`}${name.replace(/\/$/, "")}`;
    return {
      path,
      kind: name.endsWith("/") ? ("directory" as const) : ("file" as const),
      ...(ignored.includes(path) ? { ignored: true } : {}),
    };
  });

const NOT_A_FILE = {
  Kind: "error",
  Message: "not a file",
  Failure: "path_not_file",
  Operation: null,
  AttemptedPath: null,
  Cwd: null,
};

async function withDisk(
  disk: IDisk,
  options: {
    commands?: IEffectStubs;
    ignored?: string[];
    stored?: IStoredDrafts;
    /** The second project is archived. */
    archived?: boolean;
  } = {},
) {
  const asked: string[] = [];
  const remembered: string[][] = [];
  const server = await connect({
    ...(options.stored === undefined ? {} : { stored: options.stored }),
    commands: {
      listEntries: ({ Folder }) => {
        asked.push(Folder);
        if (disk[Folder] === undefined) throw serverFailure(`no ${Folder}`);
        return { Entries: listed(disk, Folder, options.ignored), Truncated: false };
      },
      readProjectFile: ({ Path }) =>
        disk[Path] === undefined
          ? { Kind: "text", Contents: Path, ByteLength: 1, Truncated: false }
          : NOT_A_FILE,
      rememberFolders: ({ Folders }) => void remembered.push(Folders),
      delay: () => {},
      ...options.commands,
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [
        { id: "project-1", title: "One", workspaceRoot: "/repo" },
        {
          id: "project-2",
          title: "Two",
          workspaceRoot: "/two",
          archivedAt: options.archived === true ? "2026-06-20T00:00:00.000Z" : null,
        },
      ],
      threads: [],
    },
  } as unknown as IWireShellItem);
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await settled();
  const right = () => server.session().Panels.Right;
  const tree = (): IFileTree => right().Tree!;
  const paths = () => server.runtime.select(treeEntries, tree()).map((entry) => entry.path);
  const go = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return { ...server, asked, remembered, right, tree, paths, go };
}

const opened = (tree: IFileTree) => Object.keys(tree.Expanded).toSorted();

describe("the folder browser", () => {
  it("lists a folder as it opens, once, and opens the folders that are its only child", async () => {
    const at = await withDisk({
      "": ["src/", "a.ts"],
      src: ["deep/"],
      "src/deep": ["er/"],
      "src/deep/er": ["x.ts", "y.ts"],
    });
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    expect(at.right().Surfaces.map(surfaceId)).toEqual(["files"]);
    expect(at.asked).toEqual([""]);
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, ["src"], []));
    expect(at.asked).toEqual(["", "src", "src/deep", "src/deep/er"]);
    expect(at.paths()).toContain("src/deep/er/x.ts");
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, [], ["src"]));
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, ["src"], []));
    expect(at.asked).toHaveLength(4);
    expect(at.remembered.at(-1)).toEqual(expect.arrayContaining(["src", "src/deep/er"]));
  });

  it("opens remembered folders as they're listed, and forgets those that are gone", async () => {
    const at = await withDisk(
      { "": ["src/"], src: ["lib/"], "src/lib": ["x.ts"] },
      { commands: { rememberedFolders: () => ["src", "src/lib", "gone", "gone/too"] } },
    );
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    expect(at.asked).toEqual(["", "src", "src/lib"]);
    expect(opened(at.tree())).toEqual(["src", "src/lib"]);
    expect(at.remembered.at(-1)).toEqual(["src", "src/lib"]);
  });

  it("opens every folder but the ignored ones, and those listed later", async () => {
    const at = await withDisk(
      { "": ["src/", "node_modules/"], src: ["lib/", "a.ts"], "src/lib": ["x.ts"] },
      { ignored: ["node_modules"] },
    );
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    await at.go(at.runtime.dispatch(setAllExpanded, at.tree().$Id, true));
    expect(opened(at.tree())).toEqual(["src", "src/lib"]);
    expect(at.runtime.select(treeStatus, at.tree()).AllExpanded).toBe(true);
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, [], ["src/lib"]));
    expect(at.runtime.select(treeStatus, at.tree()).AllExpanded).toBe(false);
  });

  it("finishes listing what is open when one folder is closed while everything opens", async () => {
    const names = Array.from({ length: 60 }, (_, index) => `f${index}`);
    const disk: IDisk = { "": names.map((name) => `${name}/`) };
    for (const name of names) disk[name] = ["sub/"];
    for (const name of names) disk[`${name}/sub`] = ["x.ts"];
    const held: Array<() => void> = [];
    let holding = false;
    const at = await withDisk(disk, {
      commands: {
        listEntries: async ({ Folder }) => {
          if (holding) await new Promise<void>((resolve) => held.push(resolve));
          return { Entries: listed(disk, Folder), Truncated: false };
        },
      },
    });
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    holding = true;
    await at.go(at.runtime.dispatch(setAllExpanded, at.tree().$Id, true));
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, [], ["f0"]));
    holding = false;
    for (const release of held) release();
    await settled();
    await settled();
    expect(names.filter((name) => at.tree().Folders[name]?.Entries == null)).toEqual([]);
    expect(at.runtime.select(treeStatus, at.tree()).Pending).toBe(false);
    expect(opened(at.tree())).not.toContain("f0");
  });

  it("rereads the root after a workspace change, and other folders once they're on screen", async () => {
    const disk: IDisk = { "": ["src/", "docs/"], src: ["a.ts"], docs: ["b.md"] };
    const at = await withDisk(disk);
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, ["src", "docs"], []));
    at.asked.length = 0;
    disk.src = ["a.ts", "new.ts"];
    disk[""] = ["src/"];
    await at.go(at.runtime.dispatch(followWorkspace, at.sessionId()));
    expect(at.asked).toEqual([""]);
    expect(at.paths()).toEqual(["src", "src/a.ts"]);
    await at.go(at.runtime.dispatch(revalidateFolders, at.tree().$Id, ["src"]));
    await at.go(at.runtime.dispatch(revalidateFolders, at.tree().$Id, ["src"]));
    expect(at.asked).toEqual(["", "src"]);
    expect(at.paths()).toContain("src/new.ts");
  });

  it("reads a folder again when it's refreshed mid-read, and drops a read for a folder that went", async () => {
    const replies: Array<(entries: IFileEntry[]) => void> = [];
    const at = await withDisk(
      {},
      {
        commands: {
          listEntries: () =>
            new Promise((resolve) =>
              replies.push((Entries) => resolve({ Entries, Truncated: false })),
            ),
        },
      },
    );
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    await at.go(at.runtime.dispatch(refreshTree, at.tree().$Id));
    expect(replies).toHaveLength(1);
    replies[0]!([{ path: "src", kind: "directory" }]);
    await settled();
    expect(replies).toHaveLength(2);
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, ["src"], []));
    expect(replies).toHaveLength(3);
    replies[1]!([{ path: "a.ts", kind: "file" }]);
    await settled();
    replies[2]!([{ path: "src/late.ts", kind: "file" }]);
    await settled();
    expect(at.paths()).toEqual(["a.ts"]);
    expect(opened(at.tree())).toEqual([]);
  });

  it("keeps a failed folder's error until a retry lists it", async () => {
    const disk: IDisk = { "": ["src/"] };
    const at = await withDisk(disk);
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, ["src"], []));
    expect(at.runtime.select(treeStatus, at.tree())).toMatchObject({
      Error: "no src",
      Pending: false,
    });
    disk.src = ["a.ts"];
    await at.go(at.runtime.dispatch(retryFailedFolders, at.tree().$Id));
    expect(at.runtime.select(treeStatus, at.tree()).Error).toBeNull();
    expect(at.paths()).toEqual(["src", "src/a.ts"]);
  });

  it("shows a search's hits with the folders above them, and drops them with the search", async () => {
    const at = await withDisk(
      { "": ["a.ts"] },
      {
        commands: {
          searchEntries: () => ({
            Entries: [{ path: "x/y/hit.ts", kind: "file" }],
            Truncated: true,
          }),
        },
      },
    );
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    await at.go(at.runtime.dispatch(searchTree, at.tree().$Id, "hit"));
    expect(at.paths()).toEqual(["a.ts", "x", "x/y", "x/y/hit.ts"]);
    expect(at.tree().HitsTruncated).toBe(true);
    await at.go(at.runtime.dispatch(searchTree, at.tree().$Id, ""));
    expect(at.paths()).toEqual(["a.ts"]);
  });
});

describe("the folder browser's tabs", () => {
  const DISK: IDisk = { "": ["src/", "a.ts"], src: ["b.ts", "lib/"], "src/lib": ["c.ts", "d.ts"] };

  it("moves beside a file opened from it, which is revealed only when it came from elsewhere", async () => {
    const at = await withDisk(DISK);
    await at.go(at.runtime.dispatch(openFiles, at.sessionId()));
    const tree = at.tree().$Id;
    await at.go(at.runtime.dispatch(openTreeFile, at.sessionId(), "a.ts", false));
    expect(at.right().Surfaces.map(surfaceId)).toEqual(["file:a.ts"]);
    expect(at.right()).toMatchObject({ Explorer: true, Tree: { $Id: tree, Expanded: {} } });
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "src/lib/c.ts", null));
    expect(at.tree().$Id).toBe(tree);
    expect(opened(at.tree())).toEqual(["src", "src/lib"]);
    await at.go(at.runtime.dispatch(setFoldersExpanded, at.tree().$Id, [], ["src"]));
    await at.go(at.runtime.dispatch(followWorkspace, at.sessionId()));
    expect(opened(at.tree())).toEqual(["src/lib"]);
    await at.go(at.runtime.dispatch(toggleExplorer, at.sessionId()));
    expect(shownTree(at.right())).toBeNull();
  });

  it("leaves a linked file without the browser until it's asked for", async () => {
    const at = await withDisk(DISK);
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "src/b.ts", null));
    expect(at.right()).toMatchObject({ Explorer: false, Tree: null });
    expect(at.asked).toEqual([]);
  });

  it("shows a linked folder in the browser, and one outside the workspace as its own root", async () => {
    const at = await withDisk({ ...DISK, "/elsewhere": [] });
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "src/lib/", null));
    expect(shownTree(at.right())).toMatchObject({ Root: "/repo", Path: "src/lib" });
    expect(opened(at.tree())).toEqual(["src", "src/lib"]);
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "/elsewhere", null));
    expect(shownTree(at.right())).toMatchObject({ Root: "/elsewhere", Host: true, Path: null });
    expect(at.tree().Root).toBe("/elsewhere");
  });

  it("goes up from a file into a new tab, and between folders in the same one", async () => {
    const at = await withDisk(DISK);
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "src/lib/c.ts", null));
    const go = (from: string, path: string, keep: boolean) =>
      at.go(at.runtime.dispatch(navigateFolder, at.sessionId(), from, path, "src/lib/c.ts", keep));
    await go("file:src/lib/c.ts", "src/lib", true);
    expect(at.right().Surfaces.map(surfaceId)).toEqual(["file:src/lib/c.ts", "file:src/lib"]);
    expect(fileOf(at.right())).toMatchObject({ Trail: "src/lib/c.ts" });
    await go("file:src/lib", "", false);
    expect(at.right().Surfaces.map(surfaceId)).toEqual(["file:src/lib/c.ts", "files"]);
    expect(at.right().FrontId).toBe("files");
    await go("files", "src", false);
    expect(at.right().Surfaces.map(surfaceId)).toEqual(["file:src/lib/c.ts", "file:src"]);
  });

  it("comes back after a reload with its tab and what was open beside the file", async () => {
    const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
    const first = await withDisk(DISK, { stored });
    await first.go(first.runtime.dispatch(openFile, first.sessionId(), "a.ts", null));
    await first.go(first.runtime.dispatch(toggleExplorer, first.sessionId()));
    const second = await withDisk(DISK, { stored });
    await settled();
    expect(second.right()).toMatchObject({ FrontId: "file:a.ts", Explorer: true });
    expect(second.asked).toEqual([""]);
  });
});

describe("a link that names its file loosely", () => {
  const search = (found: Record<string, string[]>): IEffectStubs => ({
    fileKinds: ({ Paths }) => Paths.map(() => null),
    searchEntries: ({ Cwd }) => ({
      Entries: (found[Cwd] ?? []).map((path) => ({ path, kind: "file" as const })),
      Truncated: false,
    }),
  });
  const openLink = (at: Awaited<ReturnType<typeof withDisk>>, path: string) =>
    at.go(at.runtime.dispatch(openLinkedFile, at.sessionId(), path, path, 4));

  it("opens the workspace's file of that name, then another project's, then the path as written", async () => {
    const at = await withDisk(
      {},
      { commands: search({ "/repo": ["src/deep/own.ts"], "/two": ["lib/other.ts"] }) },
    );
    await openLink(at, "own.ts");
    expect(fileOf(at.right())).toMatchObject({
      Source: { Path: "src/deep/own.ts" },
      RevealLine: 4,
    });
    await openLink(at, "other.ts");
    expect(fileOf(at.right())).toMatchObject({ Source: { Path: "/two/lib/other.ts" } });
    await openLink(at, "nowhere.ts");
    expect(fileOf(at.right())).toMatchObject({ Source: { Path: "nowhere.ts" } });
  });

  it("gives a download the same file, by its full path", async () => {
    const at = await withDisk(
      {},
      { commands: search({ "/repo": ["src/deep/own.ts"], "/two": ["lib/other.ts"] }) },
    );
    const find = (name: string) =>
      at.runtime.dispatch(linkedFilePath, at.sessionId(), `/repo/${name}`, name, null);
    expect(await find("own.ts")).toBe("/repo/src/deep/own.ts");
    expect(await find("other.ts")).toBe("/two/lib/other.ts");
    expect(await find("nowhere.ts")).toBe("/repo/nowhere.ts");
  });

  it("opens a path that exists without searching", async () => {
    const at = await withDisk(
      {},
      {
        commands: {
          fileKinds: () => ["file"],
          searchEntries: () => {
            throw new Error("searched");
          },
        },
      },
    );
    await openLink(at, "src/a.ts");
    expect(fileOf(at.right())).toMatchObject({ Source: { Path: "src/a.ts" } });
  });

  it("looks in archived projects, then where a reply's agent and its subagents worked", async () => {
    const commands = search({ "/two": ["lib/other.ts"] });
    const asked: string[][] = [];
    const subagent = (id: string, worktreePath: string, createdAt: string) => ({
      ...thread(id),
      worktreePath,
      createdAt,
      lineage: {
        rootThreadId: THREAD_ID,
        parentThreadId: THREAD_ID,
        relationshipToParent: "subagent",
      },
    });
    const at = await withDisk(
      {},
      {
        archived: true,
        commands: {
          ...commands,
          agentFile: ({ Path, Folders }) => {
            asked.push(Folders);
            return Folders.includes(`/has/${Path}`) ? `/has/${Path}/found.ts` : null;
          },
          threadFamily: () => ({
            SnapshotSequence: 1,
            Threads: [
              subagent("early", "/has/delegated.ts", "2026-06-19T00:00:00.000Z"),
              subagent("late", "/late", "2026-06-21T00:00:00.000Z"),
            ] as never,
          }),
        },
      },
    );
    const items = [
      commandItem("item-1", null, 1, "cd /has/visited.ts && ls"),
      commandItem("item-2", null, 2, "cd /repo"),
      assistantItem("item-3", null, 3, "done"),
      commandItem("item-4", null, 4, "cd /after"),
    ];
    await at.sendThread(
      snapshotOf(
        { ...emptyProjection(), turnItems: items, visibleTurnItems: items.map(localRow) },
        2,
      ),
    );
    await settled();
    const openFrom = async (path: string, reply: IAgentReply | null) => {
      await at.go(at.runtime.dispatch(openLinkedFile, at.sessionId(), path, path, null, reply));
      const source = fileOf(at.right())?.Source;
      return source?.Kind === "workspace" ? source.Path : null;
    };
    const reply = { ThreadId: THREAD_ID, RowId: "item-3" };
    expect(await openFrom("other.ts", reply)).toBe("/two/lib/other.ts");
    expect(asked).toEqual([]);
    expect(await openFrom("visited.ts", reply)).toBe("/has/visited.ts/found.ts");
    expect(asked).toEqual([["/has/visited.ts"]]);
    expect(await openFrom("delegated.ts", reply)).toBe("/has/delegated.ts/found.ts");
    expect(asked.slice(1)).toEqual([["/has/visited.ts"], ["/has/delegated.ts"]]);
    expect(await openFrom("delegated.ts", null)).toBe("delegated.ts");
    expect(asked).toHaveLength(3);
  });

  it("gives way to what the person opened while it looked", async () => {
    let answer: (value: unknown) => void = () => {};
    const at = await withDisk(
      {},
      { commands: { fileKinds: () => new Promise((resolve) => (answer = resolve)) } },
    );
    const looking = at.runtime.dispatch(openLinkedFile, at.sessionId(), "own.ts", "own.ts", null);
    await at.go(at.runtime.dispatch(openFile, at.sessionId(), "picked.ts", null));
    answer(["directory"]);
    await at.go(looking);
    expect(fileOf(at.right())).toMatchObject({ Source: { Path: "picked.ts" } });
  });
});
