import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { hasToolsSettings } from "@t3tools/client-runtime/tools-settings";
import {
  BROWSER_CUSTOM_SEARCH_URL_MAX_LENGTH,
  type BrowserLinkTarget,
  type BrowserSearchEngine,
  DEFAULT_BROWSER_SEARCH_ENGINE,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT,
  globalIdleCompaction,
  IDLE_COMPACTION_MODES,
  idleCompactionPatch,
  MAX_APPEARANCE_CONTRAST,
  MAX_GLASS_OPACITY,
  MAX_WORKFLOW_SKIPPED_RUNS_KEPT,
  MIN_APPEARANCE_CONTRAST,
  MIN_GLASS_OPACITY,
  readsIdleCompactionModes,
  type ServerSettings,
  type WorktreeCleanupRules,
} from "@t3tools/contracts";
import {
  MAX_PANEL_ANIMATION_DURATION_MS,
  MIN_PANEL_ANIMATION_DURATION_MS,
} from "@t3tools/contracts/settings";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { isValidSearchUrlTemplate } from "@t3tools/shared/preview";
import { resolveProjectSettings, resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import * as Equal from "effect/Equal";

import { type IStage, STAGE_LABELS } from "./environmentIdentity";
import type { IPreferences } from "./Infrastructure/preferences";
import type {
  IWireClientSettings,
  IWireServerConfig,
  IWireServerSettings,
  IWireSettingsPatch,
} from "./Infrastructure/settings";
import type { IModelSettingKey } from "./modelSettings";
import { NAVIGATION_ENTRIES, showNavigation, shownNavigation } from "./navigationEntries";

// Follows the nav in apps/web/src/components/settings/settingsSearch.ts and SettingsSidebarNav.tsx.
export const SETTINGS_NAV = [
  {
    Group: null,
    Pages: [
      { Id: "general", Label: "General", Icon: "Settings2", Built: true },
      { Id: "appearance", Label: "Appearance", Icon: "Palette", Built: true },
      { Id: "chat", Label: "Chat", Icon: "MessageSquareText", Built: true },
      { Id: "diffs", Label: "Diffs & pull requests", Icon: "FileDiff", Built: true },
      { Id: "keybindings", Label: "Keybindings", Icon: "Keyboard", Built: true },
      { Id: "voice", Label: "Voice", Icon: "Mic", Built: true },
      { Id: "snap-shot", Label: "SnapShots", Icon: "Camera", Built: false },
    ],
  },
  {
    Group: "Agents",
    Pages: [
      { Id: "providers", Label: "Providers", Icon: "Bot", Built: true },
      { Id: "tools", Label: "Tools", Icon: "Plug", Built: true },
      { Id: "threads", Label: "Threads", Icon: "MessagesSquare", Built: true },
      { Id: "browser", Label: "Browser", Icon: "Globe", Built: true },
      { Id: "devices", Label: "Devices", Icon: "Smartphone", Built: true },
      { Id: "scheduled-tasks", Label: "Scheduled tasks", Icon: "CalendarClock", Built: true },
    ],
  },
  {
    Group: "Code",
    Pages: [
      { Id: "projects", Label: "Projects", Icon: "PanelsTopLeft", Built: true },
      { Id: "source-control", Label: "Source control & issues", Icon: "GitBranch", Built: true },
      { Id: "worktrees", Label: "Worktrees", Icon: "FolderTree", Built: true },
    ],
  },
  {
    Group: "Connections",
    Pages: [
      { Id: "connections", Label: "Environments", Icon: "Server", Built: false },
      { Id: "access", Label: "Sharing & access", Icon: "ShieldCheck", Built: true },
      { Id: "secrets", Label: "Secrets", Icon: "KeyRound", Built: true },
    ],
  },
  {
    Group: null,
    Pages: [
      { Id: "maintenance", Label: "Maintenance", Icon: "Wrench", Built: true },
      { Id: "labs", Label: "Labs", Icon: "FlaskConical", Built: true },
      { Id: "about", Label: "About", Icon: "Info", Built: true },
      { Id: "archived", Label: "Archive", Icon: "Archive", Built: true },
    ],
  },
] as const;

// Pages the nav leaves out, each opened from its parent.
const DETAIL_PAGES = [
  {
    Id: "diagnostics",
    Label: "Diagnostics",
    Icon: "Activity",
    Built: true,
    Parent: "maintenance",
  },
  {
    Id: "open-source-licenses",
    Label: "Open source licenses",
    Icon: "Info",
    Built: true,
    Parent: "about",
  },
] as const;

type ISettingsNavPage = (typeof SETTINGS_NAV)[number]["Pages"][number];
export type ISettingsPage = ISettingsNavPage | (typeof DETAIL_PAGES)[number];
export type ISettingsPageId = ISettingsPage["Id"];
export const DEFAULT_SETTINGS_PAGE: ISettingsPageId = "general";

const PAGES: readonly ISettingsPage[] = [
  ...SETTINGS_NAV.flatMap((group): readonly ISettingsNavPage[] => group.Pages),
  ...DETAIL_PAGES,
];

export const settingsPageOf = (id: string): ISettingsPage | null =>
  PAGES.find((page) => page.Id === id) ?? null;

/**
 * Whether the nav and search offer a page: Secrets only where the server has secret providers, and
 * Tools only where it has MCP servers to manage or the MCP gateway on.
 */
export function offersPage(id: ISettingsPageId, config: IWireServerConfig | null): boolean {
  if (id === "secrets") return config?.featureFlags?.secretProviders === true;
  if (id === "tools")
    return config != null && hasToolsSettings(config.settings as unknown as ServerSettings);
  return true;
}

/** The nav entry to highlight for a page. */
export const settingsNavId = (id: string): string =>
  DETAIL_PAGES.find((page) => page.Id === id)?.Parent ?? id;

export const builtSettingsPage = (id: string | null): ISettingsPageId =>
  id !== null && settingsPageOf(id)?.Built === true
    ? (id as ISettingsPageId)
    : DEFAULT_SETTINGS_PAGE;

export type ISettingValue = string | boolean | number;

export interface ISettingOption {
  Value: string;
  Label: string;
  /** Shown for the choice once it's made, where that differs from its label in the list. */
  Chosen?: string;
  /** Background classes for the dots beside the choice once it's made. */
  Dots?: readonly string[];
  Disabled?: (held: ISettingsHeld) => boolean;
}

export interface ISelectControl {
  Kind: "select";
  Options: readonly ISettingOption[] | ((held: ISettingsHeld) => readonly ISettingOption[]);
}

export type ISettingControl =
  | { Kind: "switch" }
  | ISelectControl
  | { Kind: "text"; Placeholder: string; Folder?: true }
  | { Kind: "textarea"; Placeholder: string }
  | { Kind: "number"; Min: number; Max: number }
  | {
      Kind: "slider";
      Min: number;
      Max: number;
      Step: number;
      Unit: string;
      /** The slider's accessible name, where it isn't the row's title. */
      Label?: string;
      PanelPreview?: true;
    }
  /** A switch with an age in days while it's on; the value is the age, or `RETENTION_OFF`. */
  | { Kind: "days"; Min: number }
  /** A picker that reads and saves the setting itself; the row's own value is only for its reset. */
  | { Kind: "model"; Key: IModelSettingKey }
  /** A menu that turns each sidebar link on or off; the row's own value is whether all are on. */
  | { Kind: "navigation" };

export type IServerCapabilities = IWireServerConfig["environment"]["capabilities"];
export type ICapability = keyof IServerCapabilities;

export interface ISettingsHeld {
  Server: IWireServerSettings | null;
  Client: IWireClientSettings;
  /** Null until the server's config arrives. */
  Capabilities: IServerCapabilities | null;
  Stage: IStage;
  /** Whether the painted theme has colors for the stage's artwork. */
  ThemeShowsArt: boolean;
  Preferences: IPreferences;
}

export type ISettingWrite =
  | { Store: "server"; Patch: IWireSettingsPatch }
  | { Store: "device"; Patch: Partial<IPreferences> }
  | { Store: "client"; Patch: Partial<IWireClientSettings> };

export interface ISettingRow {
  Id: string;
  Title: string;
  /** Takes links as `[text](target)`, where the target is a web address or a settings page's id. */
  Description: string | ((held: ISettingsHeld) => string);
  Control: ISettingControl;
  /** False where stock reads the setting but this client doesn't act on it yet. */
  Applied: boolean;
  Read: (held: ISettingsHeld) => ISettingValue | null;
  Write: (value: ISettingValue, held: ISettingsHeld) => ISettingWrite;
  Visible?: (held: ISettingsHeld) => boolean;
  Disabled?: (held: ISettingsHeld) => boolean;
  /** Where set, the row offers a reset while its value differs. */
  Default?: ISettingValue;
  /** For a reset that isn't a write of `Default`: the write, or null when there's nothing to reset. */
  Reset?: (held: ISettingsHeld) => ISettingWrite | null;
  /** The row shows only on a server that has it. */
  Capability?: ICapability;
  /** Shown inset, as part of the row above. */
  Nested?: true;
  /** The row a search goes to instead, for one that isn't always on the page. */
  SearchId?: string;
  /** What a search result calls the row, where its title needs the page around it. */
  SearchTitle?: string;
  /** A text box under the row's control, which belongs to one of its choices. */
  Below?: {
    Label: string;
    Placeholder: string;
    /** Null while the box doesn't apply. */
    Read: (held: ISettingsHeld) => string | null;
    Write: (text: string) => ISettingWrite;
  };
}

export interface ISettingsSection {
  Title: string;
  /** Shown above the rows, for what someone should know before changing any of them. */
  Notice?: (held: ISettingsHeld) => string;
  Rows: ISettingRow[];
  /** Folded away under Advanced at the section's end. */
  Advanced?: ISettingRow[];
  /** What the section needs of the server, and what it says in place of its rows without it. */
  Requires?: { Capability: ICapability; Otherwise: string };
}

const has = (held: ISettingsHeld, capability: ICapability | undefined) =>
  capability === undefined || held.Capabilities?.[capability] === true;

export const shownRows = (rows: ISettingRow[] | undefined, held: ISettingsHeld): ISettingRow[] =>
  (rows ?? []).filter((row) => has(held, row.Capability) && (row.Visible?.(held) ?? true));

/** What to show instead of a section's rows, or null when the server supports them. */
export const unsupportedNote = (section: ISettingsSection, held: ISettingsHeld): string | null =>
  section.Requires === undefined ||
  held.Capabilities === null ||
  has(held, section.Requires.Capability)
    ? null
    : section.Requires.Otherwise;

/** The write that puts a row back to its default, or null where it's already there. */
export function rowReset(row: ISettingRow, held: ISettingsHeld): ISettingWrite | null {
  if (row.Reset !== undefined) return row.Reset(held);
  const value = row.Read(held);
  return row.Default === undefined || value === null || value === row.Default
    ? null
    : row.Write(row.Default, held);
}

export const sectionRows = (section: ISettingsSection): ISettingRow[] => [
  ...section.Rows,
  ...(section.Advanced ?? []),
];

export interface IDescriptionPart {
  Text: string;
  Link: string | null;
}

/** Splits a description at its `[text](target)` links. */
export function descriptionParts(description: string): IDescriptionPart[] {
  const parts: IDescriptionPart[] = [];
  let end = 0;
  for (const match of description.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    if (match.index > end) parts.push({ Text: description.slice(end, match.index), Link: null });
    parts.push({ Text: match[1]!, Link: match[2]! });
    end = match.index + match[0].length;
  }
  if (end < description.length) parts.push({ Text: description.slice(end), Link: null });
  return parts;
}

type IClientKey = keyof IWireClientSettings;
type IServerKey = keyof IWireServerSettings & keyof IWireSettingsPatch;

export const rowDescription = (row: ISettingRow, held: ISettingsHeld): string => {
  const describe = row.Description;
  return typeof describe === "string" ? describe : describe(held);
};

export const selectOptions = (
  control: ISelectControl,
  held: ISettingsHeld,
): readonly ISettingOption[] =>
  typeof control.Options === "function" ? control.Options(held) : control.Options;

const MODIFIER_LABEL = isMacPlatform(typeof navigator === "undefined" ? "" : navigator.platform)
  ? "⌘"
  : "Ctrl";

const options = (entries: Record<string, string>) =>
  Object.entries(entries).map(([Value, Label]) => ({ Value, Label }));

function clientRow(
  key: IClientKey,
  row: Omit<ISettingRow, "Read" | "Write" | "Applied"> & { Applied?: boolean },
): ISettingRow {
  return {
    Applied: false,
    ...row,
    Read: (held) => (held.Client[key] as ISettingValue | undefined) ?? null,
    Write: (value) => ({ Store: "client", Patch: { [key]: value } }),
  };
}

function serverRow(
  key: IServerKey,
  row: Omit<ISettingRow, "Read" | "Write" | "Applied"> & { Applied?: boolean },
  nullValue?: string,
): ISettingRow {
  return {
    Applied: true,
    ...row,
    Read: (held) => {
      if (held.Server === null) return null;
      const value = held.Server[key] as ISettingValue | null | undefined;
      return value === null || value === undefined ? (nullValue ?? null) : value;
    },
    Write: (value) => ({
      Store: "server",
      Patch: {
        [key]:
          nullValue !== undefined && value === nullValue
            ? null
            : typeof value === "string"
              ? value.trim()
              : value,
      },
    }),
  };
}

const switchControl = { Kind: "switch" } as const;

// Follows GeneralSettingsPanel in apps/web/src/components/settings/SettingsPanels.tsx.
const GENERAL: ISettingsSection[] = [
  {
    Title: "Notifications",
    Rows: [
      clientRow("notificationMode", {
        Id: "notificationMode",
        Title: "Thread notifications",
        Description:
          "System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while T3 Code is open.",
        Control: {
          Kind: "select",
          Options: options({
            off: "Off",
            notifications: "Notifications only",
            sound: "Sound only",
            "notifications-and-sound": "Notifications with sound",
          }),
        },
        Applied: true,
      }),
      clientRow("notificationsOnlyWhenNeeded", {
        Id: "notificationsOnlyWhenNeeded",
        Title: "Only when a thread needs you",
        Description: "Approvals, questions and failures. Finished turns stay quiet.",
        Control: switchControl,
        Applied: true,
        Disabled: (held) => held.Client.notificationMode === "off",
      }),
      clientRow("inAppNotificationsEnabled", {
        Id: "inAppNotificationsEnabled",
        Title: "In-app notifications",
        Description:
          "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Sidebar",
    Rows: [
      {
        Id: "navigationEntries",
        Title: "Navigation entries",
        Description:
          "Choose which links appear in the sidebar. Settings always stays visible. Saved on this device.",
        Control: { Kind: "navigation" },
        Applied: true,
        Default: true,
        Read: ({ Preferences }) =>
          shownNavigation(Preferences.HiddenNavigation).length === NAVIGATION_ENTRIES.length,
        Write: (value, { Preferences }) => ({
          Store: "device",
          Patch: {
            HiddenNavigation: showNavigation(
              Preferences.HiddenNavigation,
              NAVIGATION_ENTRIES.map(({ Id }) => Id),
              value === true,
            ),
          },
        }),
      },
      {
        Id: "sidebarProjectGroupingMode",
        Title: "Project grouping",
        Description: "Combine matching repositories across environments.",
        Control: switchControl,
        Applied: false,
        Read: (held) => held.Client.sidebarProjectGroupingMode !== "separate",
        // Stock restores the last enabled mode it remembers; "repository" is its default.
        Write: (value) => ({
          Store: "client",
          Patch: { sidebarProjectGroupingMode: value === true ? "repository" : "separate" },
        }),
      },
      clientRow("sidebarProjectSortOrder", {
        Id: "sidebarProjectSortOrder",
        Title: "Project order",
        Description: "Order of projects in the sidebar project picker and command palette.",
        Control: {
          Kind: "select",
          Options: options({
            updated_at: "Last user message",
            created_at: "Created at",
            manual: "Manual",
          }),
        },
        Applied: true,
      }),
      clientRow("sidebarWorkingShelfEnabled", {
        Id: "sidebarWorkingShelfEnabled",
        Title: "Working section",
        Description:
          "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you. The boring sidebar in Labs has no Working section.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Confirmations",
    Rows: [
      clientRow("confirmThreadUnpin", {
        Id: "confirmThreadUnpin",
        Title: "Unpin confirmation",
        Description: "Ask before unpinning a thread from the pinned section.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("confirmThreadArchive", {
        Id: "confirmThreadArchive",
        Title: "Archive confirmation",
        Description:
          "Require a second click on the inline archive action before a thread is archived.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("confirmThreadDelete", {
        Id: "confirmThreadDelete",
        Title: "Delete confirmation",
        Description: "Ask before deleting a thread and its chat history.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("confirmTerminalClose", {
        Id: "confirmTerminalClose",
        Title: "Terminal close confirmation",
        Description: "Ask before closing terminals and stopping their running processes.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Display",
    Rows: [
      clientRow("usageLimitsShowUsed", {
        Id: "usageLimitsShowUsed",
        Title: "Show usage consumed",
        Description:
          "Fill usage limit bars from 0% to 100% used instead of draining the remaining allowance.",
        Control: switchControl,
        Applied: true,
        Default: DEFAULT_CLIENT_SETTINGS.usageLimitsShowUsed,
      }),
      clientRow("timestampFormat", {
        Id: "timestampFormat",
        Title: "Time format",
        Description: "System default follows your browser or OS clock preference.",
        Control: {
          Kind: "select",
          Options: options({
            locale: "System default",
            "12-hour": "12-hour",
            "24-hour": "24-hour",
          }),
        },
        Applied: true,
      }),
    ],
  },
];

export const SEPARATE_FONTS_ID = "separateFonts";
export const PROMPT_FONT_ID = "fontFamilyComposer";
export const TERMINAL_FONT_ID = "fontFamilyTerminal";

/** `--panel-animation-duration` in styles.css must match. */
export const DEFAULT_PANEL_ANIMATION_MS = 200;

// Follows AppearanceSettingsPanel.tsx; the color scheme and the fonts have controls of their own.
const APPEARANCE: ISettingsSection[] = [
  {
    Title: "Interface",
    Rows: [
      clientRow("appearanceContrast", {
        Id: "appearanceContrast",
        Title: "Contrast",
        Description: "Adjust the contrast of colors and borders across the interface.",
        Control: {
          Kind: "slider",
          Min: MIN_APPEARANCE_CONTRAST,
          Max: MAX_APPEARANCE_CONTRAST,
          Step: 5,
          Unit: "%",
        },
        Default: DEFAULT_CLIENT_SETTINGS.appearanceContrast,
        Applied: true,
      }),
      clientRow("glassOpacity", {
        Id: "glassOpacity",
        Title: "Glass opacity",
        Description: "Higher values make menus, dialogs, and the composer more solid.",
        Control: {
          Kind: "slider",
          Min: MIN_GLASS_OPACITY,
          Max: MAX_GLASS_OPACITY,
          Step: 5,
          Unit: "%",
        },
        Default: DEFAULT_CLIENT_SETTINGS.glassOpacity,
        Applied: true,
      }),
      clientRow("sharedPanelWidth", {
        Id: "sharedPanelWidth",
        Title: "Shared panel width",
        Description:
          "Use one right panel width in every thread. When off, each thread keeps its own width.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("chatWidth", {
        Id: "chatWidth",
        Title: "Chat width",
        Description: "Set how wide messages and the composer can grow on large screens.",
        Control: {
          Kind: "select",
          Options: options({ comfortable: "Comfortable", wide: "Wide", full: "Full" }),
        },
        Applied: true,
      }),
      clientRow("htmlPreviewWidth", {
        Id: "htmlPreviewWidth",
        Title: "HTML preview width",
        Description:
          "Let HTML previews in a chat grow wider than its messages, which stay centered.",
        Control: {
          Kind: "select",
          Options: options({ chat: "Match chat", wide: "Wide", full: "Full" }),
        },
        Applied: true,
      }),
      clientRow("effortDisplay", {
        Id: "effortDisplay",
        Title: "Effort display",
        Description: "Show reasoning effort in the composer as its name, such as High, or as bars.",
        Control: { Kind: "select", Options: options({ label: "Word", bars: "Bars" }) },
      }),
      clientRow("mathRenderingEnabled", {
        Id: "mathRenderingEnabled",
        Title: "Render math",
        Description:
          "Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews. The composer keeps TeX source editable.",
        Control: switchControl,
        Applied: true,
      }),
    ],
    Advanced: [
      {
        Id: "panelAnimations",
        Title: "Panel animations",
        Description: "Set how fast panels open and close.",
        Control: {
          Kind: "slider",
          Min: MIN_PANEL_ANIMATION_DURATION_MS,
          Max: MAX_PANEL_ANIMATION_DURATION_MS,
          Step: 25,
          Unit: " ms",
          Label: "Panel animation duration",
          PanelPreview: true,
        },
        Applied: true,
        Default: DEFAULT_PANEL_ANIMATION_MS,
        // Not stock's panelAnimationDurationMs: its default is 0, which would turn the slide off.
        Read: ({ Preferences }) => Preferences.PanelAnimation ?? DEFAULT_PANEL_ANIMATION_MS,
        Write: (value) => ({
          Store: "device",
          Patch: { PanelAnimation: value === DEFAULT_PANEL_ANIMATION_MS ? null : Number(value) },
        }),
      },
      {
        ...clientRow("environmentIdentificationMode", {
          Id: "environmentIdentificationMode",
          Title: "Environment identification",
          Description: ({ Client, ThemeShowsArt }) =>
            !ThemeShowsArt && Client.environmentIdentificationMode.endsWith("artwork")
              ? "Only built-in themes show artwork, so this theme shows the version pill."
              : "Choose how Dev and Nightly environments are identified.",
          Control: {
            Kind: "select",
            Options: ({ Stage }) => {
              const other = Stage === "dev" ? "nightly" : "dev";
              return options({
                artwork: `${STAGE_LABELS[Stage]} artwork`,
                [`${other}-artwork`]: `${STAGE_LABELS[other]} artwork`,
                pill: "Version pill",
                none: "None",
              });
            },
          },
          Default: DEFAULT_CLIENT_SETTINGS.environmentIdentificationMode,
          Applied: true,
        }),
        // "artwork" follows the server's channel, so the list leaves out that channel's fixed one.
        Read: ({ Client, Stage }) =>
          Client.environmentIdentificationMode === `${Stage}-artwork`
            ? "artwork"
            : Client.environmentIdentificationMode,
      },
      clientRow("persistComposerContextStrip", {
        Id: "persistComposerContextStrip",
        Title: "Composer context",
        Description: "Keep branch and worktree controls below the composer after a thread starts.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Typography",
    Rows: [
      clientRow("wordWrap", {
        Id: "wordWrap",
        Title: "Word wrap",
        Description: "Wrap long lines in code blocks, diffs, and file previews by default.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
];

// Follows ChatSettingsPanel in SettingsPanels.tsx.
const CHAT: ISettingsSection[] = [
  {
    Title: "Composer",
    Rows: [
      clientRow("composerRichTextEnabled", {
        Id: "composerRichTextEnabled",
        Title: "Rich text composer",
        Description: "Show formatted Markdown as you type.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("sendShortcut", {
        Id: "sendShortcut",
        Title: "Send shortcut",
        Description: "Choose when Enter sends a prompt or inserts a new line",
        Control: {
          Kind: "select",
          Options: options({
            enter: "Enter",
            "mod-enter-multiline": "Ctrl + Enter for multiline prompts",
            "mod-enter": "Ctrl + Enter always",
          }),
        },
        Applied: true,
      }),
      {
        Id: "resizeImageAttachments",
        Title: "Resize image attachments",
        Description:
          "Scale attached images to at most 2000px on the longest edge. Turn off to keep their original dimensions; an image over 10 MB is still compressed and may shrink, and some providers reject oversized images in long threads. Saved on this device.",
        Control: switchControl,
        Applied: true,
        Default: true,
        Read: ({ Preferences }) => Preferences.ResizeImages,
        Write: (value) => ({ Store: "device", Patch: { ResizeImages: value === true } }),
      },
      clientRow("showSkillsInSlashMenu", {
        Id: "showSkillsInSlashMenu",
        Title: "Show skills in slash menu",
        Description:
          "Also include skills in the / command menu. Skills always appear when you type $.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Follow-ups",
    Rows: [
      clientRow("followUpBehavior", {
        Id: "followUpBehavior",
        Title: "Follow-up behavior",
        Description: "Queue follow-ups while the agent runs or steer the current run.",
        Control: { Kind: "select", Options: options({ queue: "Queue", steer: "Steer" }) },
        Applied: true,
      }),
    ],
  },
  {
    Title: "Subagents and side chats",
    Rows: [
      clientRow("sideThreadOpenTarget", {
        Id: "sideThreadOpenTarget",
        Title: "Open subagents and side chats in",
        Description: (held) =>
          `Where a click opens a subagent, a side chat, or a thread on a linked environment. ${MODIFIER_LABEL}-click or middle-click opens it in the ${
            held.Client.sideThreadOpenTarget === "main" ? "side panel" : "main view"
          } instead.`,
        Control: { Kind: "select", Options: options({ panel: "Side panel", main: "Main view" }) },
        Default: "panel",
        Applied: true,
      }),
    ],
  },
  {
    Title: "File links",
    Rows: [
      clientRow("fileLinkOpenTarget", {
        Id: "fileLinkOpenTarget",
        Title: "Open file links in",
        Description:
          "Where a click on a file in the chat opens it. The dialog leaves the side panel as it is.",
        Control: {
          Kind: "select",
          Options: options({ dialog: "Dialog", panel: "Side panel" }),
        },
        Default: "panel",
        Applied: true,
      }),
    ],
  },
  {
    Title: "Opening threads",
    Rows: [
      clientRow("openThreadsAtLastUserMessage", {
        Id: "openThreadsAtLastUserMessage",
        Title: "Open threads at your last message",
        Description:
          "Show your last message at the top with the reply below it, instead of jumping to the end.",
        Control: switchControl,
        Default: false,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Activity",
    Rows: [
      clientRow("toolCallVisibility", {
        Id: "toolCallVisibility",
        Title: "Tool calls in chat",
        Description:
          "Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show.",
        Control: {
          Kind: "select",
          Options: options({
            showAll: "Show all",
            hideSuccessful: "Hide successful",
            hideAll: "Hide all",
            zen: "Zen",
          }),
        },
        Default: "showAll",
        Applied: true,
      }),
    ],
  },
  {
    Title: "Screen reader",
    Rows: [
      clientRow("screenReaderAnnouncements", {
        Id: "screenReaderAnnouncements",
        Title: "Screen reader announcements",
        Description:
          "What a screen reader hears from the open thread: a turn starting, needing you, and ending. Status and messages adds what the agent writes before its last message. Everything adds each step.",
        Control: {
          Kind: "select",
          Options: options({
            status: "Status only",
            messages: "Status and messages",
            everything: "Everything",
          }),
        },
      }),
      clientRow("screenReaderWindowTitle", {
        Id: "screenReaderWindowTitle",
        Title: "Screen reader window title",
        Description:
          "Start the window title with the thread's status, like Needs approval, and its name, so screen readers read them first when you switch apps. Taskbars, shared screens, and time trackers see it too.",
        Control: switchControl,
      }),
    ],
  },
];

// Follows DiffsSettingsPanel in SettingsPanels.tsx.
const DIFFS: ISettingsSection[] = [
  {
    Title: "Diffs",
    Rows: [
      clientRow("diffLayout", {
        Id: "diffLayout",
        Title: "Diff layout",
        Description:
          "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.",
        Control: { Kind: "select", Options: options({ stacked: "Stacked", split: "Split" }) },
        Default: DEFAULT_CLIENT_SETTINGS.diffLayout,
        Applied: true,
      }),
      clientRow("diffIgnoreWhitespace", {
        Id: "diffIgnoreWhitespace",
        Title: "Hide whitespace changes",
        Description: "Set whether the diff panel ignores whitespace-only edits by default.",
        Control: switchControl,
        Default: DEFAULT_CLIENT_SETTINGS.diffIgnoreWhitespace,
        Applied: true,
      }),
      {
        Id: "diffFilesCollapsed",
        Title: "Default diff file state",
        Description:
          "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.",
        Control: {
          Kind: "select",
          Options: options({ expanded: "Expanded", collapsed: "Collapsed" }),
        },
        Applied: true,
        Default: DEFAULT_CLIENT_SETTINGS.diffFilesCollapsed ? "collapsed" : "expanded",
        Read: (held) => (held.Client.diffFilesCollapsed ? "collapsed" : "expanded"),
        Write: (value) => ({
          Store: "client",
          Patch: { diffFilesCollapsed: value === "collapsed" },
        }),
      },
      clientRow("diffColorScheme", {
        Id: "diffColorScheme",
        Title: "Diff colors",
        Description: "Choose colors for additions and deletions, including change counts.",
        Control: {
          Kind: "select",
          Options: [
            {
              Value: "red-green",
              Label: "Red & green (default)",
              Chosen: "Red & green",
              Dots: ["bg-diff-deletion", "bg-diff-addition"],
            },
            {
              Value: "blue-orange",
              Label: "Blue & orange",
              Dots: ["bg-diff-addition", "bg-diff-deletion"],
            },
          ],
        },
        Default: DEFAULT_CLIENT_SETTINGS.diffColorScheme,
        Applied: true,
      }),
    ],
  },
  {
    Title: "Pull requests",
    Rows: [
      clientRow("proactivePanelsEnabled", {
        Id: "proactivePanelsEnabled",
        Title: "Open subagents, pull requests, and changes panels proactively",
        Description:
          "Open active subagents and linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.",
        Control: switchControl,
        Default: DEFAULT_CLIENT_SETTINGS.proactivePanelsEnabled,
        Applied: true,
      }),
      clientRow("pullRequestLinksOpenInApp", {
        Id: "pullRequestLinksOpenInApp",
        Title: "Open pull requests in T3 Code",
        Description:
          "Clicking a pull request link opens it in T3 Code. Turn off to open pull request links like any other link, on your git host.",
        Control: switchControl,
        Default: DEFAULT_CLIENT_SETTINGS.pullRequestLinksOpenInApp,
        Applied: true,
      }),
    ],
  },
];

const DEFAULT_AUTO_SETTLE_DAYS = 7;
const autoSettleOn = (held: ISettingsHeld) =>
  held.Server !== null && held.Server.sidebarAutoSettleAfterDays != null;

export const SNOOZE_OPTIONS_ID = "snoozeOptions";

/** A model setting. One that can be unset resets to that unless `reset` is false. */
function modelRow(
  Key: IModelSettingKey,
  row: Omit<ISettingRow, "Id" | "Control" | "Read" | "Write" | "Applied">,
  reset = true,
): ISettingRow {
  return serverRow(
    Key,
    { ...(reset ? { Default: "" } : {}), ...row, Id: Key, Control: { Kind: "model", Key } },
    "",
  );
}

const DEFAULT_TEXT_MODEL = DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;

// Follows ThreadsSettingsPanel in SettingsPanels.tsx.
const THREADS: ISettingsSection[] = [
  {
    Title: "New projects",
    Rows: [
      serverRow("addProjectBaseDirectory", {
        Id: "addProjectBaseDirectory",
        Title: "Add project starts in",
        Description: 'Leave empty to use "~/" when the Add Project browser opens.',
        Control: { Kind: "text", Placeholder: "~/" },
      }),
      serverRow("ghqCloneLayout", {
        Id: "ghqCloneLayout",
        Title: "Clone into host folders",
        Description: "Clones go to github.com/owner/repo under the folder above, like ghq.",
        Control: switchControl,
      }),
    ],
  },
  {
    Title: "New threads",
    Rows: [
      modelRow("defaultModelSelection", {
        Title: "Model",
        SearchTitle: "Default model",
        Description: (held) =>
          held.Server?.defaultModelSelection === null
            ? "Default model for new threads, selected automatically. Projects can override it."
            : "Default model for new threads. Projects can override it.",
      }),
      modelRow("fallbackModelSelection", {
        Title: "Fallback model",
        Description: "Used for new threads when the default model's provider is out of usage.",
      }),
      serverRow("defaultRuntimeMode", {
        Id: "defaultRuntimeMode",
        Title: "Permissions",
        Description: "Default permissions for new threads. Projects can override them.",
        Control: {
          Kind: "select",
          Options: options({
            "approval-required": "Supervised",
            "auto-accept-edits": "Auto-accept edits",
            auto: "Auto",
            "full-access": "Full access",
          }),
        },
      }),
      {
        ...serverRow("defaultThreadEnvMode", {
          Id: "defaultThreadEnvMode",
          Title: "Workspace",
          Description: "Where new threads start. Projects and their t3.json can override it.",
          Control: {
            Kind: "select",
            Options: options({ local: "Current checkout", worktree: "New worktree" }),
          },
        }),
        Read: (held) => {
          if (held.Server === null) return null;
          // The server leaves an unset mode out, where the resolver expects null.
          const settings = {
            ...held.Server,
            defaultThreadEnvMode: held.Server.defaultThreadEnvMode ?? null,
          } as unknown as ServerSettings;
          return resolveProjectSettings(settings, null, null, null).settings.defaultThreadEnvMode;
        },
        Reset: (held) =>
          (held.Server?.defaultThreadEnvMode ?? null) === null
            ? null
            : { Store: "server", Patch: { defaultThreadEnvMode: null } },
      },
    ],
  },
  {
    Title: "Usage limits",
    Rows: [
      serverRow("autoResumeLimitedThreads", {
        Id: "autoResumeLimitedThreads",
        Title: "Resume after usage limits",
        Description:
          "Automatically resume threads when their usage limits reset. You can cancel auto-resume in each thread.",
        Control: switchControl,
      }),
      serverRow("snoozeLimitedThreads", {
        Id: "snoozeLimitedThreads",
        Title: "Snooze until limits reset",
        Description:
          "Snooze threads until their usage limits reset. Enable auto-resume to continue the agent after the reset.",
        Control: switchControl,
      }),
    ],
  },
  {
    Title: "Auto-settle",
    Rows: [
      serverRow("sidebarAutoSettleOnMerge", {
        Id: "sidebarAutoSettleOnMerge",
        Title: "Auto-settle merged threads",
        Description:
          "Settle a thread when its pull request merges. Closed pull requests still settle automatically.",
        Control: switchControl,
      }),
      {
        Id: "sidebarAutoSettleEnabled",
        Title: "Auto-settle inactive threads",
        Description: "Sidebar threads with no activity for this long settle automatically.",
        Control: switchControl,
        Applied: true,
        Read: (held) => (held.Server === null ? null : autoSettleOn(held)),
        Write: (value) => ({
          Store: "server",
          Patch: { sidebarAutoSettleAfterDays: value === true ? DEFAULT_AUTO_SETTLE_DAYS : null },
        }),
      },
      {
        Id: "sidebarAutoSettleAfterDays",
        Title: "Days of inactivity before auto-settle",
        Description: "Any new activity un-settles a thread automatically.",
        Control: { Kind: "number", Min: 1, Max: 90 },
        Applied: true,
        Visible: autoSettleOn,
        Read: (held) => held.Server?.sidebarAutoSettleAfterDays ?? null,
        Write: (value) => ({
          Store: "server",
          Patch: {
            sidebarAutoSettleAfterDays: Math.min(90, Math.max(1, Math.round(Number(value)))),
          },
        }),
      },
      {
        ...serverRow("sidebarAutoSettleKeepPullRequests", {
          Id: "sidebarAutoSettleKeepPullRequests",
          Title: "Keep threads with a PR",
          Description:
            "Inactivity does not settle threads with a pull request. Merge and close still do.",
          Control: switchControl,
        }),
        Visible: autoSettleOn,
      },
    ],
  },
  {
    Title: "Text generation",
    Rows: [
      modelRow("textGenerationModelSelection", {
        Title: "Text generation model",
        Description:
          "For thread titles and other generated text. Source control has its own setting. Text generators from Providers also appear here.",
        Reset: (held) => {
          const saved = held.Server?.textGenerationModelSelection;
          // Equal remembers its answer per object, and the store changes this one in place.
          return saved === undefined ||
            Equal.equals(JSON.parse(JSON.stringify(saved)), DEFAULT_TEXT_MODEL)
            ? null
            : {
                Store: "server",
                Patch: { textGenerationModelSelection: DEFAULT_TEXT_MODEL } as IWireSettingsPatch,
              };
        },
      }),
      serverRow("threadTitleInstructions", {
        Id: "threadTitleInstructions",
        Title: "Thread title instructions",
        Description: "Appended to the prompt for new and regenerated thread titles.",
        Control: {
          Kind: "textarea",
          Placeholder: "Keep titles to a few words. Lead with the main subject.",
        },
      }),
      serverRow("responseStreamingMode", {
        Id: "responseStreamingMode",
        Title: "Response streaming",
        Description: "Each paragraph or code block appears as soon as it is complete.",
        Control: {
          Kind: "select",
          Options: options({
            turn: "Wait for the full response",
            paragraph: "Show finished paragraphs",
          }),
        },
      }),
    ],
  },
];

// Follows the transcription rows of apps/web/src/components/settings/VoiceSettingsPanel.tsx.
const VOICE: ISettingsSection[] = [
  {
    Title: "Transcription",
    Rows: [
      clientRow("speechStreaming", {
        Id: "speechStreaming",
        Title: "Streaming transcription",
        Description:
          "Transcribe while recording, on models that support it. Turn off to transcribe after stopping, which may help when live transcription falls behind.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("speechTranslateToEnglish", {
        Id: "speechTranslateToEnglish",
        Title: "Translate to English",
        Description: "Speak any language and get English text, on models that translate.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("speechSilenceFiltering", {
        Id: "speechSilenceFiltering",
        Title: "Silence filtering",
        Description: "Skip silence and background noise before transcribing.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("speechRemoveFillerWords", {
        Id: "speechRemoveFillerWords",
        Title: "Remove filler words",
        Description: "Drop “um” and “uh” from transcripts.",
        Control: switchControl,
        Applied: true,
      }),
    ],
  },
];

const DEFAULT_IDLE_COMPACTION = globalIdleCompaction({ compactIdleThreads: false });

// Follows the Advanced section in ProviderSettingsPanel.tsx and ScopedCompactIdleThreadsRow in
// SettingsPanels.tsx.
const PROVIDERS: ISettingsSection[] = [
  {
    Title: "Advanced",
    Rows: [
      {
        Id: "autoUpdateProviders",
        Title: "Automatically update provider CLIs",
        Description:
          "Install newer provider CLIs when no agent is working. Needs provider update checks; pinned or manually installed CLIs are left alone.",
        Control: switchControl,
        Applied: true,
        Default: DEFAULT_SERVER_SETTINGS.autoUpdateProviders,
        Read: (held) => held.Server?.autoUpdateProviders ?? null,
        Write: (value) => ({ Store: "server", Patch: { autoUpdateProviders: value === true } }),
      },
      {
        Id: "idleCompaction",
        Title: "Compact idle threads",
        Description:
          "When to compact an idle Claude thread over 200,000 tokens: after you return, just before its prompt cache expires, or never. Each Claude provider can override this.",
        Control: {
          Kind: "select",
          Options: IDLE_COMPACTION_MODES.map((mode) => ({
            Value: mode.value,
            Label: mode.label,
            // A server from before modes has only the on/off switch, so it cannot store "Never".
            ...(mode.value === "off"
              ? {
                  Disabled: (held: ISettingsHeld) =>
                    held.Server !== null && !readsIdleCompactionModes(held.Server),
                }
              : {}),
          })),
        },
        Applied: true,
        Default: DEFAULT_IDLE_COMPACTION,
        Read: (held) => (held.Server === null ? null : globalIdleCompaction(held.Server)),
        Write: (value, held) => {
          const mode = IDLE_COMPACTION_MODES.find((entry) => entry.value === value)?.value;
          return {
            Store: "server",
            Patch:
              mode === undefined || held.Server === null
                ? {}
                : idleCompactionPatch(held.Server, mode),
          };
        },
      },
    ],
  },
];

// Follows BrowserSettingsPanel in IntegrationsSettings.tsx, whose other rows stock shows only in the
// desktop app.
const BROWSER: ISettingsSection[] = [
  {
    Title: "Agent access",
    Rows: [
      serverRow("enableAgentBrowserAccess", {
        Id: "enableAgentBrowserAccess",
        Title: "Agent browser access",
        Description: "Allow agents to use the shared browser. Projects can override it.",
        Control: switchControl,
        Default: DEFAULT_SERVER_SETTINGS.enableAgentBrowserAccess,
      }),
    ],
  },
  {
    Title: "Browsing",
    Rows: [
      clientRow("browserLinkTarget", {
        Id: "browserLinkTarget",
        Title: "Open links in",
        Description:
          "Where links in the chat and terminal open. Hold ⌘ or Ctrl while clicking a link to open it in your default browser either way.",
        Control: {
          Kind: "select",
          Options: options({
            system: "Your default browser",
            app: "T3 Code",
          } satisfies Record<BrowserLinkTarget, string>),
        },
        Default: DEFAULT_CLIENT_SETTINGS.browserLinkTarget,
        Applied: true,
      }),
      clientRow("browserAutoShowFloatingPreview", {
        Id: "browserAutoShowFloatingPreview",
        Title: "Auto-show floating preview",
        Description:
          "Show the floating preview when an agent opens a browser unless the agent says otherwise, and when you close the right panel.",
        Control: switchControl,
        Default: DEFAULT_CLIENT_SETTINGS.browserAutoShowFloatingPreview,
        Applied: true,
      }),
      clientRow("browserSearchEngine", {
        Id: "browserSearchEngine",
        Title: "Search engine",
        Description: "What the address bar searches when you type something that isn't a URL.",
        Control: {
          Kind: "select",
          Options: options({
            duckduckgo: "DuckDuckGo",
            google: "Google",
            bing: "Bing",
            brave: "Brave Search",
            kagi: "Kagi",
            ecosia: "Ecosia",
            custom: "Custom",
          } satisfies Record<BrowserSearchEngine, string>),
        },
        Reset: ({ Client }) =>
          Client.browserSearchEngine === DEFAULT_BROWSER_SEARCH_ENGINE &&
          Client.browserCustomSearchUrl === ""
            ? null
            : {
                Store: "client",
                Patch: {
                  browserSearchEngine: DEFAULT_BROWSER_SEARCH_ENGINE,
                  browserCustomSearchUrl: "",
                },
              },
        Applied: true,
      }),
      {
        ...clientRow("browserCustomSearchUrl", {
          Id: "browserCustomSearchUrl",
          Title: "Custom search URL",
          Description: ({ Client }) =>
            isValidSearchUrlTemplate(Client.browserCustomSearchUrl)
              ? "Use %s where the search terms go."
              : "Use %s where the search terms go. Enter an http or https URL containing %s. Searches use DuckDuckGo until then.",
          Control: { Kind: "text", Placeholder: "https://example.com/search?q=%s" },
          Visible: ({ Client }) => Client.browserSearchEngine === "custom",
          Applied: true,
        }),
        Write: (value) => ({
          Store: "client",
          Patch: {
            browserCustomSearchUrl: String(value)
              .trim()
              .slice(0, BROWSER_CUSTOM_SEARCH_URL_MAX_LENGTH),
          },
        }),
      },
    ],
  },
];

const WORKFLOWS_ID = "workflowsEnabled";
const BORING_SIDEBAR_ID = "boringSidebarEnabled";

// Follows LabsSettingsPanel.tsx, leaving out Thread pop-out windows, which only the desktop app has.
const LABS: ISettingsSection[] = [
  {
    Title: "Beta",
    Rows: [
      clientRow("boringSidebarEnabled", {
        Id: BORING_SIDEBAR_ID,
        Title: "Boring sidebar (group by project)",
        Description:
          "Group sidebar threads into project folders. Pinned threads stay on top, and Snoozed and Settled stay below the folders. While on, folders list the threads you wrote to last first, instead of the threads waiting for you.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("boringSidebarMultilineRows", {
        Id: "boringSidebarMultilineRows",
        SearchId: BORING_SIDEBAR_ID,
        Title: "Two-line folder rows",
        Description:
          "Show folder threads on two lines: the title, then linked pull requests and issues, and the provider when your threads use more than one.",
        Control: switchControl,
        Applied: true,
        Nested: true,
        Visible: (held) => held.Client.boringSidebarEnabled,
      }),
      serverRow("threadGroupsEnabled", {
        Id: "threadGroupsEnabled",
        Title: "Thread groups",
        Description:
          "In the sidebar, choose Add to group… or Move to group… (under Organize if shown). Forks and agent-started threads join automatically. Subagents stay separate.",
        Control: switchControl,
      }),
      clientRow("sidebarThreadGroupTint", {
        Id: "sidebarThreadGroupTint",
        Title: "Group color background",
        Description: "Tint a thread group and its threads with the group's icon color.",
        Control: switchControl,
        Applied: true,
      }),
      clientRow("broadcastMode", {
        Id: "broadcastMode",
        Title: "Broadcast mode",
        Description:
          "Hide detected emails, IP addresses and API keys on screen. Some details may still be visible. Sent and copied text stays unchanged.",
        Control: switchControl,
        Applied: true,
      }),
      serverRow("guestSharingEnabled", {
        Id: "guestSharingEnabled",
        Title: "Guest links",
        Description:
          "Share a thread with a guest who watches it live in a browser and sends messages you approve. Needs T3 Connect: sign in and link this machine in [Sharing & access](access). Turning it off stops every guest link.",
        Control: switchControl,
        Applied: true,
      }),
      serverRow("workflowsEnabled", {
        Id: WORKFLOWS_ID,
        Title: "Workflows",
        Description:
          "Run multi-step workflows from files in the workflows folder of this server's T3 home. Open them from the command palette. While off, nothing in that folder runs; runs wait until it is on again.",
        Control: switchControl,
      }),
      serverRow("workflowSkippedRunsKept", {
        Id: "workflowSkippedRunsKept",
        SearchId: WORKFLOWS_ID,
        Title: "Skipped runs kept",
        Description:
          "How many skipped runs each workflow keeps in its history. Older skipped runs are deleted; runs that did something are always kept.",
        Control: { Kind: "number", Min: 0, Max: MAX_WORKFLOW_SKIPPED_RUNS_KEPT },
        Default: DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT,
        Visible: (held) => held.Server?.workflowsEnabled === true,
      }),
      serverRow("backgroundCompactionEnabled", {
        Id: "backgroundCompactionEnabled",
        Title: "Background compaction",
        Description:
          "Prepare context while the agent works with Codex, Claude, Pi, OpenCode 1.x. For OpenCode 2.3.1+, changes apply the next time T3 Code starts the server. In Codex tests, pauses fell from 7–8 seconds to about 20 ms. Codex requires remote compaction v2 and applies changes on the next turn.",
        Control: switchControl,
      }),
      serverRow("mcpGatewayEnabled", {
        Id: "mcpGatewayEnabled",
        Title: "MCP gateway",
        Description:
          "T3 Code handles HTTP MCP sign-in. Sign in again here if you signed in elsewhere. Once T3 Code knows the tools, Claude starts command servers on first use. To start a server every session, use Settings → Tools. Changes apply when the agent restarts.",
        Control: switchControl,
      }),
      serverRow("simlockDeviceHostsEnabled", {
        Id: "simlockDeviceHostsEnabled",
        Title: "Simlock device hosts (alpha)",
        Description:
          "Let the Device panel lease simulators and emulators from your own [Simlock](https://incubator.callstack.com/simlock/) pool, added in [Devices](devices). An alpha that may change or break. T3 Code never installs Simlock.",
        Control: switchControl,
      }),
      serverRow("fastWorktreeCheckout", {
        Id: "fastWorktreeCheckout",
        Title: "Fast worktree checkout",
        Description:
          "On a Mac, clone new worktrees from a checkout cached in the T3 home folder instead of writing every file. Uses Git’s normal checkout when it can’t. Turning it off deletes the cache.",
        Control: switchControl,
        Capability: "fastWorktreeCheckout",
      }),
      serverRow("deleteOldToolCalls", {
        Id: "deleteOldToolCalls",
        Title: "Delete old tool calls",
        Description:
          "Permanently delete tool calls and reasoning after a subagent is idle for 2 days or another thread for 30 days, and long tool input and output from before a compaction after 2 days. Messages and answers stay. Runs only when the database is over 1 GiB.",
        Control: switchControl,
        Capability: "deleteOldToolCalls",
      }),
      {
        Id: "lightTimeline",
        Title: "Lighter long threads",
        Description:
          "Draw only the messages near what you're reading, so long threads scroll faster and use less memory. A thread you left partway up reopens there, even after its older messages were unloaded. The browser's own find sees only the messages drawn; use Find in thread. Applies to threads you open after changing it. Saved on this device.",
        Control: switchControl,
        Applied: true,
        Default: false,
        Read: ({ Preferences }) => Preferences.LightTimeline,
        Write: (value) => ({ Store: "device", Patch: { LightTimeline: value === true } }),
      },
    ],
  },
];

export const RETENTION_OFF = "off";
export const MAX_RETENTION_DAYS = 3650;

const NEEDS_STORAGE_CLEANUP: ISettingsSection["Requires"] = {
  Capability: "storageCleanup",
  Otherwise:
    "Update the selected environments to use storage cleanup, or choose a machine that supports it.",
};

const cleanupRules = (held: ISettingsHeld): WorktreeCleanupRules | null =>
  held.Server === null
    ? null
    : resolveWorktreeCleanup(held.Server as unknown as ServerSettings, null);

function cleanupRow(
  key: keyof WorktreeCleanupRules,
  row: Omit<ISettingRow, "Read" | "Write" | "Applied">,
): ISettingRow {
  return {
    Applied: true,
    ...row,
    Read: (held) => {
      const rules = cleanupRules(held);
      return rules === null ? null : (rules[key] ?? RETENTION_OFF);
    },
    Write: (value) => ({
      Store: "server",
      Patch: { storageCleanup: { [key]: value === RETENTION_OFF ? null : value } },
    }),
  };
}

const BRANCH_NAMING_ID = "branchNamingMode";
const SEMANTIC_BRANCH_NOTE =
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.";

// Follows WorktreesSettings.tsx, BranchNamingSettings.tsx, WorktreeSubmodulesRow in
// ProjectDefaultsSettings.tsx, and WorktreesDirectoryRow and WorktreeCleanupSection in
// StorageSettings.tsx, all for the environment rather than one project.
const WORKTREES: ISettingsSection[] = [
  {
    Title: "Creation",
    Rows: [
      serverRow("worktreesDirectory", {
        Id: "worktreesDirectory",
        Title: "Worktree location",
        Description:
          "Folder where new worktrees are created, on any drive, such as D:\\worktrees or ~/worktrees. Existing worktrees stay where they are. Leave empty to use the T3 home folder.",
        Control: { Kind: "text", Placeholder: "Default", Folder: true },
        Default: DEFAULT_SERVER_SETTINGS.worktreesDirectory,
        Capability: "worktreesDirectory",
      }),
      serverRow("newWorktreesStartFromOrigin", {
        Id: "newWorktreesStartFromOrigin",
        Title: "Start from remote",
        Description:
          "Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.",
        Control: switchControl,
        Default: DEFAULT_SERVER_SETTINGS.newWorktreesStartFromOrigin,
      }),
    ],
    Advanced: [
      {
        Id: "worktreeSubmodules",
        Title: "Submodules",
        Description:
          "How new worktrees populate git submodules. Projects and their t3.json can override it.",
        Control: {
          Kind: "select",
          Options: options({
            recursive: "Recursive",
            "top-level": "Top level only",
            none: "Skip",
          }),
        },
        Applied: true,
        // An unset value lets a project's t3.json decide, so choosing Recursive still stores it.
        Read: (held) =>
          held.Server === null ? null : (held.Server.worktreeSubmodules ?? "recursive"),
        Write: (value) => ({
          Store: "server",
          Patch: { worktreeSubmodules: value } as IWireSettingsPatch,
        }),
        Reset: (held) =>
          held.Server?.worktreeSubmodules == null
            ? null
            : { Store: "server", Patch: { worktreeSubmodules: null } },
      },
    ],
  },
  {
    Title: "Branches",
    Rows: [
      serverRow("branchNamingMode", {
        Id: BRANCH_NAMING_ID,
        Title: "Worktree branch naming",
        Description: (held) =>
          `Choose how new worktree branches are named from your first message.${
            held.Server?.branchNamingMode === "semantic" ? ` ${SEMANTIC_BRANCH_NOTE}` : ""
          }`,
        Control: {
          Kind: "select",
          Options: options({
            static: "Static prefix",
            semantic: "Semantic prefix",
            custom: "Custom instructions",
          }),
        },
        Default: DEFAULT_SERVER_SETTINGS.branchNamingMode,
      }),
      serverRow("branchNamePrefix", {
        Id: "branchNamePrefix",
        SearchId: BRANCH_NAMING_ID,
        Title: "Branch prefix",
        Description: "For example, t3 or t3/ produces t3/add-search. Leave empty for no prefix.",
        Control: { Kind: "text", Placeholder: "No prefix" },
        Default: DEFAULT_SERVER_SETTINGS.branchNamePrefix,
        Visible: (held) => held.Server?.branchNamingMode === "static",
      }),
      serverRow("branchNameInstructions", {
        Id: "branchNameInstructions",
        SearchId: BRANCH_NAMING_ID,
        Title: "Branch naming instructions",
        Description:
          "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.",
        Control: {
          Kind: "textarea",
          Placeholder: "Use julius/ followed by the issue ID and a short description.",
        },
        Default: DEFAULT_SERVER_SETTINGS.branchNameInstructions,
        Visible: (held) => held.Server?.branchNamingMode === "custom",
      }),
    ],
  },
  {
    Title: "Cleanup",
    Requires: NEEDS_STORAGE_CLEANUP,
    Notice: (held) => {
      const keep = cleanupRules(held)?.worktreeKeepWhen;
      if (keep === "any-local-files") return "Changes here take effect at once.";
      const files =
        keep === "tracked-changes"
          ? "Untracked files, and files git ignores, such as .env,"
          : "Files git ignores, such as .env,";
      return `Changes here take effect at once. ${files} are deleted with a worktree unless you keep worktrees with any local files.`;
    },
    Rows: [
      cleanupRow("worktreeOnDelete", {
        Id: "worktreeOnDelete",
        Title: "Delete worktrees with deleted threads",
        Description:
          "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.",
        Control: switchControl,
        Capability: "storageCleanup",
      }),
      cleanupRow("worktreeOnMerge", {
        Id: "worktreeOnMerge",
        Title: "Delete merged worktrees",
        Description:
          "Remove worktrees whose pull request is merged and whose commits are included in the default branch.",
        Control: switchControl,
        Capability: "storageCleanup",
      }),
      cleanupRow("worktreeAfterDays", {
        Id: "worktreeAfterDays",
        Title: "Delete inactive worktrees",
        Description:
          "Remove worktrees after their threads have been inactive for this many days. Branches and thread history are kept.",
        Control: { Kind: "days", Min: 1 },
        Capability: "storageCleanup",
      }),
    ],
    Advanced: [
      cleanupRow("worktreeSettledAfterDays", {
        Id: "worktreeSettledAfterDays",
        Title: "Delete settled worktrees",
        Description:
          "Remove worktrees this many days after their thread settles. Set 0 days to remove them at the next cleanup. Branches and thread history are kept.",
        Control: { Kind: "days", Min: 0 },
        Capability: "settledWorktreeCleanup",
      }),
      cleanupRow("worktreeUnchanged", {
        Id: "worktreeUnchanged",
        Title: "Delete unchanged worktrees",
        Description: "Remove worktrees with no commits beyond the default branch.",
        Control: switchControl,
        Capability: "storageCleanup",
      }),
      cleanupRow("worktreeKeepWhen", {
        Id: "worktreeKeepWhen",
        Title: "Keep worktrees with local changes",
        Description: (held) => {
          const keep = cleanupRules(held)?.worktreeKeepWhen;
          return keep === "any-local-files"
            ? "Includes ignored files, except node_modules."
            : keep === "tracked-changes"
              ? "Deletes untracked and ignored files, including .env."
              : "Keeps edits and untracked files. Deletes ignored files, including .env.";
        },
        Control: {
          Kind: "select",
          Options: options({
            "any-local-files": "Any local files",
            "uncommitted-changes": "Uncommitted changes",
            "tracked-changes": "Edited tracked files",
          }),
        },
        Capability: "storageCleanupRun",
      }),
    ],
  },
];

const WRITING_DEFAULTS = DEFAULT_SERVER_SETTINGS.sourceControlWritingStyle;
const REVIEW_GUIDES_ID = "reviewGuidesEnabled";

const WRITING_STYLES: Record<string, { Label: string; Description: string }> = {
  repo_conventions: {
    Label: "Repository conventions",
    Description:
      "Commit messages and pull request titles and descriptions match each project's history.",
  },
  conventional_commits: {
    Label: "Conventional Commits",
    Description: "Conventional Commit prefixes, with short pull request titles and descriptions.",
  },
  custom: {
    Label: "Custom instructions",
    Description:
      "Your instructions shape commit messages and pull request titles and descriptions.",
  },
};

const writingStyle = (patch: Record<string, unknown>): ISettingWrite => ({
  Store: "server",
  Patch: { sourceControlWritingStyle: patch } as IWireSettingsPatch,
});

// Follows the source control rows of ProjectDefaultsSettings.tsx and SourceControlWritingSettings.tsx,
// leaving out the writer and review guide models, since Settings has no model picker here.
const SOURCE_CONTROL: ISettingsSection[] = [
  {
    Title: "Repositories",
    Rows: [
      serverRow("defaultAutoPull", {
        Id: "defaultAutoPull",
        Title: "Automatically pull",
        Description:
          "Keeps the default branch current when the checkout has no local changes or commits. Projects can override it.",
        Control: switchControl,
        Default: false,
      }),
      serverRow("removeAgentCreditsOnMerge", {
        Id: "removeAgentCreditsOnMerge",
        Title: "Remove agent credits when merging",
        Description:
          "Remove recognized agent credit lines from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.",
        Control: switchControl,
        Default: false,
      }),
      serverRow(
        "pullRequestMergeMethod",
        {
          Id: "pullRequestMergeMethod",
          Title: "Default merge method",
          Description:
            "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.",
          Control: {
            Kind: "select",
            Options: options({
              last: "Last selected",
              merge: "Merge",
              squash: "Squash and merge",
              rebase: "Rebase and merge",
            }),
          },
          Default: "last",
        },
        "last",
      ),
    ],
  },
  {
    Title: "Commits & pull requests",
    Rows: [
      {
        Id: "sourceControlWritingStyle",
        Title: "Commit and pull request writing",
        Description: (held) =>
          WRITING_STYLES[held.Server?.sourceControlWritingStyle.mode ?? WRITING_DEFAULTS.mode]
            ?.Description ?? "",
        Control: {
          Kind: "select",
          Options: Object.entries(WRITING_STYLES).map(([Value, { Label }]) => ({ Value, Label })),
        },
        Applied: true,
        Read: (held) => held.Server?.sourceControlWritingStyle.mode ?? null,
        Write: (value) => writingStyle({ mode: value }),
        Reset: (held) => {
          const style = held.Server?.sourceControlWritingStyle;
          const { mode, customInstructions } = WRITING_DEFAULTS;
          return style === undefined ||
            (style.mode === mode && style.customInstructions === customInstructions)
            ? null
            : writingStyle({ mode, customInstructions });
        },
        Below: {
          Label: "Custom commit and pull request instructions",
          Placeholder:
            "Keep commit subjects under 60 characters. Keep pull request descriptions short and plain.",
          Read: (held) => {
            const style = held.Server?.sourceControlWritingStyle;
            return style?.mode === "custom" ? style.customInstructions : null;
          },
          Write: (text) => writingStyle({ customInstructions: text.trim() }),
        },
      },
      serverRow("reviewGuidesEnabled", {
        Id: REVIEW_GUIDES_ID,
        Title: "Review guides (beta)",
        Description:
          "Add a Guide tab to pull requests. An agent explains the changes and points out decisions that need review.",
        Control: switchControl,
      }),
      modelRow(
        "reviewGuideModelSelection",
        {
          SearchId: REVIEW_GUIDES_ID,
          Title: "Review guide model",
          Description:
            "Must be a coding agent: it reads the pull request over many steps. Off uses the writer model, or Codex or Claude if that model is a text generator.",
          Visible: (held) => held.Server?.reviewGuidesEnabled === true,
        },
        false,
      ),
      serverRow("reviewGuideInstructions", {
        Id: "reviewGuideInstructions",
        SearchId: REVIEW_GUIDES_ID,
        Title: "Review guide instructions",
        Description:
          "Your preferences for review guides: what to show first, dwell on, or skip. The guide's format and coverage stay the same.",
        Control: {
          Kind: "textarea",
          Placeholder:
            "Show service interfaces before implementations. Skip test files unless they change behavior. Keep summaries to two sentences.",
        },
        Default: "",
        Visible: (held) => held.Server?.reviewGuidesEnabled === true,
      }),
    ],
    Advanced: [
      {
        Id: "followChangeRequestTemplates",
        Title: "Follow pull request templates",
        Description: "Use the repository's pull request template when it has one.",
        Control: switchControl,
        Applied: true,
        Default: WRITING_DEFAULTS.followChangeRequestTemplates,
        Read: (held) => held.Server?.sourceControlWritingStyle.followChangeRequestTemplates ?? null,
        Write: (value) => writingStyle({ followChangeRequestTemplates: value }),
      },
      modelRow(
        "sourceControlWriterModelSelection",
        {
          Title: "Source control writer model",
          Description:
            "Model for commit messages, pull request text, and branch or bookmark names. When disabled, use the text generation model configured for this environment.",
        },
        false,
      ),
    ],
  },
];

function retentionRow(
  key: "browserArtifactsAfterDays" | "logsAfterDays",
  Title: string,
  Description: string,
): ISettingRow {
  return {
    Id: key,
    Title,
    Description,
    Control: { Kind: "days", Min: 1 },
    Applied: true,
    Read: (held) =>
      held.Server === null ? null : (held.Server.storageCleanup[key] ?? RETENTION_OFF),
    Write: (value) => ({
      Store: "server",
      Patch: { storageCleanup: { [key]: value === RETENTION_OFF ? null : value } },
    }),
  };
}

const AGENT_FEEDBACK: Record<string, string> = {
  off: "Agents send no feedback to the T3 team.",
  "on-request":
    "When you ask, agents show you a short report about T3 Code and send it to the T3 team if you approve.",
  auto: "Agents also report T3 Code problems they hit on their own, such as a T3 tool that failed.",
};

// Follows MaintenanceSettingsPanel and AgentFeedbackRow in SettingsPanels.tsx, and
// StorageCleanupSections in StorageSettings.tsx. MaintenanceSettings.tsx adds the other rows.
const MAINTENANCE: [ISettingsSection, ISettingsSection, ISettingsSection, ISettingsSection] = [
  {
    Title: "Updates",
    Rows: [
      serverRow("enableProviderUpdateChecks", {
        Id: "enableProviderUpdateChecks",
        Title: "Provider update checks",
        Description:
          "Check installed provider CLIs for newer available versions and fetch model catalog updates. When off, new models may not appear.",
        Control: switchControl,
        Default: DEFAULT_SERVER_SETTINGS.enableProviderUpdateChecks,
      }),
      serverRow("continueThreadsAfterServerUpdate", {
        Id: "continueThreadsAfterServerUpdate",
        Title: "Continue threads after restarts",
        Description:
          "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.",
        Control: switchControl,
        Default: DEFAULT_SERVER_SETTINGS.continueThreadsAfterServerUpdate,
      }),
    ],
  },
  {
    Title: "Background activity",
    Rows: [
      serverRow("keepAwakeWhileAgentsWork", {
        Id: "keepAwakeWhileAgentsWork",
        Title: "Keep awake while agents work",
        Description:
          "Stop the computer from going to sleep while agents are working, and let it sleep once they finish. Closing a laptop lid still puts it to sleep.",
        Control: switchControl,
        Default: DEFAULT_SERVER_SETTINGS.keepAwakeWhileAgentsWork,
      }),
    ],
  },
  {
    Title: "Artifacts and logs",
    Requires: NEEDS_STORAGE_CLEANUP,
    Rows: [
      retentionRow(
        "browserArtifactsAfterDays",
        "Delete old browser artifacts",
        "Delete saved browser captures after this many days. Older capture links will no longer open.",
      ),
      retentionRow(
        "logsAfterDays",
        "Delete old rotated logs",
        "Delete inactive rotated log files after this many days. Current logs are kept.",
      ),
    ],
  },
  {
    Title: "Diagnostics",
    Rows: [
      {
        Id: "agentFeedback",
        Title: "Agent feedback",
        Description: (held) =>
          AGENT_FEEDBACK[held.Server?.agentFeedback.mode ?? "on-request"] ?? "",
        Control: {
          Kind: "select",
          Options: options({ off: "Off", "on-request": "When I ask", auto: "Automatic" }),
        },
        Applied: true,
        Capability: "agentFeedback",
        Read: (held) => held.Server?.agentFeedback.mode ?? null,
        Write: (value) => ({
          Store: "server",
          Patch: { agentFeedback: { mode: value } } as IWireSettingsPatch,
        }),
      },
    ],
  },
];

export const SETTINGS_SECTIONS = {
  maintenance: MAINTENANCE,
  "source-control": SOURCE_CONTROL,
  general: GENERAL,
  appearance: APPEARANCE,
  chat: CHAT,
  diffs: DIFFS,
  threads: THREADS,
  voice: VOICE,
  providers: PROVIDERS,
  worktrees: WORKTREES,
  labs: LABS,
  browser: BROWSER,
} as const satisfies Partial<Record<ISettingsPageId, ISettingsSection[]>>;

export interface ISettingsSearchItem {
  Id: string;
  Title: string;
  Page: ISettingsPageId;
  /** The texts a search looks in. */
  Words: readonly string[];
  /** Listed after every other result. */
  Secondary?: boolean;
  Capability?: ICapability;
}

type IOtherSearchItem = Omit<ISettingsSearchItem, "Words"> & { Description: string };

export const ARCHIVED_THREADS_ID = "archivedThreads";
export const SCHEDULED_TASKS_ID = "scheduledTasks";
export const NETWORK_ACCESS_ID = "networkAccess";
export const T3_CONNECT_ID = "t3Connect";
export const MCP_URL_ID = "mcpUrl";
export const PREVIEW_TUNNEL_ID = "enablePreviewTunnel";
export const AUTHORIZED_CLIENTS_ID = "authorizedClients";
export const SECRET_PROVIDERS_ID = "secretProviders";
export const MCP_SERVERS_ID = "mcpServers";
export const USE_DEVICES_ID = "enableDeviceSupport";
export const AGENT_DEVICES_ID = "enableAgentDeviceAccess";
export const DEVICE_SOURCES_ID = "deviceSources";
export const LOCAL_SIMULATORS_ID = "localSimulators";
export const VERSION_CONTROL_ID = "sourceControl";
export const ISSUE_TRACKERS_ID = "issueTrackers";
export const BACKGROUND_ACTIVITY_ID = "backgroundActivity";
export const USAGE_PROVIDERS_ID = "usageProviders";
export const TEXT_GENERATORS_ID = "textGenerators";
export const PROVIDER_HEALTH_ID = "providerHealthInterval";
export const DELETE_NOW_ID = "storageDeleteNow";
export const DIAGNOSTICS_ID = "diagnostics";
export const TELEMETRY_EXPORT_ID = "telemetryExport";
export const DEFAULT_ACTIONS_ID = "projectActions";
export const PROJECT_REPOSITORIES_ID = "projectRepositories";
export const hostSettingsId = (kind: string) => `sourceControlHost-${kind}`;

// Follows sourceControlHostSearchItems in settingsSearch.ts.
const HOST_SEARCH_ITEMS = sourceControlClients.definitions.flatMap(
  (definition): IOtherSearchItem[] => {
    const { credentials, kind, label, searchKeywords, settings } = definition;
    if (settings === undefined) return [];
    const words = credentials
      ? `${credentials.cliName} account login user host switch multiple accounts disable sign in token personal access token pat api key credential${credentials.accountRules ? " owner organization org work company per repository" : ""}`
      : `${Object.keys(settings.fields).join(" ")} token credentials sign in`;
    return [
      {
        Id: hostSettingsId(kind),
        Title: credentials ? `${label} accounts and token` : `${label} credentials`,
        Page: "source-control",
        Description: `${(searchKeywords ?? []).join(" ")} ${words}`,
      },
    ];
  },
);

// The rows built outside SETTINGS_SECTIONS, so search finds them too.
const OTHER_SEARCH_ITEMS: IOtherSearchItem[] = [
  {
    Id: "telemetry",
    Title: "Telemetry",
    Page: "general",
    Description:
      "Privacy analytics usage data tracking opt out diagnostics crash reports off minimal full",
  },
  {
    Id: "colorScheme",
    Title: "Color scheme",
    Page: "appearance",
    Description: "System light dark theme",
  },
  {
    Id: "theme",
    Title: "Themes",
    Page: "appearance",
    Description: "Colors & themes appearance colors palette custom import",
  },
  {
    Id: "threadDetailsItems",
    Title: "Thread details",
    Page: "appearance",
    Description: "Choose what the thread details card shows",
  },
  {
    Id: "fontFamilySans",
    Title: "Interface font",
    Page: "appearance",
    Description: "Typography typeface family size text",
  },
  {
    Id: "fontFamilyCode",
    Title: "Monospace font",
    Page: "appearance",
    Description: "Typography typeface family size code font terminal font diffs",
  },
  {
    Id: SEPARATE_FONTS_ID,
    Title: "Separate fonts",
    Page: "appearance",
    Description: "Typography prompt font code font terminal font size",
  },
  {
    Id: PROMPT_FONT_ID,
    Title: "Prompt font",
    Page: "appearance",
    Description: "Typography typeface size",
  },
  {
    Id: TERMINAL_FONT_ID,
    Title: "Terminal font",
    Page: "appearance",
    Description: "Typography typeface size",
  },
  { Id: "providers", Title: "Providers", Page: "providers", Description: "Enable provider status" },
  { Id: "models", Title: "Models", Page: "providers", Description: "Hide reorder favorite filter" },
  {
    Id: USAGE_PROVIDERS_ID,
    Title: "Usage providers",
    Page: "providers",
    Description:
      "usage sources CLIProxyAPI CLI proxy hub quota subscription limits management key add remove",
  },
  {
    Id: TEXT_GENERATORS_ID,
    Title: "Text generators",
    Page: "providers",
    Description:
      "model api api key openai openrouter anthropic ollama lm studio custom endpoint base url thread titles commit messages",
  },
  { Id: "projectName", Title: "Name", Page: "projects", Description: "Project name" },
  {
    Id: "projectIcon",
    Title: "Project icon",
    Page: "projects",
    Description: "emoji monogram image file",
  },
  { Id: "projectPin", Title: "Pin", Page: "projects", Description: "Pinned projects" },
  { Id: "projectArchive", Title: "Archive", Page: "projects", Description: "Archive project" },
  { Id: "removeProject", Title: "Remove project", Page: "projects", Description: "Delete" },
  {
    Id: PROJECT_REPOSITORIES_ID,
    Title: "Repositories",
    Page: "projects",
    Description: "tracked folders multi repo workspace code-workspace rescan add folder",
  },
  {
    Id: DEFAULT_ACTIONS_ID,
    Title: "Default actions",
    Page: "projects",
    Description: "commands scripts setup run dev server checkout worktree",
  },
  { Id: "keybindings", Title: "Keybindings", Page: "keybindings", Description: "Shortcuts keys" },
  {
    Id: "voiceDestination",
    Title: "Transcribe with",
    Page: "voice",
    Description: "Microphone dictation speech audio destination",
  },
  { Id: "voiceModel", Title: "Model", Page: "voice", Description: "Speech transcription download" },
  {
    Id: "speechModels",
    Title: "Transcription models",
    Page: "voice",
    Description:
      "Speech voice stt download whisper parakeet canary moonshine accuracy speed benchmark languages",
  },
  {
    Id: "speechDictionary",
    Title: "Your dictionary",
    Page: "voice",
    Description: "Dictation words names terms spelling vocabulary aliases",
  },
  {
    Id: "speechSharedDictionary",
    Title: "Shared dictionary",
    Page: "voice",
    Description: "Dictation words names terms spelling vocabulary everyone project",
  },
  {
    Id: "speechCleanup",
    Title: "Clean up transcripts",
    Page: "voice",
    Description: "Dictation post-processing punctuation instructions model correction cue",
  },
  {
    Id: "voiceMicrophone",
    Title: "Microphone",
    Page: "voice",
    Description: "Dictation audio input device order preferred",
  },
  {
    Id: "microphoneTest",
    Title: "Test microphone",
    Page: "voice",
    Description: "Record play back level meter",
  },
  {
    Id: "dictationShortcut",
    Title: "Dictation shortcut",
    Page: "voice",
    Description: "Hold to talk push to talk toggle auto",
  },
  {
    Id: "voiceRawAudio",
    Title: "Raw audio",
    Page: "voice",
    Description: "Attach a voice recording message instead of transcribing it",
  },
  {
    Id: SNOOZE_OPTIONS_ID,
    Title: "Snooze options",
    Page: "threads",
    Description: "Snooze presets times later tonight tomorrow next week remind",
  },
  { Id: SCHEDULED_TASKS_ID, Title: "Scheduled tasks", Page: "scheduled-tasks", Description: "" },
  {
    Id: NETWORK_ACCESS_ID,
    Title: "Network access",
    Page: "access",
    Description: "expose backend remote pairing local machine interfaces host restart",
  },
  {
    Id: T3_CONNECT_ID,
    Title: "T3 Connect",
    Page: "access",
    Description:
      "managed tunnel cloud other devices remote publish agent activity hold webhooks while offline require approval for new devices",
  },
  {
    Id: MCP_URL_ID,
    Title: "MCP URL",
    Page: "access",
    Description: "outside agents chatgpt claude codex hosted bot oauth server address copy",
  },
  {
    Id: PREVIEW_TUNNEL_ID,
    Title: "Preview tunnel",
    Page: "access",
    Description:
      "localhost loopback port forwarding open on this device browser tabs stream security",
    Capability: "previewTunnelSetting",
  },
  {
    Id: AUTHORIZED_CLIENTS_ID,
    Title: "Authorized clients",
    Page: "access",
    Description:
      "connections server access permissions scope pairing links qr code sessions revoke devices",
  },
  {
    Id: SECRET_PROVIDERS_ID,
    Title: "Secret providers",
    Page: "secrets",
    Description: "1password vault credentials api key add new op cli account",
  },
  {
    Id: MCP_SERVERS_ID,
    Title: "MCP servers",
    Page: "tools",
    Description:
      "tools mcp server remove sign out oauth gateway connector token revoke allowed approvals",
  },
  {
    Id: USE_DEVICES_ID,
    Title: "Use devices",
    Page: "devices",
    Description: "device hub simulator emulator ios android install start version",
  },
  {
    Id: AGENT_DEVICES_ID,
    Title: "Agents can use devices",
    Page: "devices",
    Description: "allow simulator emulator ios android drive tools sessions",
  },
  {
    Id: DEVICE_SOURCES_ID,
    Title: "Device sources",
    Page: "devices",
    Description:
      "device hosts ssh remote mac mini identity key connection eas expo cloud simlock pool gateway local simulators",
  },
  {
    Id: LOCAL_SIMULATORS_ID,
    Title: "Local simulators",
    Page: "devices",
    Description: "simulator support xcode android studio sdk avd runtime",
  },
  {
    Id: VERSION_CONTROL_ID,
    Title: "Source control",
    Page: "source-control",
    Description:
      "Version control git jujutsu hosting integrations credentials scan server environment",
  },
  {
    Id: ISSUE_TRACKERS_ID,
    Title: "Issue trackers",
    Page: "source-control",
    Description: "linear jira issues tracker team api key connect bind project",
  },
  ...HOST_SEARCH_ITEMS,
  {
    Id: PROVIDER_HEALTH_ID,
    Title: "Health check interval",
    Page: "providers",
    Description: "refresh provider status versions models background seconds",
  },
  {
    Id: BACKGROUND_ACTIVITY_ID,
    Title: "Background activity",
    Page: "maintenance",
    Description:
      "balanced performance battery saver advanced git fetch interval provider health refresh host power monitor idle policy",
  },
  {
    Id: DELETE_NOW_ID,
    Title: "Delete now",
    Page: "maintenance",
    Description: "storage cleanup run now results report removed kept failed",
    Capability: "storageCleanupRun",
  },
  {
    Id: DIAGNOSTICS_ID,
    Title: "Diagnostics",
    Page: "maintenance",
    Description:
      "logs traces processes resource history failures spans cpu memory live processes latest failures most common failures slowest spans top span names resource monitor host & collection resource timeline live process tree instrumented application i/o",
  },
  {
    Id: TELEMETRY_EXPORT_ID,
    Title: "OpenTelemetry export",
    Page: "diagnostics",
    Description: "otel otlp telemetry export endpoints logs traces metrics grafana",
  },
  {
    Id: ARCHIVED_THREADS_ID,
    Title: "Archived threads",
    Page: "archived",
    Description: "Unarchive",
  },
  { Id: "version", Title: "Version", Page: "about", Description: "Current version" },
  { Id: "mobileApp", Title: "Mobile app", Page: "about", Description: "Phone or tablet" },
  { Id: "privacyPolicy", Title: "Privacy policy", Page: "about", Description: "Legal" },
  {
    Id: "openSourceLicenses",
    Title: "Open source licenses",
    Page: "about",
    Description: "Legal Third-party notices",
  },
];

/** Each row settings search finds, with the row's own id beside the one a result goes to. */
export function settingsSearchRows(): (ISettingsSearchItem & { RowId: string })[] {
  const rows = Object.entries(SETTINGS_SECTIONS).flatMap(([page, sections]) =>
    sections.flatMap((section) =>
      sectionRows(section).map((row) => ({
        RowId: row.Id,
        Id: row.SearchId ?? row.Id,
        Title: row.SearchTitle ?? row.Title,
        Page: page as ISettingsPageId,
        ...(row.Capability === undefined ? {} : { Capability: row.Capability }),
        Words: [section.Title, typeof row.Description === "string" ? row.Description : ""],
      })),
    ),
  );
  const others = OTHER_SEARCH_ITEMS.map(({ Description, ...item }) => ({
    ...item,
    RowId: item.Id,
    Words: [Description],
  }));
  return [...rows, ...others];
}

export const settingRows = (): ISettingRow[] =>
  Object.values(SETTINGS_SECTIONS).flatMap((sections) => sections.flatMap(sectionRows));
