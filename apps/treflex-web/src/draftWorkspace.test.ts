import { describe, expect, it } from "vite-plus/test";

import {
  baseLabel,
  defaultBase,
  fileModeOf,
  getDefaultDraftWorkspace,
  type IDraftWorkspace,
  type IResolvedWorkspace,
  type IWorkspaceContext,
  liveBranch,
  planWorktree,
  previousWorktree,
  resolveWorkspace,
  startedWorkspaceLabel,
} from "./draftWorkspace";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { WIRE_SETTINGS } from "./testing/server";

const context = (
  settings: Record<string, unknown> = {},
  project: Record<string, unknown> = {},
  config: Record<string, unknown> = {},
): IWorkspaceContext =>
  ({
    Config: { settings: { ...WIRE_SETTINGS, ...settings }, ...config },
    Project: { id: "project-1", title: "One", workspaceRoot: "/code/one", ...project },
    HasThreads: false,
  }) as unknown as IWorkspaceContext;

const held = (fields: Partial<IDraftWorkspace> = {}): IDraftWorkspace => ({
  ...getDefaultDraftWorkspace(),
  Head: { IsRepo: true, RefName: "main" },
  ...fields,
});

const WORKTREES = { defaultThreadEnvMode: "worktree" };

describe("where a new thread runs", () => {
  it("follows the settings until the person picks", () => {
    expect(resolveWorkspace(held(), context(WORKTREES)).Mode).toBe("worktree");
    expect(resolveWorkspace(held({ Mode: "local" }), context(WORKTREES)).Mode).toBe("local");
    expect(resolveWorkspace(held(), context({ defaultThreadEnvMode: "local" })).Mode).toBe("local");
  });

  it("takes the project file's default only where no setting gives one", () => {
    const file = held({ FileMode: "worktree" });
    expect(resolveWorkspace(file, context()).Mode).toBe("worktree");
    expect(resolveWorkspace(file, context({ defaultThreadEnvMode: "local" })).Mode).toBe("local");
    expect(resolveWorkspace(held(), context()).AwaitsFile).toBe(true);
    expect(resolveWorkspace(held({ FileMode: "none" }), context()).AwaitsFile).toBe(false);
    expect(resolveWorkspace(held(), context(WORKTREES)).AwaitsFile).toBe(false);
  });

  it("starts a project just made in the new projects folder in its own checkout", () => {
    const made = context(WORKTREES, {}, { newProjectsRoot: "/code" });
    expect(resolveWorkspace(held(), made).Mode).toBe("local");
    expect(resolveWorkspace(held(), { ...made, HasThreads: true }).Mode).toBe("worktree");
  });

  it("offers no worktree without a repository to make one from", () => {
    const plain = held({ Mode: "worktree", Head: { IsRepo: false, RefName: null } });
    expect(resolveWorkspace(plain, context())).toMatchObject({ Mode: "local", OffersModes: false });
    const tracking = context({}, { trackedFolders: [{ path: "/code/two" }] });
    for (const TracksGit of [null, true]) {
      expect(resolveWorkspace({ ...plain, TracksGit }, tracking)).toMatchObject({
        Mode: "worktree",
        OffersModes: true,
      });
    }
    expect(resolveWorkspace({ ...plain, TracksGit: false }, tracking)).toMatchObject({
      Mode: "local",
      OffersModes: false,
    });
  });

  it("keeps git away from a thread with no project", () => {
    const scratch = context(WORKTREES, {}, { scratchWorkspaceRoot: "/code/one" });
    expect(resolveWorkspace(held({ Mode: "worktree" }), scratch)).toMatchObject({
      Mode: "local",
      OffersModes: false,
      IsScratch: true,
      AwaitsFile: false,
    });
  });

  it("runs in a picked worktree as it is, with no base to select", () => {
    const picked = held({ Mode: "worktree", WorktreePath: "/trees/a", Branch: "a" });
    const shown = resolveWorkspace(picked, context({ newWorktreesStartFromOrigin: true }));
    expect(shown).toMatchObject({ Mode: "local", SelectsBase: false, FromOrigin: false });
    expect(planWorktree(shown, picked.Head, "/code/one")).toBeNull();
  });
});

