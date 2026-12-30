import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import { unansweredUsageAccessRequests } from "@t3tools/client-runtime/state/usage-access";
import {
  applyServerProviderCheckStamps,
  applyUsageLimitSourceCheckStamps,
  AuthAccessReadScope,
  AuthDiagnosticsReadScope,
  AuthProvidersManageScope,
  AuthRelayReadScope,
  AuthSettingsWriteScope,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerSettings,
  sessionGrantsScope,
  type UsageAccessRequest,
  worstHostPressureLevel,
} from "@t3tools/contracts";
import { DEFAULT_SNOOZE_PRESETS, type SnoozePresetSetting } from "@t3tools/contracts/settings";
import {
  attempt,
  entity,
  generateGuid,
  type ActionGenerator,
  type OpenGenerator,
  type SelectorGenerator,
  open,
  parallelSettled,
  resource,
  handOff,
  action,
  select,
} from "treflex";

import { getDefaultAccessPage, type IAccessPage, openAccess } from "./AccessPage";
import { getDefaultArchivePage, type IArchivePage, loadArchived } from "./ArchivePage";
import { type IDetailsItem, withDetailsItem } from "./detailsItems";
import { getDefaultDevicesPage, type IDevicesPage, openDevices } from "./DevicesPage";
import {
  checkEndpointsInUse,
  getDefaultDiagnosticsPage,
  type IDiagnosticsPage,
  openDiagnostics,
} from "./DiagnosticsPage";
import { followLive, type IEnvironment } from "./Environment";
import { land } from "./homeDraft";
import { uninstallAcpAgentEffect } from "./Infrastructure/acpRegistry";
import {
  type IAddress,
  type IAddressView,
  type IIssuesView,
  type IPullsView,
  stepBackEffect,
  writeAddressEffect,
} from "./Infrastructure/address";
import type { IIssueReference } from "./Infrastructure/issues";
import { acceptAgentSignInEffect } from "./Infrastructure/providerSetup";
import {
  checkProvidersEffect,
  type IWireClientSettings,
  type IWireInstanceMutation,
  type IWireSettingsPatch,
  refreshProvidersEffect,
  saveProviderInstanceEffect,
  saveSecretSettingsEffect,
  storeClientSettingsEffect,
  storedClientSettingsEffect,
  updateProviderEffect,
  updateServerSettingsEffect,
} from "./Infrastructure/settings";
import { ServerError, serverFailure } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { leaveIssues, openIssues, restoredIssues, selectedIssue } from "./IssuesPage";
import { placePageIssue, placePagePull } from "./PagePanel";
import { getDefaultLicensesPage, type ILicensesPage, loadLicenses } from "./LicensesPage";
import { followStorage, getDefaultMaintenancePage, type IMaintenancePage } from "./MaintenancePage";
import {
  getDefaultScheduledTasksPage,
  type IScheduledTasksPage,
  openScheduledTasks,
} from "./ScheduledTasksPage";
import {
  getDefaultSourceControlPage,
  type ISourceControlPage,
  openSourceControl,
} from "./SourceControlPage";
import { setPreferences } from "./Preferences";
import { followPanels } from "./ProactivePanels";
import { leavePulls, openPulls, restoredPulls, selectedPull } from "./PullRequestsPage";
import {
  isProviderUpdateActive,
  type IProviderUpdateRun,
  type IProviderUpdateTarget,
  type IWireProvider,
  oneClickUpdates,
  providerUpdateToast,
} from "./providerUpdates";
import type { IWireServerConfigEvent } from "./Infrastructure/serverConfigStream";
import { instanceBadges, modelFavoritesOf, providerOptions } from "./modelOptions";
import {
  type IInstanceRemoval,
  type IWireInstance,
  modelFavoritePatch,
  usageAccessWrite,
} from "./providerSettings";
import { reconcile } from "./rows";
import { notifyChanges, visitShown } from "./Shell";
import { builtSettingsPage, type ISettingWrite } from "./settingsPages";
import {
  chooseNotificationModeEffect,
  type INotificationPermission,
} from "./Infrastructure/notifications";
import { applyTerminalLook } from "./Terminal";
import type { INotificationMode } from "./threadNotifications";
import { closeDetailsPopover, followCheckout } from "./ThreadSession";
import type { ITimestampFormat } from "./timestamps";
import { followServers, getDefaultToolsPage, type IToolsPage } from "./ToolsPage";
import {
  getDefaultUsagePage,
  type IUsagePage,
  loadUsage,
  usageDays,
  usageMetric,
  usageScan,
} from "./UsagePage";
import { loadModels } from "./VoiceModels";
import { type IRunPane, paneView } from "./workflowPane";
import {
  closeRuns,
  getDefaultWorkflowsPage,
  type IWorkflowsPage,
  leaveFile,
  openRuns,
  showPlace,
} from "./WorkflowsPage";

/**
 * Writes the selection and page to the address. A push adds a back-button entry, unless the
 * address already holds them, as it does after a back or forward. A step is a push that
 * `stepBackEffect` can undo.
 */
