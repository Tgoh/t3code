import "./i18n";
import { createRuntime } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { render } from "@solidjs/web";
import { trackKeyboardLayout } from "@t3tools/shared/keyboardLayout";
import { Errored } from "solid-js";

import "@fontsource-variable/inter";
import "./index.css";

import { App } from "./App";
import { installDevHook } from "./devHook";
import { openExternalLinksInSafari } from "./externalLinks";
import { accessImplementations, accessList, connectLink } from "./Infrastructure/accessImpl";
import { acpRegistryImplementations } from "./Infrastructure/acpRegistryImpl";
import {
  addressHistory,
  addressImpl,
  stepBackImpl,
  writeAddressImpl,
} from "./Infrastructure/address";
import { chooseNotificationModeImpl, threadNotifier } from "./Infrastructure/notifications";
import {
  providerInstall,
  providerSetupImplementations,
  providerSignIn,
} from "./Infrastructure/providerSetupImpl";
import {
  archivedShellImpl,
  changeKeybindingImpl,
  checkProvidersImpl,
  consumeResetCreditImpl,
  refreshProvidersImpl,
  refreshUsageRatesImpl,
  saveProviderInstanceImpl,
  saveSecretSettingsImpl,
  setTelemetryTierImpl,
  storeClientSettingsImpl,
  storedClientSettings,
  storedClientSettingsImpl,
  updateProviderImpl,
  updateServerSettingsImpl,
  usageSummaryImpl,
} from "./Infrastructure/settingsImpl";
import { browserImplementations } from "./Infrastructure/browserImpl";
import { browserSessions } from "./Infrastructure/browserSessions";
import { provideMinute } from "./Infrastructure/clock";
import { commandOutput } from "./Infrastructure/commandOutput";
import {
  agentFileImpl,
  assetTextImpl,
  assetUrlImpl,
  readProjectFileImpl,
  browseFoldersImpl,
  fileKindsImpl,
  fileSizeImpl,
  cloneControlImpl,
  closeTerminalImpl,
  newProjectImpl,
  scratchProjectImpl,
  openEditorLinkImpl,
  openInEditorImpl,
  openInFileManagerImpl,
  queueCommandImpl,
  forkThreadImpl,
  mergeBackImpl,
  threadLinksImpl,
  threadTitlesImpl,
  respondRequestImpl,
  answerSecretImpl,
  checkSecretImpl,
  createGuestLinkImpl,
  storeSecretImpl,
  answerLinkImpl,
  answerFeedbackImpl,
  answerHandoffImpl,
  handoffOptionsImpl,
  listEntriesImpl,
  rewindImpl,
  searchContentsImpl,
  searchEntriesImpl,
  searchThreadImpl,
  searchThreadsImpl,
  olderSettledImpl,
  threadFamilyImpl,
  startCloneImpl,
  startTurnImpl,
  stopThreadImpl,
  forceStopImpl,
  stopLocalServerImpl,
  projectCommandImpl,
  threadCommandImpl,
  taskFolderImpl,
  threadDiffImpl,
  turnItemImpl,
  mcpAppImpl,
  writeProjectFileImpl,
} from "./Infrastructure/commandsImpl";
import { storeClosedTabsImpl, storedClosedTabsImpl } from "./Infrastructure/closedTabsMemory";
import { cloudVoiceImpls } from "./Infrastructure/cloudVoice";
import { composerFiles } from "./Infrastructure/composerFiles";
import { storeChangedFilesImpl, storedChangedFilesImpl } from "./Infrastructure/changedFilesMemory";
import { delayImpl } from "./Infrastructure/delay";
import {
  dictation,
  voiceEngineImpl,
  voiceModelCommandImpl,
  voiceModelLinkImpl,
  voiceModelsImpl,
  voicePrewarmImpl,
  voiceStatusImpl,
} from "./Infrastructure/dictation";
import { deviceHub, deviceImplementations, deviceState } from "./Infrastructure/devicesImpl";
import {
  diagnosticsImplementations,
  processDiagnostics,
  processResourceHistory,
  resourceTelemetry,
  resourceTelemetryHistory,
  traceDiagnostics,
} from "./Infrastructure/diagnosticsImpl";
import { environmentInfoImpl } from "./Infrastructure/environmentInfoImpl";
import { rememberedFoldersImpl, rememberFoldersImpl } from "./Infrastructure/fileTreeMemory";
import { scanFolderImpl } from "./Infrastructure/folderCatalogImpl";
import { modeLimitsImpl } from "./Infrastructure/modeLimitsImpl";
import {
  storeDraftFilesImpl,
  storeDraftImpl,
  storedDraftFilesImpl,
  storedDraftImpl,
  storedNewThreadsImpl,
} from "./Infrastructure/draftMemory";
import {
  storedPullRequestDraftImpl,
  storePullRequestDraftImpl,
} from "./Infrastructure/pullRequestDrafts";
import {
  addToStashImpl,
  stashChanges,
  storedStashImpl,
  takeFromStashImpl,
} from "./Infrastructure/stashMemory";
import { rememberedModelsImpl, rememberModelImpl } from "./Infrastructure/modelMemory";
import { forgetPendingKeysImpl, settlePendingKeysImpl } from "./Infrastructure/pendingKeys";
import { gitProgress } from "./Infrastructure/gitProgress";
import { hostResources } from "./Infrastructure/hostResources";
import { issueDraftImplementations } from "./Infrastructure/issueDrafts";
import { issueListDue, issueListImplementations } from "./Infrastructure/issueListImpl";
import { issueImplementations, issueLook, issuesState } from "./Infrastructure/issuesImpl";
import { localServers } from "./Infrastructure/localServers";
import { heldUsageImpl, holdUsageImpl } from "./Infrastructure/usageMemory";
import { registerServiceWorker } from "./Infrastructure/serviceWorker";
import { storedSideChatForkImpl, storeSideChatForkImpl } from "./Infrastructure/sideChatForks";
import { sessionGrant } from "./Infrastructure/sessionGrant";
import { keepSessionRenewed } from "./Infrastructure/sessionRenewal";
import { keybindingsWarning } from "./Infrastructure/keybindingsWarning";
import { downloadThemesImpl, searchThemesImpl } from "./Infrastructure/openVsx";
import { pairFromUrl } from "./Infrastructure/pairing";
import { licenseNoticesImpl } from "./Infrastructure/licenses";
import {
  databaseStorage,
  lastCleanup,
  maintenanceImplementations,
} from "./Infrastructure/maintenanceImpl";
import { projectClones } from "./Infrastructure/projectClones";
import { projectFavicons } from "./Infrastructure/projectFavicons";
import { scheduledTaskImplementations, scheduledTasks } from "./Infrastructure/scheduledTasksImpl";
import { serverConfigStream } from "./Infrastructure/serverConfigStream";
import { pullRequestListImplementations } from "./Infrastructure/pullRequestListImpl";
import { pullRequestChanges, pullRequestImplementations } from "./Infrastructure/pullRequestsImpl";
import { dropShellCopyImpl, keepShellImpl } from "./Infrastructure/shellCopy";
import { shellStream } from "./Infrastructure/shellStream";
import { rememberedPanelImpl, rememberPanelImpl } from "./Infrastructure/rightPanelMemory";
import { panelIsSheetImpl } from "./Infrastructure/panelLayout";
import { typingElsewhereImpl } from "./Infrastructure/terminalFocus";
import { rememberedTerminalImpl, rememberTerminalImpl } from "./Infrastructure/terminalMemory";
import { sourceControlImplementations } from "./Infrastructure/sourceControlImpl";
import {
  issueTrackers,
  sourceControlSettingsImplementations,
  windowReturn,
} from "./Infrastructure/sourceControlSettingsImpl";
import { terminalList } from "./Infrastructure/terminalList";
import { terminalSession } from "./Infrastructure/terminalSession";
import { textGeneratorImplementations } from "./Infrastructure/textGeneratorsImpl";
import { toolsSettingsImplementations } from "./Infrastructure/toolsSettingsImpl";
import { vcsStatus } from "./Infrastructure/vcsStatus";
import { workflowImplementations, workflowRuns } from "./Infrastructure/workflowsImpl";
import {
  dropThreadCopyImpl,
  keepOnlyCopiesOfImpl,
  keepThreadImpl,
} from "./Infrastructure/threadCopy";
import { threadHistoryPageImpl } from "./Infrastructure/threadHistory";
import { threadStream } from "./Infrastructure/threadStream";
import { moveThreadImpl } from "./Infrastructure/threadWorkspaceImpl";
import {
  composerCaretImpl,
  focusComposerImpl,
  focusLandedComposerImpl,
} from "./Infrastructure/composerRequests";
import { dismissToastImpl, toastImpl } from "./Infrastructure/toasts";
import { appearance, paintTheme } from "./Infrastructure/appearance";
import { themeBackground } from "./Infrastructure/themeBackground";
import {
  deviceActivity,
  environmentConnected,
  reportActivityImpl,
} from "./Infrastructure/clientActivityImpl";
import {
  clockNowImpl,
  storedAppearanceMode,
  storedEditorImpl,
  storedPreferencesImpl,
  storeEditorImpl,
  storePreferencesImpl,
} from "./Infrastructure/preferences";
import {
  adoptedDefaultsImpl,
  readThemes,
  resetThemeFromUrl,
  storeAdoptedDefaultsImpl,
  storedLibraryImpl,
  storedThemesImpl,
  storeLibraryImpl,
  storePublishedThemesImpl,
  storeThemeChoiceImpl,
  takeThemeResetImpl,
} from "./Infrastructure/themeStorage";
import { setBroadcastMask } from "./broadcastMask";
import { SYSTEM_DARK_QUERY } from "./colorScheme";
import { appliedTheme } from "./themes";
import { getDefaultRoot, type IRoot, load } from "./Root";
import { raiseCaughtError, ViewCrash } from "./ViewCrash";