describe("the worktree a send asks for", () => {
  const shown = (fields: Partial<IDraftWorkspace>) =>
    resolveWorkspace(
      held({ Mode: "worktree", ...fields }),
      context({ newWorktreesStartFromOrigin: true }),
    );

  it("starts from the picked base, which a repository must have", () => {
    const repo = { IsRepo: true, RefName: null };
    expect(planWorktree(shown({ Branch: "main" }), repo, "/code/one")).toEqual({
      ProjectCwd: "/code/one",
      BaseBranch: "main",
      FromOrigin: true,
    });
    expect(planWorktree(shown({ Branch: null }), repo, "/code/one")).toBe("missingBase");
  });

  it("leaves the base to the server while the checkout is unread", () => {
    expect(planWorktree(shown({ Branch: null }), null, "/code/one")).toMatchObject({
      BaseBranch: null,
    });
  });
});

describe("a draft's branch", () => {
  it("follows the checkout, but not onto a detached HEAD or a placeholder branch", () => {
    expect(liveBranch(null, "main")).toBe("main");
    expect(liveBranch("main", "feature")).toBe("feature");
    expect(liveBranch("main", null)).toBe("main");
    expect(liveBranch("feature", "t3code/1a2b3c4d")).toBe("feature");
  });

  it("starts a worktree from the default branch, else the one checked out", () => {
    const ref = (Name: string, IsDefault: boolean, Current: boolean) => ({
      Name,
      IsDefault,
      Current,
      IsRemote: false,
      WorktreePath: null,
    });
    expect(defaultBase([ref("a", false, true), ref("main", true, false)])?.Name).toBe("main");
    expect(defaultBase([ref("a", false, true), ref("b", false, false)])?.Name).toBe("a");
    expect(defaultBase([])).toBeNull();
  });

  it("says a worktree starts from the remote only for a local base", () => {
    const label = (FromOrigin: boolean, Name: string, IsRemote: boolean | null) =>
      baseLabel({ Branch: "main", FromOrigin } as IResolvedWorkspace, { Name, IsRemote });
    expect(label(true, "main", false)).toBe("From main (remote)");
    expect(label(false, "main", false)).toBe("From main");
    expect(label(true, "main", true)).toBe("From main");
    expect(label(true, "main", null)).toBe("From main");
    expect(label(true, "other", false)).toBe("From main");
    expect(baseLabel({ Branch: null, FromOrigin: true } as IResolvedWorkspace, null)).toBe(
      "Select ref",
    );
  });
});

it("offers the worktree used last, but not an archived thread's or the one picked", () => {
  const thread = (path: string | null, day: number, archivedAt: string | null = null) =>
    ({
      branch: path,
      worktreePath: path,
      updatedAt: `2026-01-0${day}T00:00:00.000Z`,
      archivedAt,
    }) as unknown as IWireThreadShell;
  const threads = [
    thread("/trees/a", 1),
    thread("/trees/b", 2),
    thread("/trees/c", 3, "2026-01-04T00:00:00.000Z"),
    thread(null, 4),
  ];
  expect(previousWorktree(threads, null)?.WorktreePath).toBe("/trees/b");
  expect(previousWorktree(threads, "/trees/b")?.WorktreePath).toBe("/trees/a");
  expect(previousWorktree([], null)).toBeNull();
});

it("reads the default from a project file, and none from one it can't parse", () => {
  expect(fileModeOf('{ "defaultThreadEnvMode": "worktree" }')).toBe("worktree");
  expect(fileModeOf("{}")).toBe("none");
  expect(fileModeOf("{ nope")).toBe("none");
});

it("names a started thread's worktree by its folder on either kind of path", () => {
  expect(startedWorkspaceLabel(null)).toBe("Local checkout");
  expect(startedWorkspaceLabel("G:\\trees\\fix-it\\")).toBe("fix-it");
  expect(startedWorkspaceLabel("/trees/fix-it")).toBe("fix-it");
});