export function* syncAddress(draft: IEnvironment, push: boolean | "step" = true): ActionGenerator {
  const view = draft.Local.View;
  yield* writeAddressEffect({
    Address: addressOf(draft, draft.Local.SelectedThreadId, view === null ? null : { ...view }),
    Push: push !== false,
    ...(push === "step" ? { Step: true } : {}),
  });
}

export function addressOf(
  draft: IEnvironment,
  threadId: string | null,
  view: IAddressView | null,
): IAddress {
  const newThreadIn = draft.Local.ThreadSessions[threadId ?? ""]?.NewThreadProjectId ?? null;
  return threadId === null || newThreadIn === null
    ? { Thread: threadId, NewThreadIn: null, View: view }
    : { Thread: null, NewThreadIn: newThreadIn, Draft: threadId, View: view };
}

export const openView = action(function* openView(
  draft: IEnvironment,
  view: IAddressView | null,
): ActionGenerator {
  const covered = draft.Local.View !== null;
  yield* showView(draft, view);
  yield* syncAddress(draft);
  yield* land(draft);
  const selected = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (selected !== undefined) yield* handOff(followCheckout(selected));
  if (covered && view === null) yield* handOff(visitShown(draft.Replica.Shell, { Again: true }));
});

const paneOf = (view: IAddressView | null) => (view?.Kind === "workflows" ? view.Pane : null);
const fileOf = (view: IAddressView | null) => (view?.Kind === "workflows" ? view.File : null);

/** Opens or closes a page without the visit closing one makes, for a caller that shows a thread. */
export function* showView(draft: IEnvironment, view: IAddressView | null): ActionGenerator {
  const next: IAddressView | null =
    view?.Kind === "settings" ? { Kind: "settings", Page: builtSettingsPage(view.Page) } : view;
  const pane = paneOf(draft.Local.View);
  const file = fileOf(draft.Local.View);
  if (fileOf(next) !== file) yield* leaveFile(draft, file);
  if (next?.Kind === "issues") draft.Local.View = yield* placeIssues(draft, next);
  else if (next?.Kind === "pulls") draft.Local.View = yield* placePulls(draft, next);
  else draft.Local.View = next;
  yield* handOff(followPanels(draft));
  const { IssuesPage: issues, PullRequestsPage: pulls } = draft.Local;
  if (next?.Kind !== "issues" && issues?.Shown === true) yield* handOff(leaveIssues(issues));
  if (next?.Kind !== "pulls" && pulls?.Shown === true) yield* handOff(leavePulls(pulls));
  const workflows = draft.Local.WorkflowsPage;
  if (yield* placePages(draft, next)) yield* loadPages(draft);
  if (paneOf(next) !== pane) {
    const page = draft.Local.WorkflowsPage;
    if (page !== null) page.LostPane = null;
    yield* followLive(draft);
  }
  if (next === null) return;
  if (next.Kind === "workflows" && workflows !== null) {
    yield* followWorkflows(draft);
    yield* handOff(showPlace(workflows, { ...next }));
    return;
  }
  const covered = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (covered !== undefined) yield* handOff(closeDetailsPopover(covered));
  yield* handOff(loadSettings(draft));
  if (
    next.Kind === "settings" &&
    next.Page === "voice" &&
    draft.Local.Preferences.VoiceDestination === "server"
  )
    yield* handOff(loadModels(draft.Local.Dictation));
}

/** Makes the Issues page once and keeps it, and gives the view the issue it opens on. */
function* placeIssues(
  draft: IEnvironment,
  { Selected }: IIssuesView,
): ActionGenerator<IIssuesView> {
  draft.Local.IssuesPage ??= yield* restoredIssues(draft.EnvironmentId);
  const page = draft.Local.IssuesPage;
  if (Selected !== null) yield* placePageIssue(page.Panel, Selected, null, Selected.Key);
  yield* handOff(openIssues(page, draft.Replica.Config !== null));
  return { Kind: "issues", Selected: selectedIssue(page) };
}

/** Opens the Issues page on an issue, for a link clicked on a page that can't show one. */
export const openIssueOnPage = action(function* openIssueOnPage(
  draft: IEnvironment,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  draft.Local.IssuesPage ??= yield* restoredIssues(draft.EnvironmentId);
  yield* placePageIssue(draft.Local.IssuesPage.Panel, reference, url, displayKey);
  yield* openView(draft, { Kind: "issues", Selected: reference });
});

/** Whether the server can list issues, or null until its config is read. */
export function* issuesOn(draft: IEnvironment): SelectorGenerator<boolean | null> {
  const environment = draft.Replica.Config?.environment;
  return environment === undefined ? null : environment.capabilities.issues === true;
}

/** Makes the Pull requests page once and keeps it, and gives the view the pull request it opens on. */
function* placePulls(draft: IEnvironment, { Selected }: IPullsView): ActionGenerator<IPullsView> {
  draft.Local.PullRequestsPage ??= yield* restoredPulls(draft.EnvironmentId);
  const page = draft.Local.PullRequestsPage;
  if (Selected !== null) yield* placePagePull(page.Panel, Selected, null);
  yield* handOff(openPulls(page));
  return { Kind: "pulls", Selected: selectedPull(page) };
}

