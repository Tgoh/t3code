import {
  type HostPressureDismissal,
  HostPressureDismissals,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import {
  LINKED_PULL_REQUEST_SORTS,
  type LinkedPullRequestSort,
} from "@t3tools/client-runtime/thread-pull-requests";
import {
  CloudSpeechModelId,
  CloudSpeechProvider,
  type PullRequestMergeMethod,
  type VoiceShortcutMode,
} from "@t3tools/contracts";
import { PanelAnimationDurationMs } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation } from "treflex";

import { type IAppearanceMode, isAppearanceMode } from "../colorScheme";
import type { IDiffDefaultScope } from "../Diff";
import type { ICommentFilter } from "../pullRequestConversation";
import { isMergeMethod } from "../pullRequestRules";
import { clockNow } from "../timestamps";

/** This device's choices. Each field keeps the localStorage key and value shape it always had. */
export interface IPreferences {
  GroupByProject: boolean;
  ClosedFolders: string[];
  /** The thread groups folded or unfolded by hand, as `toggleThreadGroupCollapse` keys them. */
  ToggledGroups: string[];
  ProjectOrder: string[];
  HiddenProjects: string[];
  ProjectScope: string[];
  /** The sidebar links turned off, by stock's names for them. */
  HiddenNavigation: string[];
  SidebarCollapsed: boolean;
  /** The dragged width in pixels, or null for the default. */
  SidebarWidth: number | null;
  /** The dragged width of the folder browser beside a file, or null for the default. */
  ExplorerWidth: number | null;
  /** The right panel's dragged width while every thread shares one, or null for the default. */
  PanelWidth: number | null;
  /** The details card is pinned beside the chat where it fits, in every thread. */
  DetailsOpen: boolean;
  /** `environment:instance` keys of providers whose resume compaction was answered "Don't ask again". */
  CompactionDismissed: string[];
  AppearanceMode: IAppearanceMode;
  /** The prompt, code and terminal have a font each rather than one between them; null until asked. */
  SeparateFonts: boolean | null;
  /** How long a panel slides for in milliseconds, or null for the default; 0 is no slide. */
  PanelAnimation: number | null;
  Usage: { Metric: string; Days: number };
  /** Where dictated audio goes: this client's server, a cloud service, nowhere, or not yet chosen. */
  VoiceDestination: IVoiceDestination;
  /** A recording is attached rather than transcribed where the model takes audio; null until asked. */
  RawAudio: boolean | null;
  /** Set while transcripts may go to a model for cleanup, to an id made when that was turned on. */
  CleanupGrant: string | null;
  /** How the dictation shortcut ends a recording; null until chosen, which toggles. */
  DictationShortcut: VoiceShortcutMode | null;
  /** An attached image is scaled to the longest edge every provider takes. */
  ResizeImages: boolean;
  /** Only the messages near the view are drawn, and a thread reopens where it was left. */
  LightTimeline: boolean;
  /** The Files preview shows a Markdown file rendered rather than as source. */
  RenderMarkdown: boolean;
  /** As `RenderMarkdown`, for the dialog a chat's file link opens. */
  RenderMarkdownInDialog: boolean;
  /** The Files preview shows a CSV or TSV file as a table rather than as source. */
  RenderTable: boolean;
  /** The Files preview shows an HTML file as a page rather than as source. */
  RenderHtml: boolean;
  /** The Files preview shows a Mermaid file as a diagram rather than as source. */
  RenderMermaid: boolean;
  /** An editor link was opened once, so the menus stop saying what one needs. */
  EditorLinkOpened: boolean;
  DiffScope: IDiffDefaultScope;
  /** The diff shows its files as a folder tree beside the changes. */
  DiffTreeOpen: boolean;
  /** A pull request's Code tab shows its files as a folder tree beside the changes. */
  PullRequestTreeOpen: boolean;
  /** The dragged width of either tree, or null for the default. */
  DiffTreeWidth: number | null;
  /** The diff leaves test files out. */
  DiffHidesTests: boolean;
  /** The details card's limit groups opened or folded by hand, by provider instance and group. */
  FoldedLimits: Record<string, boolean>;
  /** The script last run in each project, which its details row offers. */
  LastScripts: Record<string, string>;
  LinkedPullRequestsSort: LinkedPullRequestSort;
  /** The warnings about the server's machine that were dismissed, and until when. */
  PressureDismissals: HostPressureDismissal[];
  /** The kinds of comment a pull request's Summary shows besides people's open ones. */
  PullRequestComments: ICommentFilter;
  /** The merge method last picked in any pull request. */
  MergeMethod: PullRequestMergeMethod;
}

