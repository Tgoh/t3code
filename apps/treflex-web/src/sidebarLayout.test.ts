import { activeOrderKeyAt } from "@t3tools/client-runtime/state/thread-sort";
import { describe, expect, it } from "vite-plus/test";

import type { IInbox } from "./inbox";
import type { IPreferences } from "./Infrastructure/preferences";
import { type ISidebarInput, layoutSidebar, restorableProjects } from "./sidebarLayout";

const preferences: IPreferences = {
  GroupByProject: false,
  ClosedFolders: [],
  ToggledGroups: [],
  ProjectOrder: [],
  HiddenProjects: [],
  ProjectScope: [],
  HiddenNavigation: [],
  SidebarCollapsed: false,
  SidebarWidth: null,
  ExplorerWidth: null,
  PanelWidth: null,
  DetailsOpen: true,
  CompactionDismissed: [],
  AppearanceMode: "system",
  SeparateFonts: null,
  PanelAnimation: null,
  Usage: { Metric: "limits", Days: 30 },
  VoiceDestination: "server",
  RawAudio: null,
  CleanupGrant: null,
  DictationShortcut: null,
  ResizeImages: true,
  LightTimeline: false,
  RenderMarkdown: false,
  RenderMarkdownInDialog: true,
  RenderTable: true,
  RenderHtml: true,
  RenderMermaid: true,
  EditorLinkOpened: false,
  DiffScope: "branch",
  DiffTreeOpen: false,
  PullRequestTreeOpen: false,
  DiffTreeWidth: null,
  DiffHidesTests: false,
  FoldedLimits: {},
  LastScripts: {},
  LinkedPullRequestsSort: "updated",
  PressureDismissals: [],
  PullRequestComments: { Bots: false, Resolved: false },
  MergeMethod: "merge",
};

const row = (id: string, createdAt: string, extra: object = {}) => ({
  id,
  projectId: "p",
  createdAt,
  updatedAt: createdAt,
  title: id,
  status: "idle",
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  ...extra,
});

const layout = (threads: object[], input: Partial<ISidebarInput>) =>
  layoutSidebar({
    Threads: threads as never,
    Projects: { p: { id: "p", title: "P", workspaceRoot: "/p" } } as never,
    SelectedId: null,
    Now: Date.parse("2026-12-26T00:00:00.000Z"),
    Subagents: {},
    Preferences: preferences,
    ProjectSort: "manual",
    Inbox: { Entries: {}, Returns: {} },
    Held: null,
    Shelves: {
      WorkingOpen: true,
      SnoozedOpen: false,
      SettledOpen: false,
      SettledShown: 25,
      SettledFailed: false,
    },
    Older: null,
    Grouped: false,
    Boring: false,
    ...input,
  });

const active = (threads: object[], inbox: IInbox) =>
  layout(threads, { Inbox: inbox }).Sections.Active.map((thread) => thread.id);

it("offers to show a hidden project only when that brings something back", () => {
  const project = (id: string, archivedAt: string | null) => ({
    id,
    title: id,
    workspaceRoot: `/${id}`,
    archivedAt,
  });
  const at = "2026-12-20T00:00:00.000Z";
  const projects = {
    shown: project("shown", null),
    idle: project("idle", null),
    archived: project("archived", at),
    busy: project("busy", at),
  };
  const threads = [row("t", at, { projectId: "busy" })];
  const hidden = ["idle", "archived", "busy"];
  const offered = restorableProjects(projects as never, new Set(hidden), threads as never);
  expect(offered.map((held) => held.id)).toEqual(["busy", "idle"]);
  const folders = (ids: string[]) =>
    layout(threads, {
      Projects: projects as never,
      Preferences: { ...preferences, GroupByProject: true, HiddenProjects: ids },
    }).Folders.map((folder) => folder.ProjectId);
  const returned = hidden.filter((id) =>
    folders(hidden.filter((other) => other !== id)).includes(id),
  );
  expect(returned.toSorted()).toEqual(["busy", "idle"]);
});

describe("Active with the Working shelf on", () => {
  const dragged = row("old", "2026-12-20T00:00:00.000Z", {
    activeOrderKey: activeOrderKeyAt(Date.parse("2026-12-22T00:00:00.000Z")),
    activeOrderAt: "2026-12-22T00:00:00.000Z",
  });
  const newer = row("new", "2026-12-21T00:00:00.000Z");

  it("keeps the place another client dragged a thread to", () => {
    expect(active([newer, dragged], { Entries: {}, Returns: {} })).toEqual(["old", "new"]);
  });

  it("puts a thread that returned since the drag back at the top by its return", () => {
    const later = row("new", "2026-12-23T00:00:00.000Z");
    expect(active([later, dragged], { Entries: {}, Returns: {} })).toEqual(["new", "old"]);
  });
});