/** Makes the shown page's entity and removes the other's, returning whether it made one. */
function* placePages(draft: IEnvironment, view: IAddressView | null): ActionGenerator<boolean> {
  const local = draft.Local;
  const usage = view?.Kind === "usage";
  const archive = view?.Kind === "settings" && view.Page === "archived";
  if (!usage && local.UsagePage !== null) local.UsagePage = null;
  if (!archive && local.ArchivePage !== null) local.ArchivePage = null;
  const sourceControl = view?.Kind === "settings" && view.Page === "source-control";
  if (!sourceControl && local.SourceControlPage !== null) local.SourceControlPage = null;
  const licenses = view?.Kind === "settings" && view.Page === "open-source-licenses";
  if (!licenses && local.LicensesPage !== null) local.LicensesPage = null;
  const maintenance = view?.Kind === "settings" && view.Page === "maintenance";
  if (!maintenance && local.MaintenancePage !== null) local.MaintenancePage = null;
  const diagnostics = view?.Kind === "settings" && view.Page === "diagnostics";
  if (!diagnostics && local.DiagnosticsPage !== null) local.DiagnosticsPage = null;
  const tasks = view?.Kind === "settings" && view.Page === "scheduled-tasks";
  if (!tasks && local.ScheduledTasksPage !== null) local.ScheduledTasksPage = null;
  const access = view?.Kind === "settings" && view.Page === "access";
  if (!access && local.AccessPage !== null) local.AccessPage = null;
  const devices = view?.Kind === "settings" && view.Page === "devices";
  if (!devices && local.DevicesPage !== null) local.DevicesPage = null;
  const tools = view?.Kind === "settings" && view.Page === "tools";
  if (!tools && local.ToolsPage !== null) local.ToolsPage = null;
  if (view?.Kind !== "workflows" && local.WorkflowsPage !== null) local.WorkflowsPage = null;
  if (view?.Kind === "workflows" && local.WorkflowsPage === null) {
    local.WorkflowsPage = yield* entity<IWorkflowsPage>(
      getDefaultWorkflowsPage(draft.EnvironmentId, { ...view }),
    );
    return true;
  }
  if (usage && local.UsagePage === null) {
    local.UsagePage = yield* entity<IUsagePage>(getDefaultUsagePage(draft.EnvironmentId));
    return true;
  }
  if (archive && local.ArchivePage === null) {
    local.ArchivePage = yield* entity<IArchivePage>(getDefaultArchivePage(draft.EnvironmentId));
    return true;
  }
  if (sourceControl && local.SourceControlPage === null) {
    local.SourceControlPage = yield* entity<ISourceControlPage>(
      getDefaultSourceControlPage(draft.EnvironmentId),
    );
    return true;
  }
  if (licenses && local.LicensesPage === null) {
    local.LicensesPage = yield* entity<ILicensesPage>(getDefaultLicensesPage());
    return true;
  }
  if (maintenance && local.MaintenancePage === null) {
    local.MaintenancePage = yield* entity<IMaintenancePage>(
      getDefaultMaintenancePage(draft.EnvironmentId),
    );
    return true;
  }
  if (diagnostics && local.DiagnosticsPage === null) {
    local.DiagnosticsPage = yield* entity<IDiagnosticsPage>(
      getDefaultDiagnosticsPage(draft.EnvironmentId),
    );
    return true;
  }
  if (tasks && local.ScheduledTasksPage === null) {
    local.ScheduledTasksPage = yield* entity<IScheduledTasksPage>(
      getDefaultScheduledTasksPage(draft.EnvironmentId),
    );
    return true;
  }
  if (access && local.AccessPage === null) {
    local.AccessPage = yield* entity<IAccessPage>(getDefaultAccessPage(draft.EnvironmentId));
    return true;
  }
  if (devices && local.DevicesPage === null) {
    local.DevicesPage = yield* entity<IDevicesPage>(getDefaultDevicesPage(draft.EnvironmentId));
    return true;
  }
  if (tools && local.ToolsPage === null) {
    local.ToolsPage = yield* entity<IToolsPage>(getDefaultToolsPage(draft.EnvironmentId));
    return true;
  }
  return false;
}

/** Reads what the open page shows. A restore's repair runs it too, since a load it cut short is dropped. */
export const loadPages = action(function* loadPages(draft: IEnvironment): ActionGenerator {
  const { UsagePage, ArchivePage, SourceControlPage, LicensesPage, Preferences } = draft.Local;
  yield* followMaintenance(draft);
  yield* followDiagnostics(draft);
  yield* followWorkflows(draft, { Again: true });
  yield* followTools(draft);
  const { AccessPage, DevicesPage, IssuesPage, PullRequestsPage, ScheduledTasksPage } = draft.Local;
  if (IssuesPage?.Shown === true)
    yield* handOff(openIssues(IssuesPage, draft.Replica.Config !== null));
  if (PullRequestsPage?.Shown === true) yield* handOff(openPulls(PullRequestsPage));
  if (DevicesPage !== null) yield* handOff(openDevices(DevicesPage));
  if (ScheduledTasksPage !== null) yield* handOff(openScheduledTasks(ScheduledTasksPage));
  if (AccessPage !== null)
    yield* handOff(
      openAccess(AccessPage, {
        ReadAccess: sessionGrantsScope(draft.Session, AuthAccessReadScope),
        ReadRelay: sessionGrantsScope(draft.Session, AuthRelayReadScope),
      }),
    );
  if (LicensesPage !== null) yield* handOff(loadLicenses(LicensesPage));
  if (SourceControlPage !== null) yield* handOff(openSourceControl(SourceControlPage));
  if (UsagePage !== null) {
    yield* handOff(loadUsage(UsagePage, usageDays(Preferences.Usage.Days)));
    if (usageMetric(Preferences.Usage.Metric) === "limits")
      yield* handOff(autoRefreshLimits(draft));
  }
  if (ArchivePage !== null) yield* handOff(loadArchived(ArchivePage));
});

