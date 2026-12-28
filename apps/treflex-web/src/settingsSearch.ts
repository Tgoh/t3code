import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { STATIC_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { normalizeSearchText } from "@t3tools/shared/searchRanking";

import { commandLabel } from "./keybindingRows";
import { type ISettingsSearchItem, settingsPageOf, settingsSearchRows } from "./settingsPages";

const HOST_LABELS = sourceControlClients.definitions.map(({ label }) => label).join(" ");
const HOST_TERMS = sourceControlClients.definitions
  .flatMap(({ label, searchKeywords }) => [label, ...(searchKeywords ?? [])])
  .join(" ");
const PROJECT_CLEANUP =
  "worktree cleanup disk storage automatic delete deleted archived threads old inactive merged settled unchanged worktrees retention days project inherit off custom";

/** Stock's other words for a setting, by row id, from settingsSearch.ts in apps/web. */
export const TERMS: Readonly<Record<string, string>> = {
  addProjectBaseDirectory: "new projects base directory folder browser path home",
  agentFeedback: "report bug problem t3 team send feedback agents tools automatic when i ask",
  appearanceContrast: "colors borders interface",
  archivedThreads: "restore reopen deleted history projects",
  autoResumeLimitedThreads: "usage quota rate limit reset recover continue",
  backgroundCompactionEnabled:
    "beta compact compaction context window summarize pause codex claude pi opencode",
  backgroundActivity:
    "automatic remote branch refresh background credentials security keys seconds",
  boringSidebarEnabled: "beta folders project tree classic sidebar",
  boringSidebarMultilineRows:
    "beta boring sidebar folder rows multiline branch pull request details",
  branchNameInstructions: "branches semantic custom prompt instructions feat fix refactor chore",
  branchNamePrefix: "branches static semantic prefix custom",
  branchNamingMode:
    "branches static semantic prefix custom prompt instructions feat fix refactor chore",
  broadcastMode: "streaming screen sharing privacy secrets",
  browserArtifactsAfterDays: "disk storage screenshots captures cleanup retention",
  browserAutoShowFloatingPreview: "agent opens browser device simulator pop into view hide",
  browserLinkTarget: "links default browser in-app browser external open",
  browserSearchEngine: "address bar duckduckgo google bing brave kagi ecosia custom url",
  chatWidth: "wide full width column layout messages composer monitor",
  colorScheme: "appearance light dark system mode",
  composerRichTextEnabled: "composer rich text tiptap bold italic markdown styled wysiwyg",
  confirmTerminalClose: "confirmations ask before delete stop process shell console history",
  confirmThreadArchive: "confirmations ask before thread second click inline action",
  confirmThreadDelete: "confirmations ask before thread chat history",
  confirmThreadUnpin: "confirmations ask before thread pinned section",
  continueThreadsAfterServerUpdate:
    "resume running active interrupted work restart reboot machine crash desktop update automatically",
  defaultAutoPull: "auto pull default branch current checkout fast forward upstream",
  defaultModelSelection: "new thread project provider reasoning effort",
  defaultRuntimeMode:
    "new thread default runtime mode supervised approvals auto accept edits full access",
  defaultThreadEnvMode: "new threads default workspace mode draft local worktree",
  deleteOldToolCalls: "beta database size disk storage cleanup retention tool output reasoning",
  dictationShortcut: "speech voice keyboard hotkey hold toggle auto",
  diffColorScheme: "red green blue orange additions deletions changes counts palette colorblind",
  diffFilesCollapsed: "collapsed expanded collapse expand files pull request pr code tab",
  diffIgnoreWhitespace: "diff ignore spaces edits default",
  diffLayout: "stacked split side by side unified inline view",
  effortDisplay: "reasoning effort thinking bars graph word label level composer",
  enableAgentBrowserAccess:
    "allow disable enable open drive preview tools sessions project override",
  enableProviderUpdateChecks:
    "installed cli versions newer available codex claude cursor grok fx kiro opencode",
  environmentIdentificationMode: "dev nightly latest channel artwork pill label hide none",
  fallbackModelSelection: "fallback agent provider out of usage new threads",
  fastWorktreeCheckout: "beta fast worktree checkout clone apfs copy-on-write cache macos speed",
  fileLinkOpenTarget: "click file path chip preview dialog popup modal right panel side panel",
  followChangeRequestTemplates:
    "commits & pull requests repository pr merge request change request description structure",
  followUpBehavior: "follow-ups queue steer running turn send default behavior composer",
  fontFamilyCode: "typography family size monospace code font code blocks diffs file previews",
  fontFamilyComposer: "typography family size composer input",
  fontFamilySans: "typography family size system sans",
  fontFamilyTerminal: "typography family size monospace output",
  ghqCloneLayout: "new projects ghq clone destination host owner repository root layout",
  glassOpacity: "transparent transparency solid menus dialogs composer",
  guestSharingEnabled: "beta share guest invite link teammate watch t3 connect tunnel",
  htmlPreviewWidth: "wide full width inline page render chart dashboard artifact centered",
  idleCompaction: "claude context compaction idle cache tokens usage summary resume",
  inAppNotificationsEnabled: "notification toast popup completion input approval failure",
  keepAwakeWhileAgentsWork: "caffeinate sleep prevent stay awake power laptop lid inhibit",
  keybindings: "keyboard shortcuts hotkeys commands bindings json",
  logsAfterDays: "disk storage cleanup retention",
  mathRenderingEnabled: "latex tex katex equations formulas markdown",
  mcpGatewayEnabled: "beta mcp server gateway sign in oauth token claude codex connector proxy",
  microphoneTest: "test mic audio playback loopback record input level",
  mobileApp: "phone tablet iphone ipad ios android app store google play qr",
  navigationEntries: "hide show sidebar tabs pull requests issues",
  newWorktreesStartFromOrigin:
    "creation new worktrees start remote origin latest fetched branch local",
  notificationMode: "notification sound alert completion input approval desktop",
  notificationsOnlyWhenNeeded:
    "notification sound quiet completion finished approval input failure",
  openSourceLicenses: "legal third-party notices",
  openThreadsAtLastUserMessage:
    "scroll position anchor jump bottom end last message reply start reading",
  privacyPolicy: "legal telemetry analytics usage data tracking opt out",
  proactivePanelsEnabled:
    "proactive automatically open subagents agents diff pull request pr right panel agent completion",
  projectActions: "commands scripts setup run dev server checkout worktree t3.json import",
  projectIcon: "project overview name icon emoji image",
  projectName: "project overview",
  projectPin: "project overview pinned projects come first in project pickers",
  providerHealthInterval:
    "health check refresh availability versions auth state models background probes seconds off",
  providers:
    "chatgpt account agents cli codex claude cursor grok fx kiro opencode antigravity google sign in sign out install subscription instances authentication api key models configuration binary path config directory codex_home shadow home endpoint arguments environment variables display name accent color custom favorite hidden auto compact native sessions import resume",
  pullRequestLinksOpenInApp: `pr commit links ${HOST_LABELS} browser external click default pull request view panel`,
  pullRequestMergeMethod: "pull request merge squash rebase last selected",
  removeAgentCreditsOnMerge: `pull request ${HOST_LABELS} squash co-authored-by attribution claude codex generated`,
  removeProject: "project overview checkout remove delete",
  resizeImageAttachments:
    "downscale scale 2000px original full resolution photo screenshot upload composer",
  responseStreamingMode: "output token paragraph buffered wait turn legacy",
  reviewGuideInstructions: "pull request pr guided review guide preferences taste prompt custom",
  reviewGuideModelSelection: "pull request pr guided review guide brief maintainer",
  reviewGuidesEnabled:
    "commits & pull requests pull request pr guided review guide tour beta experimental",
  screenReaderAnnouncements:
    "accessibility a11y screen reader nvda jaws voiceover orca narrator speech announce read aloud messages activity steps",
  screenReaderWindowTitle:
    "accessibility a11y screen reader nvda jaws voiceover orca narrator window title tab title alt tab taskbar thread status order working approval",
  sendShortcut: "enter return command ctrl multiline prompt new line composer",
  separateFonts: "typography advanced prompt code terminal font family size individually",
  sharedPanelWidth: "right side panel diff changes browser resize size every all threads",
  showSkillsInSlashMenu: "command menu dollar $ slash /",
  sideThreadOpenTarget:
    "subagent side chat linked thread click right panel side panel main view command ctrl middle click",
  sidebarAutoSettleAfterDays: "thread timeout activity sidebar",
  sidebarAutoSettleEnabled: "sidebar inactivity days no activity automatically",
  sidebarAutoSettleKeepPullRequests: "pull request inactivity auto-settle merge close sidebar",
  sidebarAutoSettleOnMerge: "pull request merge closed automatically sidebar",
  sidebarProjectGroupingMode: "combine matching repositories environments sidebar",
  sidebarProjectSortOrder: "sort projects sidebar manual created recent",
  sidebarThreadGroupTint: "beta thread group tint colour background highlight sidebar",
  sidebarWorkingShelfEnabled: "hide fold running monitoring threads inbox sidebar shelf",
  simlockDeviceHostsEnabled:
    "beta alpha simlock callstack simulator emulator ios android pool lease gateway",
  snoozeLimitedThreads: "usage quota rate limit reset wake recover continue",
  sourceControl: `version control git ${HOST_TERMS} hosting integrations credentials scan server environment`,
  sourceControlWriterModelSelection:
    "commits & pull requests override generated commit change request pr titles descriptions branch bookmark",
  sourceControlWritingStyle:
    "commits & pull requests repository conventions conventional commits custom instructions commit messages change pr pull request merge request titles descriptions body style prompt write my own",
  speechCleanup: "speech transcription polish clean provider prompt post-processing",
  speechDictionary: "speech voice transcription vocabulary names glossary alias",
  speechRemoveFillerWords: "voice speech transcription hesitation um uh cleanup",
  speechSharedDictionary:
    "project dictionary speech voice transcription vocabulary shared team environment glossary",
  speechSilenceFiltering: "voice speech vad silero pauses noise",
  speechStreaming: "speech voice stt advanced native live preview batch after stopping slow lag",
  textGenerationModelSelection: "generated thread titles source control content default provider",
  theme: "colors & themes appearance colors palette custom import",
  threadDetailsItems:
    "customize show hide panel card environment editor scripts branch pull request git changes servers automations lineage usage limits 5 hour weekly quota tokens context window",
  threadGroupsEnabled:
    "beta group related threads sidebar machines add to group move to group organize by topic projects forks subagents",
  threadTitleInstructions: "generated thread titles prompt custom style naming rename regenerate",
  timestampFormat: "timestamp clock locale system browser os 12 hour 24 hour",
  toolCallVisibility:
    "hide tool calls commands edits searches work log activity quiet chat zen final answers only",
  usageLimitsShowUsed: "usage limits bars direction used remaining quota percent",
  version: "about check for updates download install upgrade release",
  voiceDestination:
    "send microphone audio dictation destination speech voice stt transcription environment machine consent privacy cloud openai grok openrouter",
  voiceMicrophone: "mic input audio device order priority preferred",
  wordWrap: "long lines code blocks diffs file previews",
  workflowSkippedRunsKept: "workflow history retention delete old skipped runs webhook",
  workflowsEnabled: "beta workflow durable runs automation steps schedule webhook folder",
  worktreeAfterDays: PROJECT_CLEANUP,
  worktreeKeepWhen:
    "any local files uncommitted changes edited tracked files ignored env build output cleanup",
  worktreeOnDelete: PROJECT_CLEANUP,
  worktreeOnMerge: PROJECT_CLEANUP,
  worktreeSettledAfterDays: PROJECT_CLEANUP,
  worktreeSubmodules: "creation git submodule init recursive top-level none worktree t3.json",
  worktreeUnchanged: PROJECT_CLEANUP,
  worktreesDirectory: "creation worktree location folder directory path drive external disk",
};

/** The setting id of a command's first row on the Keybindings page. */
export const keybindingSettingId = (command: string) => `keybinding-${command}`;

// Follows KEYBINDING_SEARCH_ITEMS in settingsSearch.ts.
const keybindingItems = (): ISettingsSearchItem[] =>
  STATIC_KEYBINDING_COMMANDS.map((command) => ({ command, label: commandLabel(command) }))
    .toSorted((left, right) => left.label.localeCompare(right.label))
    .map(({ command, label }) => ({
      Id: keybindingSettingId(command),
      Title: label,
      Page: "keybindings",
      Secondary: true,
      Words: [
        command,
        ...DEFAULT_KEYBINDINGS.filter((rule) => rule.command === command).map(({ key }) => key),
      ],
    }));

export function settingsSearchItems(): ISettingsSearchItem[] {
  const rows = settingsSearchRows().map(({ RowId, ...item }) => {
    const terms = TERMS[RowId];
    return terms === undefined ? item : { ...item, Words: [...item.Words, terms] };
  });
  return [...rows, ...keybindingItems()].map((item) => ({
    ...item,
    Words: [item.Title, settingsPageOf(item.Page)?.Label ?? "", ...item.Words].map(
      normalizeSearchText,
    ),
  }));
}

function titleRank(title: string, query: string, words: readonly string[]): number {
  if (title === query) return 5;
  if (title.startsWith(query)) return 4;
  if (title.includes(query)) return 3;
  return words.every((word) => title.includes(word)) ? 2 : 0;
}

/** The items that have every word of the query: the closest titles first, single commands last. */
export function searchSettings(
  items: readonly ISettingsSearchItem[],
  query: string,
): ISettingsSearchItem[] {
  const phrase = normalizeSearchText(query);
  if (phrase === "") return [];
  const words = phrase.split(" ");
  return items
    .flatMap((item) => {
      if (!words.every((word) => item.Words.some((held) => held.includes(word)))) return [];
      const whole = item.Words.some((held) => held.includes(phrase)) ? 1 : 0;
      const rank = Math.max(titleRank(normalizeSearchText(item.Title), phrase, words), whole);
      return [{ item, rank }];
    })
    .toSorted(
      (left, right) =>
        Number(left.item.Secondary ?? false) - Number(right.item.Secondary ?? false) ||
        right.rank - left.rank,
    )
    .map(({ item }) => item);
}