/** A service the server sends recordings to with a key it holds. */
export interface ICloudDestination {
  Provider: CloudSpeechProvider;
  /** The OpenRouter model; null for a service with just one. */
  Model: string | null;
  /** Made as this was picked: a recording goes only under the pick it was started with. */
  Grant: string;
}

export type IVoiceDestination = "server" | "off" | ICloudDestination | null;

interface IStoredPreferencesEffect extends Effect {
  $Type: "storedPreferences";
}

interface IStorePreferencesEffect extends Effect {
  $Type: "storePreferences";
  Patch: Partial<IPreferences>;
}

interface IStoredEditorEffect extends Effect {
  $Type: "storedEditor";
}

interface IStoreEditorEffect extends Effect {
  $Type: "storeEditor";
  Editor: string;
}

interface IClockNowEffect extends Effect {
  $Type: "clockNow";
}

export const storedPreferencesEffect = defineEffect<IStoredPreferencesEffect, IPreferences>(
  "storedPreferences",
  { settles: "sync" },
);
export const storePreferencesEffect = defineEffect<IStorePreferencesEffect, void>(
  "storePreferences",
);
export const storedEditorEffect = defineEffect<IStoredEditorEffect, string | null>("storedEditor", {
  settles: "sync",
});
export const storeEditorEffect = defineEffect<IStoreEditorEffect, void>("storeEditor");
export const clockNowEffect = defineEffect<IClockNowEffect, number>("clockNow", {
  settles: "sync",
});

// The keys that don't start with "reflex-web" must match stock's in apps/web, so a browser on stock's
// origin reads the same values.
export const APPEARANCE_MODE_KEY = "t3code:theme-appearance-mode";
const USAGE_KEY = "t3code:usage-page-preferences:v1";
const PULL_REQUEST_COMMENTS_KEY = "t3code:pull-request-comment-filter:v1";
const EDITOR_KEY = "t3code:last-editor";
const WIDTH_KEYS = {
  SidebarWidth: "chat_thread_sidebar_width",
  ExplorerWidth: "t3code.fileExplorerWidth",
  PanelWidth: "t3code:preview-panel-width",
  DiffTreeWidth: "t3code:diff-file-tree-width",
} as const;
// Named before the client became treflex; renaming them would drop every stored value.
const KEYS = {
  GroupByProject: "reflex-web:group-by-project",
  ClosedFolders: "reflex-web:closed-folders",
  ToggledGroups: "t3code:sidebar:collapsed-groups",
  ProjectOrder: "reflex-web:project-order",
  HiddenProjects: "reflex-web:hidden-projects",
  ProjectScope: "reflex-web:project-scope",
  HiddenNavigation: "t3code.hiddenNavigationEntries",
  SidebarCollapsed: "reflex-web:sidebar-collapsed",
  DetailsOpen: "reflex-web:details-open",
  VoiceDestination: "reflex-web:voice-destination",
  RawAudio: "t3code:voice-raw-audio:v1",
  CleanupGrant: "t3code:voice-cleanup-grant:v1",
  DictationShortcut: "reflex-web:dictation-shortcut",
  SeparateFonts: "t3code:typography-advanced",
  PanelAnimation: "reflex-web:panel-animation-duration",
  CompactionDismissed: "reflex-web:compaction-dismissed",
  ResizeImages: "t3code.resizeImageAttachments",
  LightTimeline: "reflex-web:light-timeline",
  RenderMarkdown: "t3code.renderMarkdown",
  RenderMarkdownInDialog: "t3code.renderMarkdownInDialog",
  RenderTable: "t3code.renderTable",
  RenderHtml: "t3code.renderBrowserFile",
  RenderMermaid: "t3code.renderMermaid",
  EditorLinkOpened: "t3code:remote-open-hint-seen",
  DiffScope: "reflex-web:diff-scope",
  DiffTreeOpen: "t3code.diffFileTreeOpen",
  PullRequestTreeOpen: "t3code.pullRequestFileTreeOpen",
  DiffHidesTests: "t3code.diffHideTestFiles",
  FoldedLimits: "reflex-web:folded-limits",
  LastScripts: "t3code:last-invoked-script-by-project",
  LinkedPullRequestsSort: "t3code.linkedPullRequestsSort",
  MergeMethod: "reflex-web:pull-request-merge-method",
  PressureDismissals: "t3code:host-pressure-dismissals",
} as const;

