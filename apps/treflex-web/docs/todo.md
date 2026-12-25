# Todo

Everything in the pipeline for the treflex client, in the order to do it. Within a stage, the items can run in parallel threads unless an item says otherwise. An item being worked on is marked **In progress** with its branch. Gaps against stock that nobody has asked for yet go in [issues.md](./issues.md) instead. The long-term goal is full parity with stock, so `issues.md`'s gaps move in here a few at a time.

## 1. Style parity

Nothing hand-rolled that stock already has. Before parity and the missing features, so new work uses the shared components.

- **Shared components, the gaps left.** Stock's tokens and `components/ui` are ported (see the README's "Components copied from stock"). What remains:
  - Stock's overlay scrollbars, which need JavaScript scrollbars; treflex keeps native ones.
  - Press-and-drag to pick a menu item, and Select's popup growing as it scrolls in aligned mode.
  - `MiddleTruncate`, for branch and path names.
  - The timeline sender label, which stock replaces with an "Open thread" button in the message actions, and the sidebar's "Show more", which stock draws as a full row with a chevron.
  - Ports for components no treflex view uses yet: `NumberField`, `RadioGroup`, `Calendar`, `ColorPicker`, `Group`, `PreviewCard`, `QrCode`, `DiscoveryList`, `PanelTabCloseButton`, `Table`.

## 2. Parity and polish

From a pass over `issues.md` for gaps Tam hits in daily use. Each item names its `issues.md` entry, which has the detail.

- **Settings treflex ignores.** Of Tam's picks (2026-11-23), Show skills in slash menu goes with Composer. Rich text composer, Render math, Effort display, the two screen reader settings and Project grouping stay unwired for now.
- **Changed-files card: virtualize past 250 rows,** as stock's `ChangedFilesTree` does (`VIRTUALIZE_AFTER_ROWS`). Left for now: the server sends at most 200 files per folder, so the card passes 250 rows only with Expand all on a deep tree or several repositories, and a virtual list inside the timeline's `column-reverse` scroller has to keep the scroll anchoring right, which needs Tam's phone to check.
- **Phone: the send button misbehaves near the caret.** On the iPhone (2026-11-23), a tap on the send button sometimes does nothing when the text cursor is close to it, likely iOS's caret and selection handles taking the tap. It's rare; Tam will send a screenshot next time (2026-11-24). Start from that, or reproduce it on the phone, compare stock's phone composer layout, and if the button is the problem, move it or give it room on phone only.
- **A related thread's title can stay on its placeholder.** Found by reading the code (2026-12-25), not reproduced. `lookUpLineageTitles` in `lineageTitles.ts` stores the new `Key` before its request answers. It is `latest`, so a second start with the same ids cancels the first run, sees the matching `Key` and returns, and `Titles` stays `null` until the related ids change. Two close lineage events should be enough. Fix with a test that starts the lookup twice before the server answers.
- **Paradigm review leftovers.** The fixes merged (2026-11-24); what stays open is in `issues.md` under "Review: treflex paradigms after Solid 2": `viewport.ts` `enterPanel` still waits a microtask, since its elements have no component to wait in with `onSettled`, and `repairRestore` in `Root.ts` has no caller until something snapshots.
- **A reusable bottom-anchored scroller.** After the phone scroll work merges and has had a week or so on Tam's iPhone (Tam agreed, 2026-11-24). Extract the timeline's scrolling from `ThreadView.tsx` into a self-contained module inside this app, with a clean API. It covers:
  - the `column-reverse` anchoring;
  - the gesture hold, which works without `touchstart` during momentum;
  - corrections only after a real size change, never against the reader's scroll or overscroll;
  - stuck-to-end with scroll to end and per-thread memory;
  - the grow-at-top sentinel;
  - the `scrollTrace` ring as a debug option.

  Split it into a framework-free core (gesture state, correction decision, anchor maths, clamp handling) with unit tests, and a thin Solid 2 binding. It's a candidate for treflex's reference app (`solidportal`) and later a package of its own; that's Tam's call once it has proven itself.

## Stock ports left from the 2026-12-23 sync

Stock behaviour changes between `3b3f8808f4` and `main` that the copied logic still lacks. Each group is one thread; groups run in parallel unless one names another it waits for. Each port gives the stock source, then the `stock-logic.md` row it lands in, then the behaviour. Treflex paths are under `apps/treflex-web/src`. Where stock's function is exported from a package, import it rather than copy it.

### Sidebar and row status

Large. Touches `Shell.ts`, `ThreadCard.tsx`, `ProjectFolder.tsx`, `Sidebar.tsx`, `CommandPalette.tsx` (status labels), `threadSearch.ts`, `messageSearch.ts`, `threadSelection.ts`, `timestamps.ts`, `Environment.ts` (settle, project removal). Notifications and inbox, and the palette ranking in Keybindings, wait for it.

- **needsUserAction waits** (`packages/client-runtime/src/state/models.ts` `presentThreadShell`, `threadShell.ts` `waitsOnUser`, `threadExecution.ts`; row `Shell.ts` `sidebarStatus`, `threadWorking`, `inboxFacts`): a pending background task with `needsUserAction` makes the thread wait on the user. It leaves Working, notifies, wakes a snooze, and its task lists first among background work. Do this before the status model.
- **Thread status model** (`packages/client-runtime/src/state/threadStatus.ts` `resolveThreadListStatus`, `resolveThreadListRowStatus`, `shouldRecedeThreadListRow`; `models.ts` `resolveThreadConnectionStatus`; `apps/web/src/components/sidebar/SidebarThreadRow.tsx` `resolveThreadStatusPresentation`; row `Shell.ts` `sidebarStatus`, `ThreadCard.tsx` status labels): adds these statuses:
  - ready, in place of null;
  - limited: a usage limit shows "Limited" in warning colour, not Failed;
  - request, for a guest's request;
  - action, shown as "Needs you" with the user-alert icon;
  - Connecting, Reconnecting and Offline rows, shown only while the thread is busy.
- **Subagent request roll-up** (`threadShell.ts` `pendingSubagentRequestsByThread`, exported; row `Shell.ts` `subagentRequests`): a child's question flags an idle parent unless its wake is pending. A user-only link card keeps asking after its run ends. A child's needsUserAction wait and `delegatedFrom` children count too. Requests rank approval over user-only over input.
- **Indefinite snooze label** (`threadSettled.ts` `snoozeWakeLabel`, `isIndefiniteSnooze`; row `timestamps.ts` time format): "Indefinitely" shows "∞", not a huge day count. A live bug: treflex already offers the preset.
- **Mark unread gating** (`apps/web/src/components/threadActionMenu.logic.ts` `canMarkLatestRunUnread`, `Sidebar.tsx` `handleMultiSelectContextMenu`; row `ThreadCard.tsx` menus): offered only for a finished run that wasn't interrupted, cancelled or quiet, on a thread that isn't running. The bulk item counts only those threads.
- **Visits only while viewed** (`apps/web/src/components/chat/ThreadVisitWatermark.tsx` `viewingAtom`, `threadVisits.ts`; row `Shell.ts` `visitShown`, `needsVisit`): a run that ends while the tab is hidden or unfocused stays unread until the user looks.
- **Sidebar search** (`packages/client-runtime/src/state/threadList.ts` `searchThreadList`, `threadSearch.ts` `nextShownOrder`, `filterSearchableThreads`; row `threadSearch.ts`):
  - threads match by project name;
  - the best message match leads above project-only matches;
  - title matches cap at 50;
  - departed handoff copies and delegated tasks drop out;
  - the subject cache keys on `settledOverride`, `pinnedAt` and `issues`.