/** Keeps the Tools page's lists in step with the settings that decide them. */
export function* followTools(draft: IEnvironment): ActionGenerator {
  const page = draft.Local.ToolsPage;
  const settings = draft.Replica.Config?.settings;
  if (page === null || settings === undefined) return;
  yield* handOff(followServers(page, settings as unknown as ServerSettings));
}

/** Opens the Maintenance page's live reads once the server's config says which ones it has. */
export function* followMaintenance(draft: IEnvironment): ActionGenerator {
  const page = draft.Local.MaintenancePage;
  const capabilities = draft.Replica.Config?.environment?.capabilities;
  if (page === null || capabilities === undefined) return;
  yield* handOff(
    followStorage(page, {
      Cleanup: capabilities.storageCleanupRun === true,
      Database: capabilities.databaseStorage === true,
    }),
  );
}

/** Whether the server has workflows on in Labs; null until its config arrives. */
export function* workflowsOn(draft: IEnvironment): SelectorGenerator<boolean | null> {
  const settings = draft.Replica.Config?.settings;
  return settings === undefined ? null : settings.workflowsEnabled === true;
}

/** Follows the Workflows page's runs while workflows are on in Labs. */
export function* followWorkflows(
  draft: IEnvironment,
  options: { Again?: boolean } = {},
): ActionGenerator {
  const { View, WorkflowsPage } = draft.Local;
  if (WorkflowsPage === null || View?.Kind !== "workflows") return;
  const here = View.Env === null || View.Env === draft.EnvironmentId;
  const on = yield* select(workflowsOn, draft);
  if (here && on === true) yield* handOff(openRuns(WorkflowsPage, options));
  else if (on === false || !here) yield* handOff(closeRuns(WorkflowsPage));
}

/** Shows a question's run in its place, as a step the back button undoes. */
export const openRunDetail = action(function* openRunDetail(
  draft: IEnvironment,
  runId: string,
): ActionGenerator {
  const view = draft.Local.View;
  if (view?.Kind !== "workflows") return;
  // The entry underneath names the run first: a pick isn't in the address, so going back would
  // land on whichever run it named before.
  const under: IAddressView = {
    ...view,
    Run: runId,
    Detail: false,
    ...paneView(null),
  };
  yield* writeAddressEffect({
    Address: addressOf(draft, draft.Local.SelectedThreadId, under),
    Push: false,
  });
  yield* showView(draft, { ...under, Detail: true });
  yield* syncAddress(draft, "step");
});

export const closeRunDetail = action(function* closeRunDetail(
  draft: IEnvironment,
): ActionGenerator {
  const view = draft.Local.View;
  if (view?.Kind !== "workflows" || !view.Detail || (yield* stepBackEffect())) return;
  yield* showView(draft, { ...view, Detail: false, ...paneView(null) });
  yield* syncAddress(draft, false);
});

// Follows togglePane and onCloseLinked in apps/web/src/components/workflows/WorkflowsPage.tsx.
/** Shows something a run links to in its place, or with none, goes back to what it covered. */
export const showPane = action(function* showPane(
  draft: IEnvironment,
  pane: ({ RunId: string } & IRunPane) | null,
): ActionGenerator {
  const view = draft.Local.View;
  if (view?.Kind !== "workflows") return;
  yield* showView(draft, {
    ...view,
    Run: pane === null ? view.Run : pane.RunId,
    ...paneView(pane),
  });
  yield* syncAddress(draft, false);
});

/** Opens the Diagnostics page's reads, and checks its export endpoints once the config has them. */
export function* followDiagnostics(draft: IEnvironment): ActionGenerator {
  const page = draft.Local.DiagnosticsPage;
  if (page === null || !sessionGrantsScope(draft.Session, AuthDiagnosticsReadScope)) return;
  yield* handOff(openDiagnostics(page));
  const config = draft.Replica.Config;
  if (
    config?.environment?.capabilities.otlpEndpointCheck === true &&
    sessionGrantsScope(draft.Session, AuthSettingsWriteScope)
  )
    yield* handOff(checkEndpointsInUse(page, config.settings.observability, config.observability));
}

export const loadSettings = action(function* loadSettings(draft: IEnvironment): ActionGenerator {
  draft.Local.ClientSettings = yield* storedClientSettingsEffect();
  yield* applyNotificationMode(draft);
  yield* handOff(notifyChanges(draft.Replica.Shell));
});

