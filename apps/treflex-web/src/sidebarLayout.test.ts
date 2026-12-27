import { activeOrderKeyAt } from "@t3tools/client-runtime/state/thread-sort";
import { describe, expect, it } from "vite-plus/test";

import type { IInbox } from "./inbox";
import type { IPreferences } from "./Infrastructure/preferences";
import { type ISidebarInput, layoutSidebar } from "./sidebarLayout";

const preferences: IPreferences = {
  GroupByProject: false,
  ClosedFolders: [],
  ProjectOrder: [],
  HiddenProjects: [],
  ProjectScope: [],
  SidebarCollapsed: false,
  SidebarWidth: null,
  DetailsOpen: true,
  CompactionDismissed: [],
  AppearanceMode: "system",
  Usage: { Metric: "limits", Days: 30 },
  VoiceDestination: "server",
  RenderMarkdown: false,
  DiffScope: "branch",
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
    Shelves: { WorkingOpen: true, SnoozedOpen: false, SettledOpen: false, SettledShown: 25 },
    ...input,
  });

const active = (threads: object[], inbox: IInbox) =>
  layout(threads, { Inbox: inbox }).Sections.Active.map((thread) => thread.id);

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