- **Message search project scope** (`apps/web/src/state/queries.ts` `useThreadSearch`; row `messageSearch.ts`): sends the project filter's ids, so capped results aren't spent on hidden projects.
- **Selection anchor** (`apps/web/src/threadSelectionStore.ts` `toggleThread`, `rangeSelectTo`; row `threadSelection.ts`): Cmd-click with nothing selected also selects the open thread, deselecting the anchor clears it, and an empty selection's range starts at the open thread.
- **Bulk unpin asks once** (`apps/web/src/hooks/useThreadActions.ts` `requestThreadsUnpinConfirmation`; row `ThreadCard.tsx` `ThreadConfirmDialog`): with unpin confirmation on, bulk unpin asks once for all.
- **Settle moves to a still-valid thread** (`Sidebar.tsx` `planForwardNavigation`; row `Environment.ts` `settleThread`): candidates are fixed before the settle, the target picked after it, skipping any another client settled, snoozed or deleted.
- **Project removal counts its threads** (`packages/client-runtime/src/state/projectRemoval.ts` `confirmedThreads`, `ProjectSettingsPanel.tsx` `removeMembers`; row `Environment.ts` `removeProject`): sends the counted thread ids and the shell sequence, so the server refuses threads that arrived since.
- **Folder name on hover** (`apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`; row `ProjectFolder.tsx` `FolderHeader`): a truncated name shows in full.

### Notifications and inbox

Medium. Touches `threadNotifications.ts`, `Infrastructure/notifications.ts`, `Shell.ts` (`notifyChanges`), `inbox.ts`, `sidebarLayout.ts`, `Activity.ts`, `Infrastructure/clientActivityImpl.ts`, `Settings.ts`, `SettingsView.tsx` (Thread notifications row). After Sidebar and row status.

- **Only when needed** (`apps/web/src/components/ThreadNotificationCoordinator.tsx` `present`, `packages/client-runtime/src/state/threadAlertKinds.ts`, the `notificationsOnlyWhenNeeded` client setting; row `Settings.ts` `chooseNotificationMode`): a switch, disabled while notifications are off, that keeps finished turns silent and sends only approvals, questions and failures. In-app toasts are unchanged.
- **Notification fixes** (`ThreadNotificationCoordinator.tsx` `closeVisitedPending`, `notificationSequence`, `inProjectScope`; row `threadNotifications.ts`):
  - a notification closes when its thread is visited on another client;
  - on Windows each notification gets its own tag, since a reused tag stops a second notification's click from firing;
  - threads outside the sidebar's project filter don't notify.
- **Inbox return times** (`packages/client-runtime/src/state/threadInbox.ts` `createInboxReturnTracker`, `sortInboxThreadsByReturn`, `inboxActiveOrder`; row `inbox.ts`, `sidebarLayout.ts` `byReturn`):
  - the return time is the run's `completedAt`, so the order survives a reload;
  - an end seen while the thread kept working isn't stale;
  - a changed `activeOrderAt` drops the observed return;
  - Active honours another client's `activeOrderKey` drag order.
- **Activity on reconnect** (`apps/web/src/lib/backgroundActivityReporter.ts` `syncStateWatchers`, `handleOnline`, `scheduleRetry`; row `Activity.ts`): reports as soon as an environment connects on a new generation, instead of up to 75s later. Also retries once after 2s while visible, skips an unchanged report within 15s, and re-asserts after a superseded one.

### Timeline and lineage

Large. Touches `timelineLayout.ts`, `TimelineRows.tsx`, `TimelineResponse.tsx`, `SubagentRows.tsx`, `subagents.ts`, `TurnStatus.tsx`, `workLog.ts`, `ToolInspector.tsx`, `OpenThread.ts`, `ThreadView.tsx`, `lineage.ts`, `Environment.ts` (`startSideChat`).

- **Lineage reconciliation** (`apps/web/src/components/chat/threadSubagentsPanel.logic.ts` `reconcileProjectedSubagent`, `threadSubagents.ts` `resolveShellReconciledSubagentTiming`, `normalizeSubagentStatus`; row `lineage.ts`):
  - a newer run counts when the later of its request and start comes after the agent's completed, updated or started time;
  - statuses are fully normalised;
  - a parked agent shows as waiting with no elapsed time;
  - agents key by child with `selectLatestSubagentsByChildThread`.
- **Remote lineage rows** (`ThreadRelationshipsControl.tsx` `remoteByChild`, `isPreferredRemoteSubagent`, `useReopenedRemoteTasks` in `apps/web/src/state/entities.ts`; row `lineage.ts`):
  - follow-ups to one linked thread collapse to one row, where the live or newest task wins;
  - a finished task whose remote thread works again shows as running and counts in Running;
  - remote rows show elapsed time and prefer the remote shell's title.