export function* applyNotificationMode(draft: IEnvironment): ActionGenerator {
  const settings = draft.Local.ClientSettings;
  yield* resource(draft, "Notify/Device").setMode(
    settings?.notificationMode ?? "off",
    settings?.inAppNotificationsEnabled === true,
    settings?.notificationsOnlyWhenNeeded === true,
  );
}

// Follows NotificationSettings in apps/web/src/components/settings/NotificationSettings.tsx.
const PERMISSION_MESSAGES: Record<Exclude<INotificationPermission, "granted">, string> = {
  unsupported:
    "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
  unavailable: "Notifications are unavailable in this browser. Sound only is still available.",
  denied:
    "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
};

/**
 * Sets Thread notifications once the browser allows what the mode needs. Returns why it didn't,
 * for the row to show in place of its description.
 */
export const chooseNotificationMode = action(
  function* chooseNotificationMode(
    draft: IEnvironment,
    mode: INotificationMode,
  ): OpenGenerator<string | null> {
    const permission = yield* open(chooseNotificationModeEffect({ Mode: mode }));
    if (permission !== "granted") return PERMISSION_MESSAGES[permission];
    yield* setClientSettings(draft, { notificationMode: mode });
    return null;
  },
  { whileRunning: "restart" },
);

// Follows applyServerConfigProjection in packages/client-runtime/src/state/serverConfigProjection.ts,
// for the events a session subscribed with `SERVER_CONFIG_OPT_INS` receives.
export function applyConfigEvent(draft: IEnvironment, event: IWireServerConfigEvent): void {
  if (event.type === "snapshot") {
    // Wire snapshots never carry these three; the held ones stay until their next event.
    const sources = draft.Replica.Config?.usageLimitSources;
    const themes = draft.Replica.Config?.environmentThemes;
    const held = draft.Replica.Config?.hostPressure;
    // A server without the event would never clear carried pressure.
    const pressure =
      held !== undefined && event.config.environment.capabilities.hostPressure === true
        ? held
        : undefined;
    const config = {
      ...event.config,
      ...(sources === undefined ? {} : { usageLimitSources: sources }),
      ...(themes === undefined ? {} : { environmentThemes: themes }),
      ...(pressure === undefined ? {} : { hostPressure: pressure }),
    };
    if (draft.Replica.Config === null) draft.Replica.Config = config;
    else reconcile(draft.Replica.Config, config);
    syncProviders(draft);
    return;
  }
  const config = draft.Replica.Config;
  if (config === null) return;
  switch (event.type) {
    case "keybindingsUpdated":
      config.keybindings = event.payload.keybindings;
      config.issues = event.payload.issues;
      return;
    case "providerStatuses":
      config.providers = event.payload.providers;
      syncProviders(draft);
      return;
    case "settingsUpdated":
      reconcile(config.settings, event.payload.settings);
      if (event.payload.telemetry !== undefined)
        config.observability.telemetry = event.payload.telemetry;
      syncProviders(draft);
      return;
    case "environmentThemesUpdated":
      config.environmentThemes = event.payload.themes;
      return;
    case "hostPressureUpdated":
      if (worstHostPressureLevel(event.payload) === "none") delete config.hostPressure;
      else config.hostPressure = event.payload;
      return;
    case "usageLimitSourcesUpdated":
      if (event.payload.sources.length === 0) delete config.usageLimitSources;
      else if (JSON.stringify(event.payload.sources) !== JSON.stringify(config.usageLimitSources)) {
        config.usageLimitSources = event.payload.sources;
      }
      return;
    case "discoveryUpdated":
      if (event.payload.availableEditors !== undefined) {
        delete config.shellRevealInFileManager;
        delete config.shellRevealInFileManagerKind;
      }
      Object.assign(config, event.payload);
      return;
    case "checkStampsUpdated": {
      const { providers, usageLimitSources } = event.payload;
      if (providers !== undefined) {
        reconcile(config.providers, applyServerProviderCheckStamps(config.providers, providers));
      }
      if (usageLimitSources !== undefined && config.usageLimitSources !== undefined) {
        reconcile(
          config.usageLimitSources,
          applyUsageLimitSourceCheckStamps(config.usageLimitSources, usageLimitSources),
        );
      }
      return;
    }
  }
}

/** Rewrites the provider list, badges and favorites only when the config changed what they hold. */
function syncProviders(draft: IEnvironment): void {
  const config = draft.Replica.Config;
  if (config === null) return;
  const providers = JSON.stringify(providerOptions(config));
  if (providers !== JSON.stringify(draft.Replica.Providers)) {
    draft.Replica.Providers = JSON.parse(providers);
  }
  const badges = JSON.stringify(instanceBadges(config));
  if (badges !== JSON.stringify(draft.Replica.InstanceBadges)) {
    draft.Replica.InstanceBadges = JSON.parse(badges);
  }
  const favorites = JSON.stringify(modelFavoritesOf(config));
  if (favorites !== JSON.stringify(draft.Replica.ModelFavorites)) {
    draft.Replica.ModelFavorites = JSON.parse(favorites);
  }
}