resetThemeFromUrl();
await pairFromUrl();

const runtime = createRuntime<IRoot>(getDefaultRoot("Root"), {
  // Takes what nothing else does, so the browser doesn't report it again as an unhandled rejection.
  onError: () => {},
});
runtime.on("failure", (failure) =>
  console.error(`[treflex-web] ${failure.label} failed:`, failure.error),
);
provideMinute(runtime);
if (import.meta.env.DEV) installDevHook(runtime);
runtime.registerImplementation(environmentInfoImpl);
runtime.registerImplementation(threadHistoryPageImpl);
runtime.registerImplementation(keepThreadImpl);
runtime.registerImplementation(dropThreadCopyImpl);
runtime.registerImplementation(keepShellImpl);
runtime.registerImplementation(dropShellCopyImpl);
runtime.registerImplementation(keepOnlyCopiesOfImpl);
runtime.registerImplementation(startTurnImpl);
runtime.registerImplementation(stopThreadImpl);
runtime.registerImplementation(forceStopImpl);
runtime.registerImplementation(stopLocalServerImpl);
runtime.registerImplementation(respondRequestImpl);
runtime.registerImplementation(answerSecretImpl);
runtime.registerImplementation(checkSecretImpl);
runtime.registerImplementation(createGuestLinkImpl);
runtime.registerImplementation(storeSecretImpl);
runtime.registerImplementation(answerLinkImpl);
runtime.registerImplementation(answerFeedbackImpl);
runtime.registerImplementation(answerHandoffImpl);
runtime.registerImplementation(handoffOptionsImpl);
runtime.registerImplementation(rewindImpl);
runtime.registerImplementation(forkThreadImpl);
runtime.registerImplementation(mergeBackImpl);
runtime.registerImplementation(threadLinksImpl);
runtime.registerImplementation(threadTitlesImpl);
runtime.registerImplementation(queueCommandImpl);
runtime.registerImplementation(projectCommandImpl);
runtime.registerImplementation(browseFoldersImpl);
runtime.registerImplementation(fileKindsImpl);
runtime.registerImplementation(fileSizeImpl);
runtime.registerImplementation(agentFileImpl);
runtime.registerImplementation(searchEntriesImpl);
runtime.registerImplementation(searchContentsImpl);
runtime.registerImplementation(listEntriesImpl);
runtime.registerImplementation(scanFolderImpl);
runtime.registerImplementation(modeLimitsImpl);
runtime.registerImplementation(searchThreadImpl);
runtime.registerImplementation(searchThreadsImpl);
runtime.registerImplementation(olderSettledImpl);
runtime.registerImplementation(threadFamilyImpl);
runtime.registerImplementation(startCloneImpl);
runtime.registerImplementation(cloneControlImpl);
runtime.registerImplementation(newProjectImpl);
runtime.registerImplementation(scratchProjectImpl);
runtime.registerImplementation(openInFileManagerImpl);
runtime.registerImplementation(openEditorLinkImpl);
runtime.registerImplementation(openInEditorImpl);
runtime.registerImplementation(threadCommandImpl);
runtime.registerImplementation(moveThreadImpl);
runtime.registerImplementation(threadDiffImpl);
runtime.registerImplementation(taskFolderImpl);
runtime.registerImplementation(turnItemImpl);
runtime.registerImplementation(mcpAppImpl);
runtime.registerImplementation(assetUrlImpl);
runtime.registerImplementation(assetTextImpl);
runtime.registerImplementation(readProjectFileImpl);
runtime.registerImplementation(writeProjectFileImpl);
runtime.registerImplementation(dismissToastImpl);
runtime.registerImplementation(closeTerminalImpl);
runtime.registerImplementation(rememberedTerminalImpl);
runtime.registerImplementation(rememberTerminalImpl);
runtime.registerImplementation(typingElsewhereImpl);
runtime.registerImplementation(panelIsSheetImpl);
runtime.registerImplementation(rememberedPanelImpl);
runtime.registerImplementation(rememberPanelImpl);
runtime.registerImplementation(storedClosedTabsImpl);
runtime.registerImplementation(storeClosedTabsImpl);
runtime.registerImplementation(rememberedFoldersImpl);
runtime.registerImplementation(rememberFoldersImpl);
runtime.registerImplementation(rememberedModelsImpl);
runtime.registerImplementation(rememberModelImpl);
runtime.registerImplementation(storedDraftImpl);
runtime.registerImplementation(storedNewThreadsImpl);
runtime.registerImplementation(storeDraftImpl);
runtime.registerImplementation(storedDraftFilesImpl);
runtime.registerImplementation(storeDraftFilesImpl);
runtime.registerImplementation(forgetPendingKeysImpl);
runtime.registerImplementation(settlePendingKeysImpl);
runtime.registerImplementation(storedPullRequestDraftImpl);
runtime.registerImplementation(storePullRequestDraftImpl);
runtime.registerImplementation(storedStashImpl);
runtime.registerImplementation(addToStashImpl);
runtime.registerImplementation(takeFromStashImpl);
runtime.registerResourceType("stashChanges", stashChanges);
runtime.registerImplementation(storedSideChatForkImpl);
runtime.registerImplementation(storeSideChatForkImpl);
runtime.registerImplementation(storedChangedFilesImpl);
runtime.registerImplementation(storeChangedFilesImpl);
for (const pullRequestImpl of pullRequestImplementations) {
  runtime.registerImplementation(pullRequestImpl);
}
for (const listImpl of pullRequestListImplementations) {
  runtime.registerImplementation(listImpl);
}
runtime.registerResourceType("pullRequestChanges", pullRequestChanges);
for (const issueImpl of [
  ...issueImplementations,
  ...issueDraftImplementations,
  ...issueListImplementations,
]) {
  runtime.registerImplementation(issueImpl);
}
runtime.registerResourceType("issueLook", issueLook);
runtime.registerResourceType("issuesState", issuesState);
runtime.registerResourceType("issueListDue", issueListDue);
for (const sourceControlImpl of sourceControlImplementations) {
  runtime.registerImplementation(sourceControlImpl);
}
for (const settingsImpl of sourceControlSettingsImplementations) {
  runtime.registerImplementation(settingsImpl);
}
runtime.registerResourceType("windowReturn", windowReturn);
runtime.registerResourceType("issueTrackers", issueTrackers);
for (const toolsImpl of toolsSettingsImplementations) {
  runtime.registerImplementation(toolsImpl);
}
for (const maintenanceImpl of maintenanceImplementations) {
  runtime.registerImplementation(maintenanceImpl);
}
runtime.registerResourceType("lastCleanup", lastCleanup);
runtime.registerResourceType("databaseStorage", databaseStorage);
for (const diagnosticsImpl of diagnosticsImplementations) {
  runtime.registerImplementation(diagnosticsImpl);
}
runtime.registerResourceType("resourceTelemetry", resourceTelemetry);
runtime.registerResourceType("resourceTelemetryHistory", resourceTelemetryHistory);
runtime.registerResourceType("processDiagnostics", processDiagnostics);
runtime.registerResourceType("processResourceHistory", processResourceHistory);
runtime.registerResourceType("traceDiagnostics", traceDiagnostics);
for (const taskImpl of scheduledTaskImplementations) {
  runtime.registerImplementation(taskImpl);
}
runtime.registerResourceType("scheduledTasks", scheduledTasks);
for (const accessImpl of accessImplementations) {
  runtime.registerImplementation(accessImpl);
}
runtime.registerResourceType("accessList", accessList);
runtime.registerResourceType("connectLink", connectLink);
for (const deviceImpl of deviceImplementations) {
  runtime.registerImplementation(deviceImpl);
}
runtime.registerResourceType("deviceState", deviceState);
runtime.registerResourceType("deviceHub", deviceHub);
for (const workflowImpl of workflowImplementations) {
  runtime.registerImplementation(workflowImpl);
}
runtime.registerResourceType("workflowRuns", workflowRuns);
runtime.registerImplementation(saveSecretSettingsImpl);
runtime.registerImplementation(saveProviderInstanceImpl);
runtime.registerImplementation(checkProvidersImpl);
for (const registryImpl of acpRegistryImplementations) {
  runtime.registerImplementation(registryImpl);
}
for (const generatorImpl of textGeneratorImplementations) {
  runtime.registerImplementation(generatorImpl);
}
for (const setupImpl of providerSetupImplementations) {
  runtime.registerImplementation(setupImpl);
}
runtime.registerResourceType("providerSignIn", providerSignIn);
runtime.registerResourceType("providerInstall", providerInstall);
runtime.registerResourceType("composerFiles", composerFiles);
runtime.registerResourceType("vcsStatus", vcsStatus);
runtime.registerResourceType("gitProgress", gitProgress);
runtime.registerResourceType("hostResources", hostResources);
runtime.registerResourceType("localServers", localServers);
for (const browserImpl of browserImplementations) {
  runtime.registerImplementation(browserImpl);
}
runtime.registerResourceType("browserSessions", browserSessions);
runtime.registerResourceType("commandOutput", commandOutput);
runtime.registerResourceType("projectClones", projectClones);
runtime.registerResourceType("projectFavicons", projectFavicons);
runtime.registerResourceType("serverConfigStream", serverConfigStream, {
  endOnActionFailure: true,
});
runtime.registerResourceType("sessionGrant", sessionGrant);
runtime.registerResourceType("terminalList", terminalList);
runtime.registerResourceType("terminalSession", terminalSession);
runtime.registerResourceType("dictation", dictation);
runtime.registerImplementation(voiceStatusImpl);
runtime.registerImplementation(voiceEngineImpl);
runtime.registerImplementation(voicePrewarmImpl);
runtime.registerImplementation(voiceModelsImpl);
runtime.registerImplementation(voiceModelCommandImpl);
runtime.registerImplementation(voiceModelLinkImpl);
for (const cloudVoiceImpl of cloudVoiceImpls) {
  runtime.registerImplementation(cloudVoiceImpl);
}
runtime.registerImplementation(delayImpl);
runtime.registerImplementation(searchThemesImpl);
runtime.registerImplementation(downloadThemesImpl);
runtime.registerImplementation(addressImpl);
runtime.registerImplementation(writeAddressImpl);
runtime.registerImplementation(stepBackImpl);
runtime.registerResourceType("addressHistory", addressHistory);
runtime.registerImplementation(consumeResetCreditImpl);
runtime.registerImplementation(refreshProvidersImpl);
runtime.registerImplementation(updateServerSettingsImpl);
runtime.registerImplementation(changeKeybindingImpl);
runtime.registerImplementation(setTelemetryTierImpl);
runtime.registerImplementation(updateProviderImpl);
runtime.registerImplementation(storedClientSettingsImpl);
runtime.registerImplementation(storeClientSettingsImpl);
runtime.registerResourceType("threadNotifier", threadNotifier);
runtime.registerResourceType("keybindingsWarning", keybindingsWarning);
runtime.registerImplementation(chooseNotificationModeImpl);
runtime.registerImplementation(archivedShellImpl);
runtime.registerImplementation(licenseNoticesImpl);
runtime.registerImplementation(usageSummaryImpl);
runtime.registerImplementation(heldUsageImpl);
runtime.registerImplementation(holdUsageImpl);
runtime.registerImplementation(refreshUsageRatesImpl);
runtime.registerImplementation(storedPreferencesImpl);
runtime.registerImplementation(storePreferencesImpl);
runtime.registerImplementation(storedThemesImpl);
runtime.registerImplementation(storedLibraryImpl);
runtime.registerImplementation(storeThemeChoiceImpl);
runtime.registerImplementation(storeLibraryImpl);
runtime.registerImplementation(storePublishedThemesImpl);
runtime.registerImplementation(adoptedDefaultsImpl);
runtime.registerImplementation(storeAdoptedDefaultsImpl);
runtime.registerImplementation(takeThemeResetImpl);
runtime.registerImplementation(storedEditorImpl);
runtime.registerImplementation(storeEditorImpl);
runtime.registerImplementation(clockNowImpl);
runtime.registerImplementation(focusComposerImpl);
runtime.registerImplementation(focusLandedComposerImpl);
runtime.registerImplementation(composerCaretImpl);
runtime.registerImplementation(toastImpl);
runtime.registerResourceType("appearance", appearance);
runtime.registerResourceType("themeBackground", themeBackground);
runtime.registerResourceType("deviceActivity", deviceActivity);
runtime.registerResourceType("environmentConnected", environmentConnected);
runtime.registerImplementation(reportActivityImpl);
runtime.registerResourceType("shellStream", shellStream, { endOnActionFailure: true });
runtime.registerResourceType("threadStream", threadStream, { endOnActionFailure: true });
// The Environment applies the scheme once it connects; this paints the loading screen in it.
paintTheme(
  appliedTheme(readThemes(), storedAppearanceMode(), matchMedia(SYSTEM_DARK_QUERY).matches),
);
// Likewise, this covers the pairing page and a crash, which have no Environment.
setBroadcastMask(storedClientSettings().broadcastMode);
void runtime.dispatch(load, runtime.state);
openExternalLinksInSafari();
registerServiceWorker();
keepSessionRenewed();
trackKeyboardLayout();

render(
  () => (
    <Errored fallback={(error) => <ViewCrash error={error()} />}>
      <TreflexProvider value={runtime}>
        <App state={runtime.state} />
      </TreflexProvider>
    </Errored>
  ),
  document.getElementById("root") as HTMLElement,
  undefined,
  { onError: raiseCaughtError },
);
