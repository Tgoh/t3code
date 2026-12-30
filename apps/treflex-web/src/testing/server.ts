import {
  AuthAdministrativeClientScopes,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  type TerminalMetadataStreamEvent,
  type TerminalSummary,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  type Action,
  type ActionContext,
  createTestRuntime,
  type Entity,
  type FailureEvent,
  fireResource,
  guids,
  type ImplementationTag,
  inFlight,
  type Runtime,
  type SelectorGenerator,
  settled,
  type Target,
  type TestRuntimeOptions,
} from "treflex";
import { createSnapshot, restoreTestRuntime } from "treflex/snapshot";
import { expect, onTestFinished } from "vite-plus/test";

import type { IColorScheme } from "../colorScheme";
import { type IEnvironment, selectThread } from "../Environment";
import type { IAddress } from "../Infrastructure/address";
import type { IChangedFilesCard } from "../Infrastructure/changedFilesMemory";
import type { IStoredAttachment, IStoredDraft } from "../Infrastructure/draftMemory";
import type { IRememberedModels } from "../Infrastructure/modelMemory";
import type { IGuideNote, INotificationShow } from "../Infrastructure/notifications";
import { changePendingKeys, settlePendingKeys } from "../Infrastructure/pendingKeys";
import type { IPreferences } from "../Infrastructure/preferences";
import type { IClosedTab } from "../Infrastructure/closedTabsMemory";
import type { IRememberedPanel } from "../Infrastructure/rightPanelMemory";
import type { IWireServerSettings } from "../Infrastructure/settings";
import type { ISideChatFork } from "../Infrastructure/sideChatForks";
import type { IRememberedTerminal } from "../Infrastructure/terminalMemory";
import type { IToastRequest } from "../Infrastructure/toasts";
import {
  type IWireHistoryPage,
  type IWireShellItem,
  type IWireThreadItem,
  wireCodec,
} from "../Infrastructure/wire";
import type { IOpenThread } from "../OpenThread";
import type { IProjectFaviconTarget } from "../projectIcon";
import { getDefaultRoot, type IRoot, load, repairRestore } from "../Root";
import type { ITerminalFont } from "../terminalFont";
import type { IAdoptedDefaults } from "../Infrastructure/themeStorage";
import { type IAppliedTheme, type IThemes, NO_THEMES, savedThemes } from "../themes";
import { closeSurfaces, type IThreadSession } from "../ThreadSession";
import type { INotificationMode } from "../threadNotifications";
import { REPLICA_WRITERS, tapReplicaWriters, THREAD_ID } from "./threadFixture";

export const ENV = "env-1";

export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const wireProvider = (
  instanceId: string,
  models: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
) => ({
  instanceId,
  driver: instanceId,
  displayName: instanceId,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-17T00:00:00.000Z",
  slashCommands: [],
  skills: [],
  models,
  ...extra,
});

export const replayProvider = (extra: Record<string, unknown> = {}) =>
  wireProvider("devReplay", [{ slug: "showcase", name: "Showcase", isDefault: true }], extra);

export const WIRE_SETTINGS = {
  ...(Schema.encodeSync(wireCodec(ServerSettings))(
    DEFAULT_SERVER_SETTINGS,
  ) as unknown as IWireServerSettings),
  providerInstances: { devReplay: { driver: "devReplay", enabled: true } },
};

export const configSnapshot = (
  providers: unknown[],
  settings: Record<string, unknown> = { ...WIRE_SETTINGS, favorites: [] },
) => ({
  version: 1,
  type: "snapshot",
  config: {
    settings,
    providers,
    keybindings: [],
    issues: [],
    keybindingsConfigPath: "/home/keybindings.json",
    availableEditors: [],
  },
});

/** The config of a server that streams a command's output. */
export const streamingConfig = () => {
  const snapshot = configSnapshot([replayProvider()]);
  const environment = { capabilities: { commandOutputStreaming: true } };
  return { ...snapshot, config: { ...snapshot.config, environment } };
};

export const inFlightOf = <S extends Entity>(
  runtime: Runtime<IRoot>,
  reading: Action<S, any[], any> | readonly Action<S, any[], any>[],
  owner: () => NoInfer<S>,
) =>
  runtime.select(function* (draft: S): SelectorGenerator<boolean> {
    return yield* inFlight(reading, draft as unknown as Target<S>);
  }, owner());