/**
 * Follows the usage summary query's `refreshTrigger` in packages/client-runtime/src/state/server.ts:
 * the open Usage page reads its window again once the settings its scan used have changed. It
 * waits while the usage access question covers the figures, because each agent's answer is a
 * change of its own and the server scans everything for every read.
 */
export function* followUsageScan(draft: IEnvironment): ActionGenerator {
  const page = draft.Local.UsagePage;
  if (page?.Window == null) return;
  const scan = yield* select(usageScan, page);
  if (scan === null || scan === page.Scan) return;
  if (page.Scan === null) {
    page.Scan = scan;
    if (page.Usage !== null) page.Usage.Scan = scan;
    return;
  }
  if ((yield* select(usageAccessRequests, draft)).length > 0) return;
  yield* handOff(loadUsage(page, page.Window.Days));
}

/**
 * The server publishes every write on the config stream before it replies, and settings carry no
 * sequence, so only the stream writes them: a late reply could undo a later change.
 */
export const updateServerSettings = action(function* updateServerSettings(
  draft: IEnvironment,
  patch: IWireSettingsPatch,
  mutation: IWireInstanceMutation | null = null,
): OpenGenerator {
  yield* open(
    updateServerSettingsEffect({
      EnvironmentId: draft.EnvironmentId,
      Patch: patch,
      InstanceMutation: mutation,
    }),
  );
});

/** Saves server settings, and says whether the server took them. */
export const saveServerSettings = action(function* saveServerSettings(
  draft: IEnvironment,
  patch: IWireSettingsPatch,
): OpenGenerator<boolean> {
  const [failure] = yield* attempt(updateServerSettings(draft, patch), ServerError);
  if (failure) yield* toastFailure("Setting not saved", failure);
  return !failure;
});

/**
 * Saves a patch, which can hold a secret, and answers why the server refused it, or null. For a
 * dialog, which would cover the toast.
 */
export const trySettings = action(
  function* trySettings(
    draft: IEnvironment,
    patch: IWireSettingsPatch,
  ): OpenGenerator<string | null> {
    return yield* open(
      saveSecretSettingsEffect({ EnvironmentId: draft.EnvironmentId, Patch: patch }),
    );
  },
  { redactArgs: true },
);

/** `saveServerSettings` for a patch that holds a secret. */
export const saveSecretSettings = action(
  function* saveSecretSettings(
    draft: IEnvironment,
    patch: IWireSettingsPatch,
  ): OpenGenerator<boolean> {
    const refusal = yield* trySettings(draft, patch);
    if (refusal !== null) yield* toastFailure("Setting not saved", serverFailure(refusal));
    return refusal === null;
  },
  { redactArgs: true },
);

function* changeInstance(
  draft: IEnvironment,
  mutation: IWireInstanceMutation,
  patch: IWireSettingsPatch,
  failureTitle: string,
): OpenGenerator<boolean> {
  const refusal = yield* open(
    saveProviderInstanceEffect({
      EnvironmentId: draft.EnvironmentId,
      Mutation: mutation,
      Patch: patch,
    }),
  );
  if (refusal !== null) yield* toastFailure(failureTitle, serverFailure(refusal));
  return refusal === null;
}

/** Saves one provider instance with a patch of other settings, and says whether the server took it. */
export const saveProviderInstance = action(
  function* saveProviderInstance(
    draft: IEnvironment,
    instanceId: ProviderInstanceId,
    instance: IWireInstance,
    patch: IWireSettingsPatch,
  ): OpenGenerator<boolean> {
    return yield* changeInstance(
      draft,
      { operation: "upsert", instanceId, instance },
      patch,
      "Could not update provider instance",
    );
  },
  { redactArgs: true },
);

/**
 * Adds a provider instance, and answers why the server refused it, or null once it's added.
 * `announces` says so in a toast, for a caller that then closes.
 */
export const addProviderInstance = action(
  function* addProviderInstance(
    draft: IEnvironment,
    instanceId: ProviderInstanceId,
    instance: IWireInstance,
    announces: boolean,
  ): OpenGenerator<string | null> {
    const refusal = yield* open(
      saveProviderInstanceEffect({
        EnvironmentId: draft.EnvironmentId,
        Mutation: { operation: "create", instanceId, instance },
        Patch: {},
      }),
    );
    if (refusal === null && announces) {
      yield* toast({
        Kind: "success",
        Title: "Provider instance added",
        Description: `${getProviderClient(instance.driver)?.label ?? instance.driver} instance '${instanceId}' was added.`,
      });
    }
    return refusal;
  },
  { redactArgs: true, whileRunning: "ignore" },
);

/** Adds a Codex instance on a ChatGPT account of its own, which T3 Code then signs in. */
export const addChatGptAccount = action(
  function* addChatGptAccount(
    draft: IEnvironment,
    displayName: string,
  ): OpenGenerator<{ InstanceId: string; Refusal: string | null }> {
    const InstanceId = `codex_${yield* generateGuid()}`;
    const Refusal = yield* open(
      saveProviderInstanceEffect({
        EnvironmentId: draft.EnvironmentId,
        Mutation: {
          operation: "create",
          instanceId: InstanceId as ProviderInstanceId,
          instance: {
            driver: "codex" as ProviderDriverKind,
            displayName,
            enabled: true,
            config: { enabled: true, setupMode: "managed" },
          },
        },
        Patch: {},
      }),
    );
    return { InstanceId, Refusal };
  },
  { whileRunning: "ignore" },
);