describe("the boring sidebar", () => {
  const AT = "2026-12-20T00:00:00.000Z";
  const project = (id: string, extra: object = {}) => ({
    id,
    title: id,
    workspaceRoot: `/${id}`,
    archivedAt: null,
    ...extra,
  });
  const Projects = {
    p: project("p"),
    empty: project("empty"),
    starred: project("starred", { pinnedAt: AT }),
    retired: project("retired", { pinnedAt: AT, archivedAt: AT }),
  } as never;
  const run = { status: "running", latestRunId: "r", activeRunId: "r" };
  const threads = [
    row("pin", AT, { pinnedAt: AT, pinOrderKey: "a" }),
    row("waiting", "2026-12-21T00:00:00.000Z"),
    row("working", AT, { ...run, latestUserAuthoredMessageAt: "2026-12-23T00:00:00.000Z" }),
    row("asked", AT, { latestUserAuthoredMessageAt: "2026-12-22T00:00:00.000Z" }),
  ];
  const boring = (own: Partial<IPreferences> = {}) => {
    const held = layout(threads, {
      Projects,
      Boring: true,
      Inbox: null,
      Preferences: { ...preferences, ...own },
    });
    return {
      Order: held.Order,
      Pinned: held.Sections.Pinned.map((thread) => thread.id),
      Working: held.Sections.Working,
      Folders: held.Folders.map((folder) => folder.ProjectId),
    };
  };

  it("lists pins on top, then each folder by the last send, whatever Group by project says", () => {
    const expected = {
      Order: ["pin", "working", "asked", "waiting"],
      Pinned: ["pin"],
      Working: [],
      Folders: ["starred", "p"],
    };
    expect(boring()).toEqual(expected);
    expect(boring({ GroupByProject: true })).toEqual(expected);
  });

  it("keeps an empty folder only for a project the filter names, or a pinned one", () => {
    expect(boring({ ProjectScope: ["empty"] }).Folders).toEqual(["empty"]);
  });
});

describe("the order inside a project folder", () => {
  const AT = "2026-12-20T00:00:00.000Z";
  const run = { status: "running", latestRunId: "r", activeRunId: "r" };
  const ended = { status: "completed", latestRunId: "r", activeRunId: null };
  const threads = [
    row("pinned-busy", AT, { ...run, pinnedAt: AT, pinOrderKey: "a" }),
    row("pinned-read", AT, { ...ended, pinnedAt: AT, pinOrderKey: "b" }),
    row("busy", AT, run),
    row("read", AT, ended),
    row("background", AT, {
      ...ended,
      pendingBackgroundTasks: [{ taskId: "b", kind: "command", awaited: true }],
    }),
    row("replied", AT, {
      ...ended,
      latestRunCompletedAt: AT,
      lastVisitedAt: "2026-12-19T00:00:00.000Z",
      pendingBackgroundTasks: [{ taskId: "b", kind: "subagent" }],
    }),
    row("asks", AT, { ...run, pendingRuntimeRequest: { id: "q", kind: "user_input" } }),
    row("failed", AT, { ...ended, status: "failed" }),
  ];
  const order = (input: Partial<ISidebarInput> = {}) =>
    layout(threads, { Preferences: { ...preferences, GroupByProject: true }, ...input }).Order;
  const entry = (Working: boolean) => ({
    Working,
    Deadline: null,
    ReturnAt: null,
    Placement: null,
    EndedAt: null,
    OrderedAt: null,
  });

  it("puts pins first whatever they do, then the user's turn, then the agent's", () => {
    expect(order()).toEqual([
      "pinned-busy",
      "pinned-read",
      "read",
      "replied",
      "asks",
      "failed",
      "busy",
      "background",
    ]);
  });

  it("keeps a thread that just stopped among the working ones through its grace", () => {
    const inbox = { Entries: { read: entry(true) }, Returns: {} };
    expect(order({ Inbox: inbox }).slice(2)).toEqual([
      "replied",
      "asks",
      "failed",
      "busy",
      "read",
      "background",
    ]);
  });

  it("changes nobody's group while the rows are held", () => {
    const Held = {
      read: true,
      busy: false,
      background: true,
      replied: true,
      asks: false,
      failed: false,
    };
    expect(order({ Held }).slice(2)).toEqual([
      "busy",
      "asks",
      "failed",
      "read",
      "background",
      "replied",
    ]);
  });
});