function readJson(key: string): unknown {
  try {
    const held = localStorage.getItem(key);
    return held === null ? undefined : JSON.parse(held);
  } catch {
    return undefined;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows and blocked storage just forget the choice; it still applies to this page.
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // As for write.
  }
}

const ids = (held: unknown): string[] =>
  Array.isArray(held) ? held.filter((id): id is string => typeof id === "string") : [];

const entriesOf = (held: unknown): [string, unknown][] =>
  Object.entries(held !== null && typeof held === "object" ? held : {});

const flags = (held: unknown): Record<string, boolean> =>
  Object.fromEntries(
    entriesOf(held).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"),
  );

const texts = (held: unknown): Record<string, string> =>
  Object.fromEntries(
    entriesOf(held).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );

export function storedAppearanceMode(): IAppearanceMode {
  try {
    const held = localStorage.getItem(APPEARANCE_MODE_KEY);
    return isAppearanceMode(held) ? held : "system";
  } catch {
    return "system";
  }
}

const storedWidth = (held: unknown): number | null =>
  typeof held === "number" && Number.isFinite(held) ? held : null;

const isCloudDestination = Schema.is(
  Schema.Struct({
    Provider: CloudSpeechProvider,
    Model: Schema.NullOr(CloudSpeechModelId),
    Grant: Schema.String,
  }),
);

const voiceDestination = (held: unknown): IVoiceDestination =>
  held === "server" || held === "off" || isCloudDestination(held) ? held : null;

/** What storage holds now, which another tab may have changed since this one read it. */
export const storedVoiceDestination = () => voiceDestination(readJson(KEYS.VoiceDestination));

/** What storage holds now, as for `storedVoiceDestination`. */
export const storedResizeImages = () => readJson(KEYS.ResizeImages) !== false;

const grant = (held: unknown): string | null => (typeof held === "string" ? held : null);

const shortcutMode = (held: unknown): VoiceShortcutMode | null =>
  held === "auto" || held === "hold" || held === "toggle" ? held : null;

const answered = (held: unknown): boolean | null => (typeof held === "boolean" ? held : null);

const isPanelAnimation = Schema.is(PanelAnimationDurationMs);

const diffScope = (held: unknown): IDiffDefaultScope =>
  held === "unstaged" || held === "latest-turn" ? held : "branch";

const linkedSort = (held: unknown): LinkedPullRequestSort =>
  LINKED_PULL_REQUEST_SORTS.find((sort) => sort === held) ?? "updated";

const mergeMethod = (held: unknown): PullRequestMergeMethod =>
  isMergeMethod(held) ? held : "merge";
const isDismissals = Schema.is(HostPressureDismissals);
const dismissals = (held: unknown): HostPressureDismissal[] =>
  isDismissals(held) ? [...held] : [];