/** Deletes a provider instance, or puts a default one back to how it came. */
export const removeProviderInstance = action(function* removeProviderInstance(
  draft: IEnvironment,
  instanceId: ProviderInstanceId,
  removal: Pick<IInstanceRemoval, "Failure" | "AgentId">,
): OpenGenerator {
  const removed = yield* changeInstance(
    draft,
    { operation: "remove", instanceId },
    {},
    removal.Failure,
  );
  if (!removed || removal.AgentId === null) return;
  const [failure] = yield* attempt(
    open(uninstallAcpAgentEffect({ EnvironmentId: draft.EnvironmentId, AgentId: removal.AgentId })),
    ServerError,
  );
  if (failure) {
    yield* toast({
      Kind: "warning",
      Title: "Provider deleted, but managed files remain",
      Description: failure.message,
    });
  }
});

/** Goes with the user's press on an ACP agent's own sign-in link. */
export const acceptAgentSignIn = action(function* acceptAgentSignIn(
  draft: IEnvironment,
  instanceId: ProviderInstanceId,
  elicitationId: string,
): OpenGenerator {
  const [failure, accepted] = yield* attempt(
    open(
      acceptAgentSignInEffect({
        EnvironmentId: draft.EnvironmentId,
        InstanceId: instanceId,
        ElicitationId: elicitationId,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toastFailure("Could not continue authentication", failure);
  } else if (!accepted) {
    yield* toast({
      Kind: "warning",
      Title: "Authentication request expired",
      Description: "Refresh the provider and start the authentication flow again.",
    });
  }
});

/** Checks one provider again, or every one, and says whether the server did. */
export const checkProviders = action(
  function* checkProviders(
    draft: IEnvironment,
    instanceId: string | null = null,
  ): OpenGenerator<boolean> {
    const [failure] = yield* attempt(
      open(checkProvidersEffect({ EnvironmentId: draft.EnvironmentId, InstanceId: instanceId })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not refresh providers", failure);
    return !failure;
  },
  { whileRunning: "ignore" },
);

export function* snoozePresets(
  draft: IEnvironment,
): SelectorGenerator<ReadonlyArray<SnoozePresetSetting>> {
  return draft.Replica.Config?.settings.snoozePresets ?? DEFAULT_SNOOZE_PRESETS;
}

export const toggleModelFavorite = action(function* toggleModelFavorite(
  draft: IEnvironment,
  provider: string,
  model: string,
): OpenGenerator {
  const favorite = !draft.Replica.ModelFavorites.some(
    (held) => held.Provider === provider && held.Model === model,
  );
  yield* updateServerSettings(draft, modelFavoritePatch(provider, model, favorite));
});

const TERMINAL_FONT_KEYS = [
  "fontFamilyTerminal",
  "fontSizeTerminal",
  "fontFamilyCode",
  "fontSizeCode",
] as const;

export function* setClientSettings(
  draft: IEnvironment,
  patch: Partial<IWireClientSettings>,
): ActionGenerator {
  const held = draft.Local.ClientSettings ?? (yield* storedClientSettingsEffect());
  const next = { ...held, ...patch };
  draft.Local.ClientSettings = next;
  yield* storeClientSettingsEffect({ Settings: next });
  if (TERMINAL_FONT_KEYS.some((key) => patch[key] !== undefined)) yield* applyTerminalLook(draft);
  if (patch.notificationMode !== undefined || patch.inAppNotificationsEnabled !== undefined) {
    yield* applyNotificationMode(draft);
    yield* handOff(notifyChanges(draft.Replica.Shell));
  } else if (patch.notificationsOnlyWhenNeeded !== undefined) yield* applyNotificationMode(draft);
}

export function* timestampFormat(draft: IEnvironment): SelectorGenerator<ITimestampFormat> {
  return draft.Local.ClientSettings?.timestampFormat ?? "locale";
}

export function* toolCallVisibility(
  draft: IEnvironment,
): SelectorGenerator<IWireClientSettings["toolCallVisibility"]> {
  return draft.Local.ClientSettings?.toolCallVisibility ?? "showAll";
}

export function* sendShortcut(
  draft: IEnvironment,
): SelectorGenerator<IWireClientSettings["sendShortcut"]> {
  return draft.Local.ClientSettings?.sendShortcut ?? "enter";
}

/** Whether the message box formats Markdown as it is typed. */
export function* formatsMarkdown(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.composerRichTextEnabled ?? true;
}

export function* confirmThreadUnpin(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.confirmThreadUnpin ?? false;
}

export function* confirmThreadArchive(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.confirmThreadArchive ?? false;
}

export function* confirmTerminalClose(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.confirmTerminalClose ?? true;
}

export function* confirmThreadDelete(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.confirmThreadDelete ?? true;
}

export function* wordWrap(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.wordWrap ?? true;
}

export function* rendersMath(draft: IEnvironment): SelectorGenerator<boolean> {
  return draft.Local.ClientSettings?.mathRenderingEnabled ?? false;
}

/** The agents the open Usage page's summary still waits on a usage access answer for. */
export function* usageAccessRequests(
  draft: IEnvironment,
): SelectorGenerator<readonly UsageAccessRequest[]> {
  const summary = draft.Local.UsagePage?.Usage?.Summary ?? null;
  return unansweredUsageAccessRequests({
    canAnswer: sessionGrantsScope(draft.Session, AuthProvidersManageScope),
    summary: summary as Parameters<typeof unansweredUsageAccessRequests>[0]["summary"],
    config: draft.Replica.Config as Parameters<typeof unansweredUsageAccessRequests>[0]["config"],
  });
}

export interface IUsageAccessAnswer {
  InstanceId: string;
  Driver: string;
  Allowed: boolean;
}

// Follows useUsageAccessChoices in apps/web/src/components/usage/UsageAccessDialog.tsx.
/** Saves each agent's answer on its instance; `followUsageScan` reads the window after the last. */
export const answerUsageAccess = action(
  function* answerUsageAccess(
    draft: IEnvironment,
    answers: readonly IUsageAccessAnswer[],
  ): OpenGenerator {
    for (const answer of answers) {
      const settings = draft.Replica.Config?.settings;
      if (settings === undefined) return;
      const [failure] = yield* attempt(
        updateServerSettings(
          draft,
          {},
          usageAccessWrite(settings, answer.InstanceId, answer.Driver, answer.Allowed),
        ),
        ServerError,
      );
      if (failure) {
        yield* toastFailure("Could not save usage access", failure);
        return;
      }
    }
  },
  { whileRunning: "ignore" },
);

export const writeSetting = action(function* writeSetting(
  draft: IEnvironment,
  write: ISettingWrite,
): OpenGenerator {
  if (write.Store === "client") yield* setClientSettings(draft, write.Patch);
  else if (write.Store === "device") yield* setPreferences(draft, write.Patch);
  else yield* updateServerSettings(draft, write.Patch);
});

export const showDetailsItem = action(function* showDetailsItem(
  draft: IEnvironment,
  item: IDetailsItem,
  visible: boolean,
): OpenGenerator {
  yield* setClientSettings(draft, {
    threadDetailsItems: withDetailsItem(draft.Local.ClientSettings, item, visible),
  });
});

function* runProviderUpdate(
  environmentId: string,
  target: IProviderUpdateTarget,
  targetVersion: string | null,
): ActionGenerator<IWireProvider[]> {
  return yield* updateProviderEffect({
    EnvironmentId: environmentId,
    Driver: target.Driver,
    InstanceId: target.InstanceId,
    TargetVersion: targetVersion,
  });
}

// Follows runProviderUpdate in apps/web/src/components/settings/ProviderSettingsPanel.tsx. The
// stream shows the update's progress and result; only a refusal to start it is toasted.
/** Updates one provider from its Settings card, to `targetVersion` or else its latest. */
export const updateProvider = action(
  function* updateProvider(
    draft: IEnvironment,
    instanceId: string,
    targetVersion: string | null,
  ): OpenGenerator {
    const provider = draft.Replica.Config?.providers.find(
      (candidate) => candidate.instanceId === instanceId,
    );
    if (provider === undefined || isProviderUpdateActive(provider)) return;
    const name = PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
    const [failure] = yield* attempt(
      open(
        runProviderUpdate(
          draft.EnvironmentId,
          { Driver: provider.driver, InstanceId: instanceId, Name: name },
          targetVersion,
        ),
      ),
      ServerError,
    );
    if (failure) yield* toastFailure(`Could not update ${name}`, failure);
  },
  { whileRunning: "ignore" },
);

// Follows useProviderUpdates in apps/web/src/components/ProviderUpdatesAction.tsx.
/** Updates every provider with a one-click update, together, and toasts how they went. */
export const updateAllProviders = action(
  function* updateAllProviders(draft: IEnvironment): OpenGenerator {
    const targets = oneClickUpdates(draft.Replica.Config?.providers ?? []);
    if (targets.length === 0) return;
    const outcomes = yield* open(
      parallelSettled(
        ...targets.map((target) =>
          attempt(runProviderUpdate(draft.EnvironmentId, target, null), ServerError),
        ),
      ),
    );
    const runs = outcomes.map((outcome, index): IProviderUpdateRun => {
      if (!outcome.ok) throw outcome.error;
      const target = targets[index]!;
      const [failure, providers] = outcome.value;
      return failure ? { ...target, Error: failure.message } : { ...target, Providers: providers };
    });
    const view = providerUpdateToast(runs, draft.Label || "This machine");
    if (view !== null) yield* toast(view);
  },
  { whileRunning: "ignore" },
);

export const UpdatingProviders = [updateProvider, updateAllProviders];

// Follows the automatic refresh in apps/web/src/components/usage/UsagePage.tsx, which runs when
// the limits show and skips an environment refreshed in the last five minutes.
export const autoRefreshLimits = action(function* autoRefreshLimits(
  draft: IEnvironment,
): OpenGenerator {
  const environmentId = draft.EnvironmentId;
  yield* open(refreshProvidersEffect({ EnvironmentId: environmentId, Automatic: true }));
});