- **Transfer rows don't flash** (`ThreadRelationshipsControl.tsx` `visibleRelationships`; row `lineage.ts`): while titles load, a transfer row with a missing node stays hidden unless the lookup failed.
- **Compact elapsed** (`AgentElapsed.tsx` `formatCompactElapsedSeconds`; row `lineage.ts`): 60 to 599 minutes read "1h 05m", not "1.0h".
- **promptTitle** (`packages/client-runtime/src/state/subagentRuntime.ts` `promptTitle`, exported; row `lineage.ts`): import it, so untitled subagents are cut by grapheme.
- **Inline subagents** (`apps/web/src/components/chat/MessagesTimeline.logic.ts` `deriveMessagesTimelineRows`, `INLINE_AGENT_LIMIT`, `agentDisclosure`; row `SubagentRows.tsx`, `subagents.ts`): subagents sit inline among the work rows, 3 then "+N more". Failed, waiting and request-pending children always show, and a completed delegated-task wake notice hides. The working row and the fold carry a running-agents count.
- **Waiting-on-subagents count** (`runningSubagentsAtRunTail`, `withoutSubagentDelegationRows`, `subagentRuntime.ts` `countLiveSubagentTurnItems`; row `TurnStatus.tsx` waiting on subagents): the count skips the run's own finished reply, drops `delegate_task` rows that have an app-owned subagent, and counts a linked thread once.
- **Compaction row collapse** (`deriveMessagesTimelineRows` `lastCompactionRunId`; row `TimelineRows.tsx` `CompactionRow`): a compaction right after another in the same run replaces it, unless the earlier one failed.
- **Failed compaction reason** (`MessagesTimeline.tsx` `ContextCompactionTimelineRow`; row `TimelineRows.tsx` `CompactionRow`): the whole reason shows; treflex copied the truncation.
- **Pending steer at the run tail** (`deriveMessagesTimelineRows` `isPendingSteer`; row `timelineLayout.ts`, a running turn's layout): a pending or optimistic steer shows after the ongoing tools and live row until the provider places it.
- **Viewed images** (`packages/client-runtime/src/work-log/presentation.ts` `workEntriesViewedImages`, `workEntryViewedImageDimensions`; row `TimelineResponse.tsx` `ViewedImages`): a running Read shows a loading frame, with space reserved from `viewedImageDimensions`.
- **Work-row labels** (`workEntryDisplayLabel`, `presentation.ts` `workEntryCommandDescription`, `workEntryFileLabel`, `workEntryFileAction`, `commandLabel.ts` `commandProgramName`; row `workLog.ts`): "Running · <description>", Created vs Edited, the `file-search` action, and relative program names on Windows.
- **Work-log status and paths** (`apps/web/src/session-logic.ts` `projectedWorkEntryStatus`, `apps/web/src/filePathDisplay.ts` `formatWorkspaceRelativePath`, `presentation.ts` `providerErrorPresentation`; row `workLog.ts`): declined tools read "declined", not stopped. Backslashes normalise and case folds only under a Windows root. Import the provider error presentation.
- **Tool inspector** (`apps/web/src/components/chat/V2ItemInspector.tsx`, `V2ItemInspector.logic.ts`, `ShellCommandBlock.tsx`, `FileSearchResults.tsx`, `FileReadResult.tsx`; row `ToolInspector.tsx`):
  - long commands clamp with Show more;
  - search results show matched lines, and the pattern only when the label lacks it;
  - a rename's old path is project-relative, and an edit row doesn't repeat its path;
  - file reads get an excerpt viewer and "not found" text;
  - JSON gets wrap points.
- **Thought preview** (`presentation.ts` `liveThoughtLine`; row `TurnStatus.tsx` current activity label, ours now but a bug): pass the slicer to `liveThoughtLine` rather than slicing first, so a later heading is still found.
- **OpenCode usage carry** (`packages/shared/src/orchestrationV2Timeline.ts` `withPreviousProviderTurnUsage`; row `OpenThread.ts` `applyEvent`): a completed turn that carries `turnTokenUsage` doesn't inherit the old `tokenUsage`.
- **Side chat fork retry** (`apps/web/src/components/chat/useSideChat.ts`, `@t3tools/client-runtime/unconfirmed-side-chat-fork`; row `Environment.ts` `startSideChat`): the fork's target and command ids are kept in sessionStorage before sending, so a retry after an unknown outcome or a reload reuses them. A side chat whose shell is missing or archived isn't opened.
- **Thread load failure** (`apps/web/src/components/ThreadRouteView.tsx` `useThreadLoadFailure`, `ThreadLoadFailedState`; row `missingThread.ts`): a thread that fails to load shows the error until a retry succeeds, not "Loading thread…".

### Markdown, links and terminal

Medium. Touches `Markdown.tsx`, `markdownTokens.ts`, `sanitize.ts`, `fileLinks.ts`, `userMessage.ts`, `TimelineRows.tsx` (`UserRow`), `markdownImage.ts`, `HtmlRender.tsx`, `McpApp.tsx`, `tableClipboard.ts`, `TableCopy.tsx`, `terminalLinks.ts`, `Infrastructure/terminalSession.ts`, `TerminalPanel.tsx`, `package.json`. Do the drive-path and home ports together, and the two terminal-link ports together.

- **Drive paths only from a host with them** (`apps/web/src/components/ChatMarkdown.tsx` `windowsDrivePaths`, `@t3tools/shared/markdownLinks` `absoluteFilePathMatches`, `inlineCodeFileLinkRegexFor`; row `fileLinks.ts`): pass `environment.capabilities.windowsDrivePaths`. A live regression: a Linux host's replies get `C:\` chips that open nothing.
- **`~/` uses the host's home** (`apps/web/src/markdown-links.ts` `resolveMarkdownFileLinkMeta`, `resolveInlineCodeFileLinkMeta`; row `fileLinks.ts` `fileLinkFrom`): pass `ServerConfig.homeDirectory`.
- **`file://` kept where only it marks a file** (`markdown-links.ts` `rewriteMarkdownFileUriHref`, `normalizeMarkdownLinkHrefKey`; row `fileLinks.ts`): `file:///nix/store/x/bin/tool` links.
- **Literal `%` in prose paths** (`ChatMarkdown.tsx` prose path escaping; row `Markdown.tsx` `FileChip`): a literal `%20` in a bare path opens that file.
- **Descriptive link labels** (`ChatMarkdown.tsx` `fileLinkChip(…, linkLabel)`, `apps/web/src/components/chat/MarkdownFileLink.tsx`; row `Markdown.tsx` `FileChip`): the label itself is the file link, with the chip's click, modifiers and menu.
- **Keyboard context menu on macOS** (`apps/web/src/contextMenuSource.ts` `openContextMenuFromKeyboard`; row `Markdown.tsx` `FileChip`): Shift+F10 and the ContextMenu key open the chip menu.
- **Codex question fences** (`packages/shared/src/codexQuestionBlocks.ts` `blankCodexQuestionFences`; row `sanitize.ts`): `:::question_for_user` and its closing `:::` are hidden in replies.
- **Same-origin thread links** (`parseThreadLinkHref(href, appOrigins)`; row `userMessage.ts` `threadLinkTarget`): an `https://<this origin>/<env>/<thread>` link opens in the client.
- **Delivery label** (`packages/client-runtime/src/userMessage.ts` `resolveUserMessageDelivery`; row `userMessage.ts` `steerLabel`): shows "Not sent" and "Cancelled".
- **Folded header file names** (`TimelineUserMessageRow.tsx` `foldSummary`, `composerFileLinksToPlainText`; row `userMessage.ts` `messageFold`): shows file names, not raw links.
- **Video first frame** (`apps/web/src/lib/videoFirstFrame.ts`; row `markdownImage.ts` `prepareVideoFirstFrame`): skips at `readyState >= 2` and seeks to 0.
- **HTML render** (`apps/web/src/components/chat/HtmlRenderFrame.tsx` `htmlRenderHeightFollower`, `savedScrolls`, `HtmlRenderDialog.tsx`; row `HtmlRender.tsx`): resize loops stop shaking the chat, scroll is kept across chat switches, and an expanded page reloads after a reconnect.
- **MCP Apps** (`apps/web/src/components/chat/McpAppFrame.tsx`; row `McpApp.tsx`): `ui/open-link` thread links open in the client, the bordered box keeps its 2px, the bridge binds to the served document, and XML opens sandboxed.
- **Table serializers** (`@t3tools/shared/markdownClipboard` `serializeTableElementToMarkdown`, `…ToCsv`, `…ToHtml`; row `tableClipboard.ts`): import them in place of the copy, for about 80 fixes (checkboxes, footers, merged cells, escaped pipes, footnotes, list numbers). Check treflex's DOM uses the markers it reads (`MARKDOWN_CHROME_SELECTOR`, `data-markdown-alert`, math wrappers).
- **Terminal links** (`@t3tools/terminal-ghostty/links`, `ThreadTerminalDrawer.tsx` `validateTerminalLink`; row `terminalLinks.ts`): import the module in place of the copy. It adds spaced paths, route folders, `file://` with a line, `(3,7)` positions, and the hostname and home arguments for `openLink`. Its matches overlap, so dedupe them and ideally validate before opening.
- **Terminal tab and pane clicks** (`ThreadTerminalDrawer.tsx` tab row `onClick`, `TerminalSplitPanes` `onPointerDownCapture`; row `TerminalPanel.tsx`): a click on a tab's padding activates it. A pane activates on capture; check first whether xterm swallows the bubbling event.

### Composer, send and rewind

Large. Touches `ThreadSession.ts`, `Composer.tsx`, `TurnStatus.tsx` (`QueuedRow`), `rewind.ts`, `compaction.ts`, `promptHistory.ts`, `composerMenu.ts`, `ComposerCommandMenu.tsx`, `composerFocusRedirect.ts`, `composerScroll.ts`, `viewport.ts` (`enterSends`), `App.tsx` (paste to focus), `Infrastructure/commandsImpl.ts` (`startTurnImpl`).

- **Rewind rules** (`packages/client-runtime/src/state/threadCheckpoints.ts` `findRevertCheckpoint`, `apps/web/src/components/ChatView.logic.ts` `deriveAvailableRevertTurnCounts`, `findProviderHandoffAtRewindBoundary` in contracts; row `rewind.ts`):
  - any checkpoint that isn't stale is rewindable, `error` included;
  - a `conversationOnly` checkpoint with no `appRunOrdinal` matches by `ordinalWithinScope`;
  - available counts become a map by run, adding the run before an inline provider handoff;
  - `rewindOutcome` accepts a fresh root provider thread whose first run follows the target.
- **Edit from here with parent history paged out** (`ChatView.logic.ts` `hasThreadStartCheckpoint`; row `rewind.ts` `threadStartAvailable`): with more history to load, the thread start still counts when a `fork` item targeting this thread is visible.
- **keptProviderTurns** (`packages/client-runtime/src/state/contextWindow.ts` `keptProviderTurns`, exported; row `compaction.ts` `compactBeforeSendTokens`): drops provider turns of rolled-back runs, so after a rewind the compact offer stops counting discarded context.
- **Context token rounding** (`apps/web/src/lib/contextWindow.ts` `formatContextWindowTokens`; row `compaction.ts` `formatContextTokens`): rounds half steps the same way every time.
- **Fork doesn't steal the view** (`apps/web/src/components/chat/useTimelineRewind.ts` `onForkFromRun`; row `ThreadSession.ts` `forkFromRun`): switches to the fork only if the source is still selected, after waiting for the fork's shell.
- **Wait for a session on send** (`packages/client-runtime/src/operations/commands.ts` `startThreadTurn` `waitForSession`, `onSent`; row `ThreadSession.ts` `send`): a send during a reconnect waits up to 15s for a session instead of failing, and the draft is kept until the message leaves.
- **First-line indentation** (`packages/shared/src/model.ts` `trimMessageText`; row `ThreadSession.ts` `send`, `promptHistory.ts`): trims only leading blank lines and trailing space, so a multi-line message keeps its first line's indent. The queued edit text in `TurnStatus.tsx` too.
- **Send now and steer rules** (`packages/client-runtime/src/state/threadWorkflows.ts` `startsOwnTurn`, `stopBlocksPromotion`, `threadCanSteer`, `composerDispatch.ts` `resolveComposerDispatchMode`, `QueuedRunsControl.tsx` `canSendRun`; row `ThreadSession.ts` `queueAction`, `Composer.tsx` `SendButton`):
  - a run with `outputSchema` starts its own turn, so it can't steer;
  - after Stop, only a slash command can be promoted;
  - a send forces Queue when the session can't steer, a stop was requested, or compaction blocks steering.
- **Follow-ups queue between turns** (`ChatView.logic.ts` `planComposerTurn`; row `ThreadSession.ts` `send`): a `queued` runtime counts as connecting, so a queue-default send waits behind it. Check what the server does with `auto` here first.
- **Stop click guard** (`ComposerPrimaryActions.tsx` `useStopPhase` `STOP_LANDED_CLICK_GUARD_MS`; row `ThreadSession.ts` `stoppingRun`): for 500 ms after a clicked Stop lands, clicks on the button that replaces it are swallowed.
- **Recall loads older prompts** (`ChatView.tsx` `createPromptHistoryReader`, `composerCommandKey.ts`; row `promptHistory.ts`): ArrowUp past the oldest loaded prompt loads one earlier history page per press.
- **Slash menu rules** (`useComposerMenuItems.ts`, `ChatComposer.tsx` `isTriggerAtPromptStart`, `packages/client-runtime/src/providerSkills.ts`; row `composerMenu.ts`): provider commands are offered after leading whitespace. The show-skills setting also hides Claude's skill commands. `dedupeSlashMenuItems` keeps a command whose name a skill shares.
- **Type and paste to focus** (`composerFocusRedirect.ts`, `usePasteToFocusComposer.ts` `shouldPasteToFocusComposer`; row `composerFocusRedirect.ts`):
  - keyCode 229 is ignored, and a single supplementary letter is accepted;
  - media controls and context menus count as controls;
  - Shift+key matches in `aria-keyshortcuts`;
  - digits are left alone while a question card shows options;
  - pasted files go to a blurred composer.
- **Home and End in an empty composer** (`pageScrollController.ts` `getTimelinePageScrollKey`; row `composerScroll.ts`): plain Home and End scroll the timeline to its ends.
- **Enter key guard** (`apps/web/src/composer-logic.ts` `composerSubmissionIntentForKey`; row `viewport.ts` `enterSends`): ignores keyCode 229 and key repeat.

### Models and new threads

Medium. Touches `modelOptions.ts`, `newThreadDefaults.ts`, `ThreadSession.ts` (`chooseModel`, `modelDisplay`), `Environment.ts` (`newThreadSession`, `addFolder`), `ProjectClone.tsx`.

- **Codex keeps an omitted model** (`apps/web/src/providerModels.ts` `RUNTIME_MODEL_CATALOG_DRIVERS`, `resolveSelectableModel` in `TraitsPicker.tsx` and `composerProviderState.tsx`; row `modelOptions.ts`): add `codex` and test membership with `resolveSelectableModel`.
- **Hidden model on a started thread** (`apps/web/src/modelSelection.ts` `applyInstanceModelPreferences` `keptSlug`, `useComposerSelection.ts` `preserveHiddenSelection`; row `modelOptions.ts` `applyModelPreferences`, `pickerList`): a model hidden after a thread picked it stays listed and named, with its traits, for that thread.
- **Model pick normalises options** (`useComposerSelection.ts`, `@t3tools/shared/model` `normalizeSelectionOptions`, `isSameModel`; row `ThreadSession.ts` `chooseModel`): options carried to a new model are rebuilt against its capabilities, Codex service tiers remap, and the thread's own options carry over by `isSameModel`.
- **Hidden plan agent** (`providerModels.ts` `withoutPlanAgentOption`; row `modelOptions.ts`): strips the stored value instead of falling back to the first option.
- **Model search by ID** (`ModelPickerContent.tsx` `rankModelPickerSearch` with `slug`; row `modelOptions.ts` `pickerList`).
- **Legacy Grok stays selectable** (`apps/web/src/providerInstances.ts`, `resolveReportedProviderEnabled` in contracts; row `newThreadDefaults.ts`): replaces `resolveProjectProviderInstanceEnabled`.
- **Reopened empty draft resets** (`apps/web/src/hooks/useHandleNewThread.ts` `isDraftAlreadyOpen`; row `Environment.ts` `carriedModel`): reopening an empty draft that isn't on screen re-applies the project's model and runtime mode.
- **Clone toasts** (`apps/web/src/components/ProjectCloneToastCoordinator.tsx`, `apps/web/src/state/projectClones.ts`; row `ProjectClone.tsx` `CloneToasts`):
  - Retry unsilences the project;
  - a toast the user closed stays closed until a running attempt fails;
  - a done toast stays tracked after its snapshot goes, and Open project silences the project.
- **Adding a folder keeps the current thread** (`CommandPalette.tsx` `captureProjectOpen`, `openAddedProject`; row `Environment.ts` `addFolder`): opens the project's thread only if the user hasn't moved meanwhile, and only for the latest add.

### Git and diffs

Medium. Touches `GitWork.ts`, `ThreadDetailsPanel.tsx` (the commit dialog's state), `ThreadSession.ts` (diff), `ThreadDetails.ts`, `DiffPanel.tsx`, `DiffCodeView.tsx`, `filePreview.ts` (`resolveDiffPathForWorkspace`).

- **Commit selection survives a failure** (`apps/web/src/components/GitActionsControl.tsx` `runGitActionWithToast`, `runDialogAction`, `featureCommitSelection`; row `GitWork.ts` `runGitAction`): exclusions and the message move to the parent and clear only when the commit is created, or the checkout moves off its `createdBranch`. `allSelected` means every listed file is selected.
- **Git failures show the reason** (`packages/client-runtime/src/errors/git.ts` `gitCommandErrorDetail`; row `GitWork.ts` `runGitAction`): toasts show `detail (reason)`, not the operation and cwd prefix.
- **Diff refetches on Git status** (`packages/client-runtime/src/state/revisionedQuery.ts` `workingTreeStatusRevision`, `branchChangesStatusRevision`; row `ThreadSession.ts` `followWorkspace`): a commit, checkout, pull or terminal edit outside a turn refreshes the diff, keyed on the selected repository's status.
- **Discarded turn leaves the panel** (`apps/web/src/diffPanelStore.ts` `selectTurn`; row `ThreadSession.ts` `openDiff`): a pinned turn that drops out moves to the latest turn, or the default scope.
- **Last-picked scope** (`diffPanelStore.ts` `defaultScope`; row `ThreadSession.ts` `diffSettings`): the diff opens on the scope picked last, device-wide. A latest-turn default falls back to branch while there are no turns.
- **No turn entries before a turn completes** (`DiffPanel.tsx`; row `DiffPanel.tsx`): hides "Latest turn" and the empty Turn submenu.
- **Nested repository files preview** (`DiffPanel.tsx` `repositoryFileTarget`; row `DiffPanel.tsx` `openFile`): a selected repository's file inside the thread folder opens in Files, not the editor.
- **`resolveDiffPathForWorkspace`** (`apps/web/src/diffFileActions.ts`; row `filePreview.ts`): accepts a drive-like relative name under a POSIX root and a folder ending in a space.
- **Scrolling cancels a file jump** (`apps/web/src/components/diffs/StyledDiffCodeView.tsx`; row `DiffCodeView.tsx`): scrolling while patches load stops the pending jump.

### File preview

Medium. Touches `FilePreviewPanel.tsx`, `FilePanel.ts`, `FileCodeView.tsx`, `filePreview.ts`, `DiffCodeView.tsx` (long-line notes), `Infrastructure/commandsImpl.ts` (`assetTextImpl`), `ThreadSession.ts` (`openFile`). After Git and diffs if both touch `filePreview.ts` at once.

- **Unknown attachment types** (`@t3tools/shared/filePreview` `filePreviewKind`, `AttachmentFilePreview.tsx`; row `FilePanel.ts`): show a no-preview message, not an error with Retry. A live regression: the shared kind now says "text".
- **Attachment text retries** (`AttachmentFilePreview.tsx`; row `Infrastructure/commandsImpl.ts` `assetTextImpl`): a dropped download retries once.
- **Image preview by revision** (`FilePreviewPanel.tsx` `WorkspaceImagePreview`; row `filePreview.ts`): keys on the file revision, not every agent command, and sends `hostOnly: true` inside the workspace.
- **Rendered Markdown stays rendered** (`FilePreviewPanel.tsx` `updateFileLinkReveal`; row `filePreview.ts`, `Infrastructure/preferences.ts` `RenderMarkdown`): a line link no longer drops it on a remount.
- **Markdown image base folder** (`FileMarkdownPreview.tsx` `imageBaseDir`; row `filePreview.ts`): handles a root folder and a timestamped folder.
- **No wrap toggle on SVG** (`FilePreviewPanel.tsx`; row `FilePreviewPanel.tsx`).
- **Unplayable audio** (`AudioPreview.tsx`, `FilePreviewPanel.tsx`; row `filePreview.ts`): shows no-preview with Save.
- **Read errors replace kept contents** (`apps/web/src/components/files/projectFilesQueryState.ts` `useProjectFileQuery`; row `FilePanel.ts` `reloadFile`): a renamed or deleted file's error shows; only a transport failure keeps the last contents.
- **Select all selects the file** (`ReadOnlySourcePreview.tsx`; row `FileCodeView.tsx`): Cmd/Ctrl+A selects only the file.
- **Source scroll kept** (`ReadOnlySourcePreview.tsx`; row `FileCodeView.tsx`).
- **Long-line notes for screen readers** (`ReadOnlySourcePreview.tsx`, `StyledDiffCodeView.tsx`; row `FileCodeView.tsx`, `DiffCodeView.tsx`): without them Chromium with an assistive app freezes for seconds.
- **Closing cancels downloads** (`FilePreviewPanel.tsx`; row `filePreview.ts` `playerSource`): closing a preview aborts its fetches.

### Usage and settings

Medium. Touches `Settings.ts`, `UsagePage.ts`, `SettingsView.tsx` (`ProvidersPage`, Usage), `providerSettings.ts`, `providerUpdates.ts`, `Infrastructure/serverConfigEvents.ts`, `brand.tsx`, `limits.ts`, `modelOptions.ts` (`instanceBadges`), `projectIcon.ts`, `Infrastructure/projectFavicons.ts`.

- **Usage access switch** (`apps/web/src/components/settings/ProviderInstanceCard.tsx` `readsUsage`, `updateUsageAccess`; row `providerSettings.ts` `usageAccessWrite`): a "Usage access" row on each provider, the way back out of an answered consent.
- **Re-read on scan settings** (`packages/client-runtime/src/state/server.ts` `usageScanSettingsAtom`; row `UsagePage.ts` `loadUsage`): the open Usage page re-reads when an instance's enabled state or usage access changes, from any client.
- **Usage summary caching** (`server.ts` `usageSummary`, `USAGE_STALE_TIME_MS`, `USAGE_IDLE_TTL_MS`, `usageSummaryPersistence`; row `UsagePage.ts` `loadUsage`): each window's summary is kept 2 minutes fresh and 30 idle. Settled daily summaries persist for a cold open. A failed provisional read falls through to the plain read.
- **Server config opt-ins** (`apps/web/src/connection/runtime.ts` `WEB_SERVER_CONFIG_SUBSCRIPTION_OPTIONS`, `packages/client-runtime/src/state/environmentServers.ts`, `serverConfigProjection.ts` `expandServerConfigStreamEvent`; row `Infrastructure/serverConfigEvents.ts` `SERVER_CONFIG_OPT_INS`, `Settings.ts` `applyConfigEvent`):
  - `keybindingsOverridesOnly` with the defaults digest;
  - `sparseSettings` with the defaults digest;
  - `modelCapabilityProfiles`;
  - `providerStatusDeltas`;
  - `knownConfigDigest`, so a reconnect gets `snapshotUnchanged`, which needs the subscribe input built per connect.

  Leave out `omitKeybindings`, which is for clients without a keybindings view.

- **Unchanged limit sources** (`serverConfigProjection.ts` `reuseUnchanged`; row `Settings.ts` `applyConfigEvent`): an unchanged `usageLimitSourcesUpdated` keeps the held value.
- **Usage access answer scope** (`apps/web/src/state/usage.ts` `canAnswer` with `AuthProvidersManageScope`; row `Settings.ts` `usageAccessRequests`): needs treflex to read session scopes, which nothing does yet; the approval card's project scope in Requests needs the same.
- **Checking provider status** (`apps/web/src/components/settings/providerStatus.ts` `getProviderSummary`; row `providerSettings.ts`): shows "Checking provider status" during the first check, not "Not found".
- **Reinstall needed** (`providerStatus.ts` `getProviderReinstallCommand`; row `providerUpdates.ts`): an install missing its platform package warns and offers Reinstall.
- **One-click update without a command** (`apps/web/src/components/ProviderUpdateLaunchNotification.logic.ts` `isProviderSettingsUpdateCandidate`, `hasOneClickUpdateProviderCandidate`; row `providerUpdates.ts`): a null update command means T3 Code runs the installer, so managed runtimes get Update.
- **Accent-insensitive model filter** (`ProviderModelsSection.tsx`, `@t3tools/shared/path` `foldSearchText`; row `providerSettings.ts`).
- **Distinct badge initials** (`@t3tools/client-runtime/state/provider-instance-display` `resolveProviderInstanceInitials`, `UsageLimitsPooled.tsx` `pickerInitials`; row `modelOptions.ts` `instanceBadges`, `limits.ts` `instanceBranding`): two instances whose initials collide get different badges.
- **Badge placement** (`apps/web/src/components/chat/ProviderInstanceIcon.tsx` `badgePlacement`, `providerInstanceTabMetrics`; row `brand.tsx` `ProviderIcon`'s badge): initials sit beside compact logos instead of covering them, and read clearly.
- **Project monogram** (`@t3tools/shared/projectMonogram`; row `projectIcon.ts`): import it, for one CJK character and whole Indic conjuncts.
- **Expired favicon link** (`apps/web/src/components/ProjectFavicon.tsx` `onRemoteLoadError`, `refreshProjectFaviconUrl`; row `Infrastructure/projectFavicons.ts`): a failed signed URL is refreshed once instead of falling back to the monogram for good.

### Requests

Large. Touches `ItemRequestViews.tsx`, `ItemRequest.ts`, `RequestViews.tsx`, `RuntimeRequest.ts`, `turnItemView.ts`, `timelineLayout.ts` (`entryFacts`), `workLog.ts` and `ToolInspector.tsx` (answers), `Infrastructure/commandEffects.ts`, `Infrastructure/commandsImpl.ts`. The answer display waits for Timeline and lineage, which also edits `workLog.ts` and `ToolInspector.tsx`.

- **Feedback request card** (`apps/web/src/components/chat/FeedbackRequestCard.tsx`, `@t3tools/client-runtime/feedback-request`; row `turnItemView.ts` `feedback_request`):
  - the pending card asks "Send this report to the T3 team?" and previews the fields, trace and summary, with an include-conversation switch;
  - Send and Don't send post to `agentFeedbackAnswerRequest`;
  - the answered row shows Sent, Not sent or Closed and opens the preview;
  - an inherited row shows "Waiting in the original thread".
- **Handoff request card** (`HandoffRequestCard.tsx`, `@t3tools/client-runtime/handoff-request`, `apps/web/src/state/threadHandoff.ts`, `createThreadHandoffEnvironmentAtoms` in `packages/client-runtime/src/state/peerLinks.ts`; row `turnItemView.ts` `handoff_request`): lists target machines and projects from `threadHandoffOptions`, moves with the turn item's id, and Decline cancels. The answered row shows Accepted, Declined or Closed. Linking an unlinked machine from the card needs stock's thread move and linkable-machine list, so start without it.
- **Standalone and persistent** (`apps/web/src/session-logic.ts` `STANDALONE_V2_ITEM_TYPES`, `PERSISTENT_RESOURCE_V2_ITEM_TYPES`; row `timelineLayout.ts` `entryFacts`): `handoff_request` and `feedback_request` never group with work and survive a superseded attempt's fold.
- **Answer with the picked model** (`packages/client-runtime/src/state/threadRequests.ts` `questionAnswerModel`; row `RuntimeRequest.ts` `canAnswer`): when the question answers by message and the composer's pick is on another instance, the answer carries `modelSelection`.
- **Answered questions show answers** (`packages/client-runtime/src/work-log/userInput.ts` `getQuestionAnswerHistory`, `TimelineWorkEntryRow.tsx`; row `workLog.ts`, `ToolInspector.tsx`): picked labels and empty answers show, with attachment paths stripped by the shared `questionAnswers.ts`.
- **Secret optional fields** (`SecretRequestCard.tsx` `canSave`, `secretRequestAnswerInput`; row `ItemRequestViews.tsx`): Save is allowed when only optional fields are empty.
- **Secret card fixes** (`SecretRequestCard.tsx`, `secretRequestReasonParts`; row `ItemRequestViews.tsx`):
  - the reason keeps its line breaks, and its sign-in link sits inside it, replacing "Open host";
  - Edge's own reveal button is hidden;
  - the caret stays put when Show toggles;
  - an environment-variable-shaped label shows as the input prefix.
- **Outcome rows wrap** (`apps/web/src/components/chat/WorkLog.tsx` `WorkLogRow` `wrapLabel`; row `ItemRequestViews.tsx` `OutcomeRow`): a long secret name no longer hides "· Saved".
- **Approval card** (`TimelinePendingApprovalRow.tsx`, `ApprovalText.tsx` `approvalTextParts`, `PushHooksApprovalDetails.tsx` `pushHooksApprovalRows`, `ComposerPendingApprovalActions.tsx` `PROJECT_APPROVAL_LABEL`; row `RequestViews.tsx`):
  - unprintable characters show by name, and long text is cut in the middle;
  - a push-hooks approval shows the branch and hook rows;
  - a project-scoped option shows as "Always allow in this project", only with `AuthSettingsWriteScope`.
- **Question card keys** (`ComposerPendingUserInputPanel.tsx` keydown, `answerBoxShortcutDigit`; row `RequestViews.tsx`):
  - Option/Alt+digit in the answer box picks an option, and its badges show the modifier;
  - held keys are ignored, and popups block the shortcut;
  - after an answer, focus moves to the next question's options, scrolled to the top.

### Attachments, dictation and media

Medium. Touches `attachmentIntake.ts`, `Infrastructure/composerFiles.ts`, `Infrastructure/imagePreparation.ts`, `Environment.ts` (`FileAttachmentLimit`), `Composer.tsx` (upload percent, dictation keys), `Dictation.ts`, `Infrastructure/dictation.ts`, `Infrastructure/speech/`, `VoiceModels.ts`. The `Composer.tsx` ports go after Composer, send and rewind.

- **2 GB direct uploads** (`composerAttachmentFiles.ts` `environmentFileUploadLimit`, `packages/client-runtime/src/state/attachments.ts` `directFileAttachmentUploadBytes`, `uploadTooLargeMessage`, `packages/client-runtime/src/connection/routes.ts` `isDirectUploadConnection`, `attachmentUploadQueue.ts` `uploadBytes`; row `composerFiles.ts` uploads, `postFile`): a direct LAN or Tailscale connection allows 2 GB, with a message that says so. The upload times out on a stall, not after a fixed 5 minutes.
- **Image MIME inference** (`composerAttachmentFiles.ts` `composerImageMimeTypeOverride`, `@t3tools/shared/image` `imageMimeType`, `GENERIC_MIME_TYPES`; row `attachmentIntake.ts`): `image/jpg` and `.jfif` are images, more generic types are inferred, and `notes.constructor` isn't an image.
- **Byte-compare duplicates** (`composerAttachmentFiles.ts` `composerFilesHaveSameBytes`, `useComposerAttachmentIntake.ts` `keepDistinctFiles`; row `attachmentIntake.ts` `attachmentKey`): a file matching one held by name, type and size is dropped only when its bytes match.
- **Paste and drop decisions** (`composerAttachmentFiles.ts` `shouldHandleComposerAttachmentPaste`, `clipboardHtmlImageContent`, `clipboardImageNotReady`, `workspaceFileDrop.ts` `splitTransferredFiles`; row `attachmentIntake.ts`):
  - text that only names the pasted files attaches them;
  - a copied message with text and an image pastes the text and attaches the image;
  - an image that hasn't arrived from another device yet reports an error.
- **Image preparation** (`apps/web/src/lib/imageCompression.ts` `isDecodableImage`, `fileNameForMimeType`; row `Infrastructure/imagePreparation.ts`): a small image is decoded before it is accepted, and a renamed file's name is capped without splitting a surrogate pair.
- **Spaces-only names** (`useComposerAttachmentIntake.ts`; row `composerFiles.ts`): become "file" or "image".
- **Upload percent** (`packages/client-runtime/src/uploadProgress.ts` `wholeUploadPercent`; row `composerFiles.ts` upload status).
- **PCM resampler** (`apps/web/src/speech/pcmResampler.ts`; row `Infrastructure/speech/`): rates below 16 kHz interpolate up instead of throwing, downsampling filters at each output's position, and passthrough clamps to ±1.
- **Dictation stream timing** (`pcmWorklet.ts`, `browserVoiceInput.ts` and `browserPcmCapture.ts` `recording`; row `Infrastructure/speech/`, `Infrastructure/dictation.ts`): 100 ms chunks, and the stream opens only once audio flows, so live dictation survives the microphone prompt.
- **Muted microphone** (`browserPcmCapture.ts`; row `Infrastructure/dictation.ts`): a track muted at start or while the worklet loads, or a stopped AudioContext, raises `microphone-disconnected`.
- **Prewarm** (`packages/client-runtime/src/voice-input/environment.ts` `prewarmEnvironmentSpeech`, `useEnvironmentSpeechInput.ts` `prewarm`; row `Dictation.ts`): hovering or pressing the mic prepares the model when the server can.
- **Escape guards** (`apps/web/src/speech/useDictationShortcut.ts`; row `Composer.tsx` dictation keys): Escape leaves dictation alone while an input method composes or a dialog, menu, drawer or find bar is open.
- **Composer editable while dictating** (`voiceInputSession.ts`, `useEnvironmentSpeechInput.ts`, `packages/client-runtime/src/voice-input/controller.ts`; row `Dictation.ts`): typing stays allowed, and the transcript lands relative to the live draft.
- **Download error reason** (`voice-input/environment.ts` `speechModelDownloadErrorDetail`, `isSpeechModelBusyError`; row `VoiceModels.ts`): shows the server's detail; check whether `serverError(…).message` already does.

### Keybindings and commands

Medium. Touches `keybindings.ts`, `index.tsx`, `App.tsx` (`runCommand`, `resolve`), `CommandPalette.tsx`, `paletteRanking.ts`, `keybindingRows.ts`, `SettingsView.tsx` (Keybindings page), `keybindingsWarning.ts`, `Environment.ts` (`Server/Config` receiver). The palette ranking waits for Sidebar and row status's search port.

- **Shortcut matcher** (`apps/web/src/keybindings.ts` `resolveShortcutCommand`, `matchShortcutCommand`, `packages/shared/src/keyboardLayout.ts` `trackKeyboardLayout`, `getKeyboardLayoutMap`; row `keybindings.ts`):
  - exact keys match before the dotted-I fallback;
  - the live layout map feeds the matcher, which needs `trackKeyboardLayout` started in `index.tsx`;
  - candidates rank by typed symbol, then shifted bracket, then rule index, so Ctrl+Shift+[ on JIS goes back.

  `TerminalPanel.tsx` `passKey` gets the same fixes.

- **Adjacent thread wrap** (`apps/web/src/components/Sidebar.logic.ts` `resolveAdjacentThreadId`; row `keybindings.ts` `adjacentThread`): wraps at both ends, and a thread not in the list starts from the first or last row.
- **`chat.new` in the filtered project** (`apps/web/src/shortcuts/chatRouteCommands.ts` `resolveScopedNewThreadProjectRef`; row `App.tsx` shortcut dispatch): with the sidebar filtered to one project, the shortcut starts a thread there instead of opening the picker.
- **Context flags** (`chatRouteCommands.ts` `draftThreadRoute`, `rightPanelOpen`; row `App.tsx` shortcut dispatch): user rules can match them.
- **Settle and pin ignore key repeat** (`apps/web/src/components/chat/useThreadLifecycle.tsx` `thread.settle`, `thread.pin`; row `Environment.ts` `toggleSettleOpenThread`).
- **Labels from rule context** (`keybindings.ts` `shortcutContextForCommand`; row `keybindings.ts`): a command bound only under a focus context still gets a label.
- **Palette Escape steps back** (`apps/web/src/components/CommandPalette.tsx` `submenuEscapeRef`, `escapeLabel`; row `CommandPalette.tsx`): Escape in a submenu returns to its parent, and the footer reads "Back".
- **Palette Backspace guard** (`CommandPalette.tsx` `onKeyDown`; row `CommandPalette.tsx`): a held or modified Backspace doesn't leave the submenu.
- **Palette match ranking** (`apps/web/src/components/CommandPalette.logic.ts` `filterCommandPaletteGroups`, `CommandPaletteThreadItems.tsx` `canLead`, `leadFor`; row `paletteRanking.ts`):
  - exact-phrase message matches get an "In messages" group between whole-name and weaker matches;
  - whole-name matches get their own groups, which secondary rows such as the open thread never join;
  - the thread limit grows by the secondary rows and phrase matches;
  - the leading message match sits above project-only matches.
- **Keybindings page rows** (`apps/web/src/components/settings/KeybindingsSettings.logic.ts` `KEYBINDING_GROUPS`, `COMMAND_LABELS`, `keybindings.ts` `formatShortcutKeyParts`; row `keybindingRows.ts`):
  - Back and Forward group under Navigation;
  - stock's labels for the newer commands;
  - pills from `formatShortcutKeyParts`, so `mod++` draws, keys read Esc and Up, and modifiers match the platform.
- **Keybindings warning at startup** (`apps/web/src/components/KeybindingsUpdateToast.logic.ts`; row `keybindingsWarning.ts`): a file already invalid at connect warns once per distinct problem from the snapshot, and a snapshot never toasts success.

### Styles

Small. Touches `App.tsx`, `Sidebar.tsx` (`SidebarToggle`, `SidebarHeaderButton`), `ui/PageHeader.tsx`, `SidebarRail.tsx`, `CommandPaletteContent.tsx`, `CommandPalette.tsx` (`PaletteRow`), `styles.css`. After Sidebar and row status and Keybindings and commands, which edit the same files.

- **Redundant titlebar token** (`apps/web/src/index.css`; row `App.tsx`): drop `max-sm:[--workspace-titlebar-control-size:--spacing(8)]`, which `styles.css` already sets.
- **Sidebar toggle position** (`apps/web/src/components/AppSidebarLayout.tsx` `SidebarControl`, `--workspace-controls-left-inset` in `index.css`; row `sidebarWidth.ts`, `SidebarRail.tsx`, `App.tsx` sidebar width): both the sidebar's toggle and the collapsed page header's sit at `--workspace-controls-left`, centred on the icon column, without stock's dropped `ml-px`.
- **Header button touch target** (`apps/web/src/components/sidebar/SidebarThreadHeader.tsx` `SidebarHeaderIconButton`; row `threadSearch.ts`, `Sidebar.tsx`): `not-pointer-fine:overflow-visible` on the button, a `-z-10` hit-area span that takes pointer events, and `isolate` on the row. Treflex copied the clipped span.
- **Palette rows on `PickerRowContent`** (`apps/web/src/components/ui/picker-row-content.tsx`, `CommandPaletteResults.tsx` `CommandPaletteResultContent`, `PrefixedTitle`, `ThreadSearchMatch.tsx`; row `CommandPaletteContent.tsx`): the icon centres on the title line with the description under it, titles get their own `dir`, nested "New thread in <name>" rows use `PrefixedTitle`, and hint lines truncate their value in a `<bdi>`.
- **Rail drag on WSLg** (`apps/web/src/hooks/useResizeDrag.ts`, `apps/web/src/lib/pressPointer.ts` `isPressMove`; row `SidebarRail.tsx`): a press's moves reported as pen events with another pointer id still drag.
- **Dead backdrop tokens** (row `styles.css` `--dialog-backdrop`): the two tokens are no longer read; delete them.

### Checked, nothing to port

- `resolveChangesTotals` `filesOmitted`: treflex computes no breakdown and never asks the server to omit files.
- `actionIsDefaultBranch` via `isDefaultRef`: treflex reads one status, whose `isDefaultRef` it already uses.
- Keybindings file opened as exact: stock opens it without `exactPath` too.
- `needsUsageAccess` in the limits view: arrives through the shared `limitsNotice`.
- Subagent wake no longer folds the answer, and stock's fold-retained replies: fold grouping is ours now.
- Attachment-path stripping in question answers: comes with "Answered questions show answers".
- Usage report timing: ported; the rest is "Usage summary caching".
- The workflows inbox: a page of its own, below.

### New in stock, not ports

For Tam to pick from: the Workflows page and inbox; cancelling a running push; host pressure warnings; `/fork`; reordering queued messages; drag-to-collapse sidebar; Ctrl+Tab recent threads; folder previews of six threads with a folder dot; dropping a thread on a folder to move it; usage bars showing used or remaining; changed-image previews in diffs; Claude's Auto shown unavailable where its settings turn it off; chat file links opening in a dialog or the diff; download from Files and chat links; table "Copy for chat apps" and "Copy as PNG"; the new commands (`thread.toggleRead`, `thread.previousTurn`, `thread.nextTurn`, `composer.sendAndNextThread`, `terminal.previous`, `terminal.next`, `rightPanel.toggleMaximized`, Escape for `thread.stop`).

## 3. Missing features

Each item groups related gaps from `issues.md`, which lists them in full. They can run in parallel, apart from items that touch the same view. **On hold until the client moves to treflex 0.4.0** (Tam, 2026-11-24): 0.4.0 changes the public API, so anything built on 0.3 now would be ported twice.

- **Stock features from the 2026-11-22 sync,** Tam's picks:
  - **What's left of side threads.** Subagents and side chats open beside the thread or in its place. Still missing:
    - linked-environment threads, which need peer-link reads;
    - the side chat header's "Add to chat" and Delete;
    - `/side` and `/btw`;
    - the read-only bar's live status line (stock's `formatProviderSubagentStatus`), and the pane's "Subagent of" and "Context from" dividers;
    - tabs and keeping the open side thread across a reload, under "Multi-surface right panel tabs";
    - forgetting the session of a side chat that was deleted unused, which stays until reload.
- **Composer.** `@` thread items and chips in place of markdown links, the built-in `/model` and `/clear`, keyboard shortcuts, project skills from the workspace snapshot with the Show skills in slash menu setting, and stock's steer-while-approvals-show override. See "Composer: no stash…" and "A send during a run…".
- **Sidebar.** Moving on from the open thread when it's snoozed, stock's sweep (drag from a row's Settle, Un-settle or Wake across others), the Archived undo notice, the auto-settle toggle, and snooze presets on the Threads settings page, which the custom snooze dialog's "Edit snooze options" link needs. See the "Sidebar" entries.
- **Archive and Unarchive in a project's sidebar menu** (Tam, 2026-12-06). Neither client has it there today, only under Settings → Projects (`SettingsView.tsx`), so clearing out one-off projects, such as cold-build runs, takes a trip to Settings for each. Use the same project command that Settings sends. An archived project with active threads stays at the bottom of the sidebar, so its menu needs Unarchive.
- **Thread details and git.** Context and usage rows, environment and worktree pickers, git progress phases and hook output, View PR, Initialize Git and Publish repository. See "Thread details" and "Thread details, git".
- **Multi-surface right panel tabs.** Stock's tab strip (`RightPanelTabs.tsx`, `rightPanelStore.ts`): the diff, side threads and other surfaces open as tabs side by side, with "+", maximize and reordering, and the open tabs and side thread kept across a reload. See "Right panel: … No tabs or maximize".
- **Diff panel.** The Commits submenu, the base ref picker, the file tree, hide test files and lazy loading of large Git diffs. See the "Diff panel" entries.
- **Terminal.** The thread's other server terminals as tabs, from the terminal metadata stream, and stock's script reuse of an idle shell. See the terminal entries under "Skipped for the prototype" and "Thread details, scripts".
- **Right panel surfaces.** The rest of Files, then Pull request and Browser, which the launcher lists but disables (Tam left the order open, 2026-11-23). Keep right-panel changes from the diff panel and these from running at once.
  - What's left of Files: the folder browser (`FileBrowserPanel`, `FileExplorerPane`, the breadcrumbs' folder menus), which the launcher's Files entry opens, then the header's editor picker, editing and saving, the large-text viewer, and the PDF, Office, font, notebook, Mermaid, HTML and delimited-table previews. See "Files preview".
- **Settings pages.** Build the pages greyed out in the nav, starting with Labs, Worktrees and Source control (Tam left the order open, 2026-11-23).

## 4. Performance

- **A cold open from HTTP and a cache.** Load the first snapshot over HTTP and seed it from a persisted thread cache, as stock does, so a reload doesn't wait on a socket snapshot. See "Mismatch: a cold open takes a full socket snapshot".
- **Jump into history.** Support `throughEntryId` history pages, which jump-to-row needs once the timeline is virtualized. See "History pages load older rows only".
- **Virtualize the timeline.** The timeline window only grows as you scroll up, so a long thread scrolled back through keeps every row mounted: 162 MB of heap against stock's 60 MB in `docs/benchmarks.md`. When the next turn starts, the window collapses to the tail in one long task, 184 ms unthrottled and about 860 ms at 4× CPU. Prototype on [virtua](https://github.com/inokawa/virtua)'s Solid list first. Then rerun the benchmark's long-thread case and check by hand that treflex still matches stock in four cases: staying pinned to the bottom while streaming, Load earlier without a jump, jump-to-row, and a streaming row that grows. If virtua can't match stock in one of those, port `@legendapp/list` (MIT): its `src/core` is framework-free, and only its React container layer needs a Solid rewrite. Carry over T3 Code's `patches/@legendapp__list@3.7.2.patch` too.

## Waiting on treflex

- **Move to treflex 0.4.0** once it ships. The missing features wait on this. Do the following with the move:
  - **A dev-only state hook** (Tam, 2026-11-24). It lets threads check live state directly, not through DOM `evaluate` calls (about 2,800 in the friction review). This is the shape treflex Main recommended; it's recorded on their "why mode" item (reflex `81541ef5`), which will keep it working or give a one-line move.
    - Call `createActivityLog(runtime)` in setup, and again in a restore's setup.
    - Under `import.meta.env.DEV` only, set `window.__treflex = { state: () => runtime.state, select: (selector, node = runtime.state) => runtime.select(selector, node), log: () => runtime.select(readLog, runtime.state) }`. `readLog` reads the `ActivityLog` external, as treflex's `restart-and-records.md` shows.
    - Keep it read-only: leave out `runtime`, since `dispatch` writes real state. State isn't redacted, so the hook must never reach production.
    - In 0.4, `runtime.select(sel, node)` replaces `processSelector(sel, () => x)`, and log fields are camelCase (`kind`, not `Kind`).
    - Tell threads about the hook in this app's `CLAUDE.md`, with an example `evaluate` snippet, and say that the preview is for layout and screenshots.
    - `inFlight(action, owner)` through `select` answers what's running until "why mode" adds a list of running work.
  - **Before the codemod:** give `EnvironmentReceiver`'s `"Server/Config"` case the return type `IOpenGenerator`. Without it TypeScript 6 types the receiver as `any`, and the codemod misses 8 renames in `Model.test.ts`.
  - **After it:** expect about 15 source edits and a test sweep, guessed at half a day. The 5 `Request` reads in `TimelineRows.tsx` and `ThreadDetailsPanel.tsx` compile unchanged and would read `undefined`, so rename them along with the intersection types in `GitWork.ts` and `ThreadSession.ts`. A trial at `bce0beae` is in `G:\Sorted\Code\t3code-dev-home\notes\treflex-0.4-review.md`.
  - The router isn't part of the move. Whether to adopt it is Tam's call, afterwards.
- **Checks that keep agents off React habits.** treflex's verdicts are in `docs/wip/13-external/views-start-work-from-their-lifecycle.md` in the reflex repo. When each one ships, turn it on here and fix what it finds.
  1. **A development diag in treflex-solid** for a dispatch into main state from a component or effect. It waits until treflex has chosen its Solid 2 route.
  2. **A restore-under-views check** for the main-or-component-state rule comes after resume's piece 4c.

  Screen-caused work, such as loading the next page when a list's end scrolls into view, gets a named opt-in at the call site instead of being banned.

## Server

- **A usage tool for agents.** No MCP tool exposes usage limits, so a thread can't check headroom before large work. Add a read-only tool that returns the snapshot the usage ring shows: per provider, each window's percent used and reset time. Keep the handler thin over the existing usage service, with its type in `packages/contracts`. Upstream's rule that what a user can see an agent can reach makes it a candidate upstream PR; Tam decides whether to raise one.

## Lint

- **A reason on every lifecycle callback.** treflex dropped `require-lifecycle-reason`, since the repo already has the tool. Extend `t3code/no-unreasoned-state-sync` in `oxlint-plugin-t3code/` to Solid's `onSettled`, `createEffect`, `createTrackedEffect`, `createRenderEffect` and `onCleanup`, for `apps/treflex-web/**` only, with its suppression-reason rule applying there too. Then annotate the existing sites with their reasons.

## Repo

- **Delete `Tgoh/t3code-archive`.** `Tgoh/t3code` is public, with Actions, Issues, Projects and Wiki off. The private archive holds the old history; Tam deletes it once happy. Never push a branch made before the cutover: its history isn't connected and would bring the old commits back.

## Housekeeping

Any time; none of it touches the client.

- **Record the verdicts.** Add treflex's verdicts to the "Feedback for treflex" section of `issues.md`. The friction write-up is at `G:\Sorted\Code\t3code-dev-home\notes\treflex-friction-from-t3code-port.md`, and the treflex side's verdicts are in the reflex repo's `docs/wip` (commit 2b37348).
- **Server start time.** On a server restart, check whether the roughly 50 seconds between launch and the first log line comes back. See `G:\Sorted\Code\t3code-dev-home\dev-stack\server.log`.