export const storedPreferences: IPreferences = {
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

type IEffectModule =
  | typeof import("../Infrastructure/access")
  | typeof import("../Infrastructure/acpRegistry")
  | typeof import("../Infrastructure/address")
  | typeof import("../Infrastructure/browserEffects")
  | typeof import("../Infrastructure/changedFilesMemory")
  | typeof import("../Infrastructure/clientActivity")
  | typeof import("../Infrastructure/closedTabsMemory")
  | typeof import("../Infrastructure/commandEffects")
  | typeof import("../Infrastructure/delay")
  | typeof import("../Infrastructure/devices")
  | typeof import("../Infrastructure/diagnostics")
  | typeof import("../Infrastructure/dictation")
  | typeof import("../Infrastructure/draftMemory")
  | typeof import("../Infrastructure/composerRequests")
  | typeof import("../Infrastructure/environmentInfo")
  | typeof import("../Infrastructure/fileTreeMemory")
  | typeof import("../Infrastructure/folderCatalog")
  | typeof import("../Infrastructure/issueDrafts")
  | typeof import("../Infrastructure/issueList")
  | typeof import("../Infrastructure/issues")
  | typeof import("../Infrastructure/licenses")
  | typeof import("../Infrastructure/maintenance")
  | typeof import("../Infrastructure/modelMemory")
  | typeof import("../Infrastructure/modeLimits")
  | typeof import("../Infrastructure/notifications")
  | typeof import("../Infrastructure/panelLayout")
  | typeof import("../Infrastructure/pendingKeys")
  | typeof import("../Infrastructure/preferences")
  | typeof import("../Infrastructure/providerSetup")
  | typeof import("../Infrastructure/pullRequestDrafts")
  | typeof import("../Infrastructure/pullRequestList")
  | typeof import("../Infrastructure/pullRequests")
  | typeof import("../Infrastructure/rightPanelMemory")
  | typeof import("../Infrastructure/scheduledTasks")
  | typeof import("../Infrastructure/settings")
  | typeof import("../Infrastructure/shellCopy")
  | typeof import("../Infrastructure/sideChatForks")
  | typeof import("../Infrastructure/sourceControlEffects")
  | typeof import("../Infrastructure/sourceControlSettings")
  | typeof import("../Infrastructure/toolsSettings")
  | typeof import("../Infrastructure/stashMemory")
  | typeof import("../Infrastructure/terminalFocus")
  | typeof import("../Infrastructure/terminalMemory")
  | typeof import("../Infrastructure/textGenerators")
  | typeof import("../Infrastructure/themeStorage")
  | typeof import("../Infrastructure/threadCopy")
  | typeof import("../Infrastructure/threadWorkspace")
  | typeof import("../Infrastructure/toasts")
  | typeof import("../Infrastructure/usageMemory")
  | typeof import("../Infrastructure/workflows");

type IExportOf<M> = M extends unknown ? M[keyof M] : never;

type IDeclaration = Extract<
  IExportOf<IEffectModule>,
  { readonly type: string; (...args: never[]): Generator }
>;

type IEffectOf<D> = D extends (...args: never[]) => Generator<infer E, unknown> ? E : never;

/**
 * Stand-ins for the app's effects, by effect type. A test answers with only the fields it reads,
 * so an answer isn't held to the effect's own type. An effect a test defines itself is `Test/…`.
 */
export type IEffectStubs = {
  [D in IDeclaration as D["type"]]?: (effect: IEffectOf<D>, action?: ActionContext) => unknown;
} & { [own: `Test/${string}`]: () => unknown };

export interface IStoredDrafts {
  Drafts: Map<string, IStoredDraft>;
  Files: Map<string, IStoredAttachment[]>;
  ChangedFiles?: Map<string, Record<string, IChangedFilesCard>>;
  RightPanels?: Map<string, IRememberedPanel>;
  ClosedTabs?: IClosedTab[];
}

export interface IConnectOptions {
  /** The thread in the address as the app loads. */
  address?: string | null;
  /** Replace the default stand-ins, or add to them. */
  commands?: IEffectStubs;
  /** Answers a request for an earlier page of a thread's history. */
  historyPage?: (cursor: string) => Promise<IWireHistoryPage>;
  /** What an earlier client on this device kept; pass another server's `stored` to reload it. */
  stored?: IStoredDrafts;
  preferences?: IPreferences;
  /** The shells the server lists as the app loads, or null before it has. */
  terminals?: TerminalSummary[] | null;
  resources?: TestRuntimeOptions["resources"];
  allowFailures?: TestRuntimeOptions["allowFailures"];
}

export type ITestServer = Awaited<ReturnType<typeof connect>>;

/**
 * The whole app loaded against stand-in effects, for a test to drive its streams by hand. The
 * test fails if an action outside `REPLICA_WRITERS` writes the replica.
 */
export async function connect({
  address: initialAddress = null,
  commands = {},
  historyPage,
  stored = { Drafts: new Map(), Files: new Map() },
  preferences = storedPreferences,
  terminals: listedTerminals = [],
  resources,
  allowFailures,
}: IConnectOptions = {}) {
  const history = {
    entries: [{ Thread: initialAddress, NewThreadIn: null, View: null }] as IAddress[],
    index: 0,
  };
  const steps = new Set<IAddress>();
  const address = {
    history,
    get thread() {
      return history.entries[history.index]!.Thread;
    },
    get newThreadIn() {
      return history.entries[history.index]!.NewThreadIn;
    },
    get view() {
      return history.entries[history.index]!.View;
    },
  };
  const terminals = new Map<string, IRememberedTerminal>();
  const toasts: IToastRequest[] = [];
  const models: IRememberedModels = { Last: null, OptionsByModel: {} };
  const device = {
    Preferences: preferences,
    Editor: null as string | null,
    Now: 0,
    Applied: [] as IColorScheme[],
    /** The theme painted last. */
    Painted: null as IAppliedTheme | null,
    Themes: copy(NO_THEMES) as Pick<IThemes, "Chosen" | "Halves" | "Published">,
    AdoptedDefaults: { Theme: null, Appearance: null } as IAdoptedDefaults,
    ThemeReset: false,
    /** The saved theme library, or null when the browser's can't be read. */
    Library: [] as readonly unknown[] | null,
    /** Whether the browser still takes what's stored. */
    Stores: true,
    Schemes: [] as IColorScheme[],
    Fonts: [] as ITerminalFont[],
    ShellFocuses: 0,
    Favicons: [] as IProjectFaviconTarget[],
    NotifyModes: [] as INotificationMode[],
    InApp: [] as boolean[],
    OnlyWhenNeeded: [] as boolean[],
    Notified: [] as INotificationShow[],
    Guides: [] as IGuideNote[],
    Opened: [] as string[],
    Visited: [] as string[],
    Filtered: [] as string[][],
    KeybindingReports: [] as unknown[][],
  };
  const sideChatForks = new Map<string, ISideChatFork>();
  const effects: IEffectStubs = {
    environmentInfo: () => ({
      Authenticated: true,
      BootstrapMethods: ["one-time-token"],
      EnvironmentId: ENV,
      Label: "Test",
      FileAttachmentLimit: null,
      UploadRoute: null,
      Hostname: "localhost",
      Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
    }),
    address: () => copy(history.entries[history.index]!),
    writeAddress: (effect) => {
      const next = copy(effect.Address);
      if (JSON.stringify(next) === JSON.stringify(history.entries[history.index])) return;
      if (!effect.Push) {
        if (steps.has(history.entries[history.index]!)) steps.add(next);
        history.entries[history.index] = next;
      } else {
        history.entries.splice(history.index + 1, Infinity, next);
        history.index += 1;
        if (effect.Step === true) steps.add(next);
      }
    },
    stepBack: () => {
      if (!steps.has(history.entries[history.index]!)) return false;
      history.index -= 1;
      void fireResource(runtime, environment(), "Device/History", {
        Address: copy(history.entries[history.index]!),
      });
      return true;
    },
    workflowRun: () => null,
    storedClientSettings: () => null,
    rememberedModels: () => models,
    rememberModel: (effect) => {
      models.Last = effect.Selection;
    },
    // Selecting a thread sends a visit.
    threadCommand: () => {},
    keepThread: () => {},
    dropThreadCopy: () => {},
    keepShell: () => {},
    dropShellCopy: () => {},
    keepOnlyCopiesOf: () => {},
    refreshVcsStatus: () => {},
    branchChanges: () => null,
    // An open thread and a new one read their project's t3.json, which this project doesn't have.
    readProjectFile: () => ({ Kind: "error", Message: "not found" }),
    // A picked project's settings read these.
    listFolders: () => [],
    scanFolders: () => [],
    layoutCommands: () => [],
    reportActivity: () => "sent",
    // Opening the Usage, Archive, Tools or Source control page reads it.
    listMcpServers: () => ({ enabled: true, servers: [] }),
    listAgentMcpServers: () => ({ Data: [], Error: null }),
    scanSourceControl: () => ({ VersionControl: [], Hosts: [] }),
    listTrackers: () => ({ trackers: [], bindings: {} }),
    usageSummary: () => ({ buckets: [], sources: [], contractVersion: 6 }),
    heldUsage: () => null,
    holdUsage: () => {},
    refreshProviders: () => {},
    rememberedFolders: () => [],
    rememberFolders: () => {},
    archivedShell: () => ({ projects: [], threads: [] }),
    licenseNotices: () => [],
    databaseNoticeDismissed: () => false,
    storedSideChatFork: (effect) => copy(sideChatForks.get(effect.ThreadId) ?? null),
    storedIssueDraft: () => null,
    storeIssueDraft: () => {},
    storedPullRequestDraft: () => null,
    storePullRequestDraft: () => {},
    storedStash: () => [],
    storeSideChatFork: (effect) => {
      if (effect.Fork !== null) sideChatForks.set(effect.ThreadId, copy(effect.Fork));
      else if (sideChatForks.get(effect.ThreadId)?.CommandId === effect.CommandId)
        sideChatForks.delete(effect.ThreadId);
    },
    dismissToast: () => {},
    composerCaret: () => null,
    typingElsewhere: () => false,
    panelIsSheet: () => false,
    browserVisits: () => [],
    changeBrowserVisits: () => [],
    ...commands,
    storedDraft: (effect) => stored.Drafts.get(effect.ThreadId) ?? null,
    storedNewThreads: () =>
      [...stored.Drafts].flatMap(([threadId, held]) =>
        held.NewThreadProjectId === null
          ? []
          : [
              {
                ThreadId: threadId,
                ProjectId: held.NewThreadProjectId,
                CreatedAt: held.CreatedAt ?? null,
                Text: held.Text,
                Files: stored.Files.get(threadId)?.length ?? 0,
                ...(held.Group === undefined ? {} : { GroupId: held.Group.id }),
              },
            ],
      ),
    storeDraft: (effect) => {
      if (effect.Draft === null) stored.Drafts.delete(effect.ThreadId);
      else stored.Drafts.set(effect.ThreadId, effect.Draft);
    },
    storedDraftFiles: (effect) => stored.Files.get(effect.ThreadId) ?? [],
    forgetPendingKeys: (effect) => changePendingKeys(effect.ThreadId, () => []),
    settlePendingKeys: (effect) =>
      settlePendingKeys(effect.ThreadId, effect.PendingIds, effect.UnansweredIds),
    storeDraftFiles: (effect) => {
      if (effect.Files.length === 0) stored.Files.delete(effect.ThreadId);
      else stored.Files.set(effect.ThreadId, effect.Files);
    },
    storedChangedFiles: (effect) => copy(stored.ChangedFiles?.get(effect.ThreadId) ?? {}),
    storeChangedFiles: (effect) => {
      stored.ChangedFiles ??= new Map();
      stored.ChangedFiles.set(effect.ThreadId, copy(effect.Cards));
    },
    rememberedPanel: (effect) => copy(stored.RightPanels?.get(effect.ThreadId) ?? null),
    rememberPanel: (effect) => {
      stored.RightPanels ??= new Map();
      if (effect.Panel === null) stored.RightPanels.delete(effect.ThreadId);
      else stored.RightPanels.set(effect.ThreadId, copy(effect.Panel));
    },
    storedClosedTabs: () => copy(stored.ClosedTabs ?? []),
    storeClosedTabs: (effect) => {
      stored.ClosedTabs = copy(effect.Tabs);
    },
    storedPreferences: () => copy(device.Preferences),
    storePreferences: (effect) => {
      device.Preferences = { ...device.Preferences, ...copy(effect.Patch) };
    },
    storedThemes: () => copy({ ...device.Themes, Saved: savedThemes(device.Library), Draft: null }),
    storedLibrary: () => copy(device.Library),
    storeThemeChoice: (effect) => {
      if (device.Stores) device.Themes = { ...device.Themes, ...copy(effect.Choice) };
      return device.Stores;
    },
    storeLibrary: (effect) => {
      if (device.Stores) device.Library = copy(effect.Stored);
      return device.Stores;
    },
    adoptedDefaults: () => copy(device.AdoptedDefaults),
    storeAdoptedDefaults: (effect) => {
      Object.assign(device.AdoptedDefaults, effect.Adopted);
    },
    takeThemeReset: () => {
      const reset = device.ThemeReset;
      device.ThemeReset = false;
      return reset;
    },
    storePublishedThemes: (effect) => {
      device.Themes.Published = copy(effect.Themes);
    },
    storedEditor: () => device.Editor,
    storeEditor: (effect) => {
      device.Editor = effect.Editor;
    },
    clockNow: () => device.Now,
    focusComposer: () => {},
    focusLandedComposer: () => {},
    toast: ({ $Type: _type, ...request }) => {
      toasts.push(request);
    },
    rememberedTerminal: (effect) => terminals.get(effect.ThreadId) ?? null,
    rememberTerminal: (effect) => {
      if (effect.Terminal === null) terminals.delete(effect.ThreadId);
      else terminals.set(effect.ThreadId, copy(effect.Terminal));
    },
  };
  // One list for both runtimes, so a restored one's ids carry on from the first's.
  const implementations = [
    guids(),
    ...Object.entries({
      ...effects,
      threadHistoryPage: (effect: { Cursor: string }) => historyPage!(effect.Cursor),
    }).map(([type, fn]) => ({ type, fn }) as ImplementationTag),
  ];
  const options = (more?: TestRuntimeOptions["resources"]) => ({
    allowFailures,
    implementations,
    resources: {
      ...resources,
      methods: {
        "Terminal/Session": {
          setLook: (_ctx: unknown, scheme: IColorScheme, font: ITerminalFont) => {
            device.Schemes.push(scheme);
            device.Fonts.push(font);
          },
          focus: () => {
            device.ShellFocuses += 1;
          },
        },
        "Device/Appearance": {
          apply: (_ctx: unknown, theme: IAppliedTheme) => {
            device.Applied.push(theme.Scheme);
            device.Painted = copy(theme);
          },
        },
        "Project/Favicons": {
          request: (_ctx: unknown, target: IProjectFaviconTarget) =>
            void device.Favicons.push(target),
        },
        "Notify/Device": {
          setMode: (
            _ctx: unknown,
            mode: INotificationMode,
            inApp: boolean,
            onlyWhenNeeded: boolean,
          ) => {
            device.NotifyModes.push(mode);
            device.InApp.push(inApp);
            device.OnlyWhenNeeded.push(onlyWhenNeeded);
          },
          show: (_ctx: unknown, note: INotificationShow) => void device.Notified.push(note),
          guide: (_ctx: unknown, note: IGuideNote) => void device.Guides.push(copy(note)),
          opened: (_ctx: unknown, threadId: string) => void device.Opened.push(threadId),
          visited: (_ctx: unknown, threadIds: string[]) => void device.Visited.push(...threadIds),
          filtered: (_ctx: unknown, threadIds: string[]) => void device.Filtered.push(threadIds),
        },
        "Keybindings/Warning": {
          report: (_ctx: unknown, ...report: unknown[]) =>
            void device.KeybindingReports.push(report),
        },
        ...resources?.methods,
        ...more?.methods,
      },
    },
  });
  const runtime = createTestRuntime<IRoot>(getDefaultRoot("Root"), options());
  const clock = runtime.provideExternal("Minute", { read: () => device.Now });
  const strayWriters = new Set<string | null>();
  tapReplicaWriters(runtime, (name) => {
    if (!REPLICA_WRITERS.has(name)) strayWriters.add(name);
  });
  onTestFinished(() => expect([...strayWriters], "actions that wrote the replica").toEqual([]));
  const failures: FailureEvent[] = [];
  runtime.on("failure", (failure) => failures.push(failure));
  await runtime.dispatch(load, runtime.state);
  await settled();
  const environment = () => runtime.state.Environments[0] as IEnvironment;
  const sendConfig = (Item: Record<string, unknown>) =>
    fireResource(runtime, environment(), "Server/Config", { Item: Item as never });
  const sendTerminals = async (Item: TerminalMetadataStreamEvent) => {
    await fireResource(runtime, environment(), "Terminal/List", { Item });
    await settled();
  };
  const followsTerminals = runtime.resources().some((row) => row.key === "Terminal/List");
  if (listedTerminals !== null && followsTerminals)
    await sendTerminals({ type: "snapshot", managerId: "manager-1", terminals: listedTerminals });
  await sendConfig(configSnapshot([replayProvider()]));
  expect(environment().Replica.Providers).toHaveLength(1);
  if (initialAddress !== null) expect(address.thread).toBe(initialAddress);
  else expect(runtime.resources().some((row) => row.key === "Shell/Stream")).toBe(true);
  const session = (threadId = THREAD_ID) =>
    environment().Local.ThreadSessions[threadId] as IThreadSession;
  const thread = () => environment().Replica.OpenThreads[THREAD_ID] as IOpenThread;
  const envId = () => environment().$Id;
  const openId = () => thread().$Id;
  const shellId = () => environment().Replica.Shell.$Id;
  /** Moves through the history as the back (-1) and forward (1) buttons do. */
  const go = async (delta: number) => {
    history.index += delta;
    await fireResource(runtime, environment(), "Device/History", {
      Address: copy(history.entries[history.index]!),
    });
    await settled();
  };
  return {
    runtime,
    /** Restores a snapshot of this runtime as a reload would, with `more` as the reopened resources. */
    restore: (more?: TestRuntimeOptions["resources"]) =>
      restoreTestRuntime<IRoot>(createSnapshot(runtime), {
        rootId: "Root",
        options: {
          ...options(more),
          setup: (restored) => {
            restored.provideExternal("Minute", { read: () => device.Now });
            tapReplicaWriters(restored, (name) => {
              if (!REPLICA_WRITERS.has(name)) strayWriters.add(name);
            });
          },
        },
        repair: repairRestore,
      }),
    takeFailures: () => failures.splice(0),
    takeToasts: () => toasts.splice(0),
    clock,
    address,
    go,
    terminals,
    models,
    device,
    stored,
    environment,
    session,
    thread,
    envId,
    sessionId: (threadId = THREAD_ID) => session(threadId).$Id,
    terminalId: (threadId = THREAD_ID) => session(threadId).Terminal.$Id,
    terminalShellId: (terminalId = "term-1", threadId = THREAD_ID) =>
      session(threadId).Terminal.Shells[terminalId]!.$Id,
    openId,
    shellId,
    /** Closes the right panel's tab in front, as its own close button does. */
    closeFront: (threadId = THREAD_ID) => {
      const held = session(threadId);
      return runtime.dispatch(closeSurfaces, held.$Id, [held.Panels.Right.FrontId!]);
    },
    open: () => runtime.dispatch(selectThread, envId(), THREAD_ID),
    sendThread: (Item: IWireThreadItem) =>
      fireResource(runtime, openId(), "Thread/Stream", { Item }),
    sendShell: (Item: IWireShellItem) => fireResource(runtime, shellId(), "Shell/Stream", { Item }),
    dropShell: () => fireResource(runtime, shellId(), "Shell/Stream", { Resubscribing: true }),
    sendConfig,
    sendTerminals,
    disposed: (id: string) =>
      new Promise<void>((resolve) => {
        runtime.on("record", (record) => {
          if (record.kind === "entity:dispose" && record.entityId === id) resolve();
        });
      }),
  };
}