export function readPreferences(): IPreferences {
  const usage = readJson(USAGE_KEY) as { metric?: unknown; windowDays?: unknown } | undefined;
  const comments = flags(readJson(PULL_REQUEST_COMMENTS_KEY));
  const panelAnimation = readJson(KEYS.PanelAnimation);
  return {
    GroupByProject: readJson(KEYS.GroupByProject) !== false,
    ClosedFolders: ids(readJson(KEYS.ClosedFolders)),
    ToggledGroups: ids(readJson(KEYS.ToggledGroups)),
    ProjectOrder: ids(readJson(KEYS.ProjectOrder)),
    HiddenProjects: ids(readJson(KEYS.HiddenProjects)),
    ProjectScope: ids(readJson(KEYS.ProjectScope)),
    HiddenNavigation: ids(readJson(KEYS.HiddenNavigation)),
    SidebarCollapsed: readJson(KEYS.SidebarCollapsed) === true,
    SidebarWidth: storedWidth(readJson(WIDTH_KEYS.SidebarWidth)),
    ExplorerWidth: storedWidth(readJson(WIDTH_KEYS.ExplorerWidth)),
    PanelWidth: storedWidth(readJson(WIDTH_KEYS.PanelWidth)),
    // Open by default, as DEFAULT_THREAD_PANEL_VISIBILITY in apps/web/src/rightPanelStore.ts.
    DetailsOpen: readJson(KEYS.DetailsOpen) !== false,
    CompactionDismissed: ids(readJson(KEYS.CompactionDismissed)),
    AppearanceMode: storedAppearanceMode(),
    Usage: {
      Metric: typeof usage?.metric === "string" ? usage.metric : "limits",
      Days: typeof usage?.windowDays === "number" ? usage.windowDays : 30,
    },
    VoiceDestination: storedVoiceDestination(),
    RawAudio: answered(readJson(KEYS.RawAudio)),
    CleanupGrant: grant(readJson(KEYS.CleanupGrant)),
    DictationShortcut: shortcutMode(readJson(KEYS.DictationShortcut)),
    SeparateFonts: answered(readJson(KEYS.SeparateFonts)),
    PanelAnimation: isPanelAnimation(panelAnimation) ? panelAnimation : null,
    ResizeImages: storedResizeImages(),
    LightTimeline: readJson(KEYS.LightTimeline) !== false,
    RenderMarkdown: readJson(KEYS.RenderMarkdown) === true,
    RenderMarkdownInDialog: readJson(KEYS.RenderMarkdownInDialog) !== false,
    RenderTable: readJson(KEYS.RenderTable) !== false,
    RenderHtml: readJson(KEYS.RenderHtml) !== false,
    RenderMermaid: readJson(KEYS.RenderMermaid) !== false,
    EditorLinkOpened: readJson(KEYS.EditorLinkOpened) === true,
    DiffScope: diffScope(readJson(KEYS.DiffScope)),
    DiffTreeOpen: readJson(KEYS.DiffTreeOpen) === true,
    PullRequestTreeOpen: readJson(KEYS.PullRequestTreeOpen) === true,
    DiffTreeWidth: storedWidth(readJson(WIDTH_KEYS.DiffTreeWidth)),
    DiffHidesTests: readJson(KEYS.DiffHidesTests) === true,
    FoldedLimits: flags(readJson(KEYS.FoldedLimits)),
    LastScripts: texts(readJson(KEYS.LastScripts)),
    LinkedPullRequestsSort: linkedSort(readJson(KEYS.LinkedPullRequestsSort)),
    PressureDismissals: dismissals(readJson(KEYS.PressureDismissals)),
    PullRequestComments: { Bots: comments.bots === true, Resolved: comments.resolved === true },
    MergeMethod: mergeMethod(readJson(KEYS.MergeMethod)),
  };
}

const isWidth = (field: keyof IPreferences): field is keyof typeof WIDTH_KEYS =>
  field in WIDTH_KEYS;

export function writePreferences(patch: Partial<IPreferences>) {
  for (const [field, value] of Object.entries(patch) as [keyof IPreferences, unknown][]) {
    if (field === "AppearanceMode") write(APPEARANCE_MODE_KEY, value as string);
    else if (field === "Usage") {
      const usage = value as IPreferences["Usage"];
      write(USAGE_KEY, JSON.stringify({ metric: usage.Metric, windowDays: usage.Days }));
    } else if (field === "PullRequestComments") {
      const { Bots, Resolved } = value as ICommentFilter;
      write(PULL_REQUEST_COMMENTS_KEY, JSON.stringify({ bots: Bots, resolved: Resolved }));
    } else if (isWidth(field)) {
      if (value === null) remove(WIDTH_KEYS[field]);
      else write(WIDTH_KEYS[field], JSON.stringify(value));
    } else write(KEYS[field], JSON.stringify(value));
  }
}

export const storedPreferencesImpl = implementation(storedPreferencesEffect, readPreferences);

export const storePreferencesImpl = implementation(storePreferencesEffect, (effect) =>
  writePreferences(effect.Patch),
);

export const storedEditorImpl = implementation(storedEditorEffect, () => {
  const held = readJson(EDITOR_KEY);
  return typeof held === "string" ? held : null;
});

export const storeEditorImpl = implementation(storeEditorEffect, (effect) =>
  write(EDITOR_KEY, JSON.stringify(effect.Editor)),
);

export const clockNowImpl = implementation(clockNowEffect, clockNow);
