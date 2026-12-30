import { describe, expect, it, vi } from "vite-plus/test";

import { readPreferences, writePreferences } from "./preferences";

function stubStorage(entries: Record<string, string>) {
  const held = new Map(Object.entries(entries));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  });
  return held;
}

describe("this device's preferences", () => {
  it("reads the keys and shapes earlier builds and stock wrote", () => {
    stubStorage({
      "reflex-web:group-by-project": "false",
      "reflex-web:closed-folders": '["p-1"]',
      "reflex-web:project-order": '["p-2","p-1",3]',
      "reflex-web:hidden-projects": '["p-3"]',
      "reflex-web:project-scope": '["p-2"]',
      "t3code.hiddenNavigationEntries": '["usage","issues"]',
      "reflex-web:sidebar-collapsed": "true",
      chat_thread_sidebar_width: "312",
      "t3code:preview-panel-width": "700",
      "t3code:sidebar:collapsed-groups": '["g-1",4]',
      "reflex-web:details-open": "false",
      "reflex-web:compaction-dismissed": '["env-1:claudeAgent",7]',
      "t3code:theme-appearance-mode": "dark",
      "t3code:usage-page-preferences:v1": '{"metric":"cost","windowDays":7}',
      "reflex-web:voice-destination": '"server"',
      "t3code:voice-raw-audio:v1": "false",
      "t3code:voice-cleanup-grant:v1": '"grant-1"',
      "reflex-web:dictation-shortcut": '"hold"',
      "t3code:typography-advanced": "true",
      "reflex-web:panel-animation-duration": "0",
      "t3code.resizeImageAttachments": "false",
      "reflex-web:light-timeline": "false",
      "t3code.renderMarkdown": "true",
      "t3code.renderMarkdownInDialog": "false",
      "t3code.renderTable": "false",
      "t3code.renderBrowserFile": "false",
      "t3code.renderMermaid": "false",
      "t3code:remote-open-hint-seen": "true",
      "reflex-web:diff-scope": '"latest-turn"',
      "t3code.diffFileTreeOpen": "true",
      "t3code:diff-file-tree-width": "240",
      "t3code.diffHideTestFiles": "true",
      "reflex-web:folded-limits": '{"a":true,"b":"yes"}',
      "t3code:last-invoked-script-by-project": '{"p-1":"dev","p-2":3}',
      "t3code.linkedPullRequestsSort": '"blocked"',
      "t3code:host-pressure-dismissals":
        '[{"environmentId":"env-1","kind":"disk","since":null,"until":7}]',
      "t3code:pull-request-comment-filter:v1": '{"bots":true,"resolved":false}',
    });
    expect(readPreferences()).toEqual({
      GroupByProject: false,
      ClosedFolders: ["p-1"],
      ToggledGroups: ["g-1"],
      ProjectOrder: ["p-2", "p-1"],
      HiddenProjects: ["p-3"],
      ProjectScope: ["p-2"],
      HiddenNavigation: ["usage", "issues"],
      SidebarCollapsed: true,
      SidebarWidth: 312,
      ExplorerWidth: null,
      PanelWidth: 700,
      DetailsOpen: false,
      CompactionDismissed: ["env-1:claudeAgent"],
      AppearanceMode: "dark",
      Usage: { Metric: "cost", Days: 7 },
      VoiceDestination: "server",
      RawAudio: false,
      CleanupGrant: "grant-1",
      DictationShortcut: "hold",
      SeparateFonts: true,
      PanelAnimation: 0,
      ResizeImages: false,
      LightTimeline: false,
      RenderMarkdown: true,
      RenderMarkdownInDialog: false,
      RenderTable: false,
      RenderHtml: false,
      RenderMermaid: false,
      EditorLinkOpened: true,
      DiffScope: "latest-turn",
      DiffTreeOpen: true,
      PullRequestTreeOpen: false,
      DiffTreeWidth: 240,
      DiffHidesTests: true,
      FoldedLimits: { a: true },
      LastScripts: { "p-1": "dev" },
      LinkedPullRequestsSort: "blocked",
      PressureDismissals: [{ environmentId: "env-1", kind: "disk", since: null, until: 7 }],
      PullRequestComments: { Bots: true, Resolved: false },
      MergeMethod: "merge",
    });
    vi.unstubAllGlobals();
  });

  it("falls back to the defaults for missing or unreadable values", () => {
    stubStorage({
      "reflex-web:closed-folders": "not json",
      "t3code:theme-appearance-mode": "sepia",
      chat_thread_sidebar_width: '"wide"',
      "reflex-web:panel-animation-duration": "5000",
    });
    expect(readPreferences()).toEqual({
      GroupByProject: true,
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
      Usage: { Metric: "limits", Days: 30 },
      VoiceDestination: null,
      RawAudio: null,
      CleanupGrant: null,
      DictationShortcut: null,
      SeparateFonts: null,
      PanelAnimation: null,
      ResizeImages: true,
      LightTimeline: true,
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
    });
    vi.unstubAllGlobals();
  });

  it("writes only the patched keys, in the same shapes", () => {
    const held = stubStorage({});
    writePreferences({
      HiddenProjects: ["p-1"],
      AppearanceMode: "light",
      Usage: { Metric: "tokens", Days: 90 },
      PullRequestComments: { Bots: false, Resolved: true },
    });
    expect(Object.fromEntries(held)).toEqual({
      "t3code:pull-request-comment-filter:v1": '{"bots":false,"resolved":true}',
      "reflex-web:hidden-projects": '["p-1"]',
      "t3code:theme-appearance-mode": "light",
      "t3code:usage-page-preferences:v1": '{"metric":"tokens","windowDays":90}',
    });
    expect(readPreferences()).toMatchObject({
      HiddenProjects: ["p-1"],
      AppearanceMode: "light",
      Usage: { Metric: "tokens", Days: 90 },
    });
    vi.unstubAllGlobals();
  });

  it("stores a dragged sidebar width as stock does, and a reset removes it", () => {
    const held = stubStorage({});
    writePreferences({ SidebarWidth: 300 });
    expect(held.get("chat_thread_sidebar_width")).toBe("300");
    writePreferences({ SidebarWidth: null });
    expect(held.has("chat_thread_sidebar_width")).toBe(false);
    expect(readPreferences().SidebarWidth).toBeNull();
    vi.unstubAllGlobals();
  });
});
