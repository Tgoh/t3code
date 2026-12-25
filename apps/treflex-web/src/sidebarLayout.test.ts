import { activeOrderKeyAt } from "@t3tools/client-runtime/state/thread-sort";
import { describe, expect, it } from "vite-plus/test";

import type { IInbox } from "./inbox";
import type { IPreferences } from "./Infrastructure/preferences";
import { layoutSidebar } from "./sidebarLayout";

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

const active = (threads: object[], inbox: IInbox) =>
  layoutSidebar({
    Threads: threads as never,
    Projects: { p: { id: "p", title: "P", workspaceRoot: "/p" } } as never,
    SelectedId: null,
    Now: Date.parse("2026-12-26T00:00:00.000Z"),
    Subagents: {},
    Preferences: preferences,
    ProjectSort: "manual",
    Inbox: inbox,
    Shelves: { WorkingOpen: true, SnoozedOpen: false, SettledOpen: false, SettledShown: 25 },
  }).Sections.Active.map((thread) => thread.id);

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
