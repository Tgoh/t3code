# Stock bugs

Bugs found in stock T3 Code (`apps/web`, `packages/client-runtime`, the server) while porting or comparing. Some may be worth reporting or fixing upstream. Each entry says where the bug is, what goes wrong, whether it was reproduced, and whether treflex has the same bug.

## Broadcast mode: a theme's CSS can show hidden text

- **Where:** `apps/web/src/hooks/broadcast.css`, whose rules aren't `!important` and leave the text's own `text-shadow` alone, and the code field in `apps/web/src/components/settings/OpenRouterSignIn.tsx`, which has no `data-broadcast-field`.
- **What goes wrong:** a theme with an offset text shadow draws a hidden detail's letters again beside the gray bar, and one that styles `::highlight(broadcast)` removes the bar. A code typed to finish an OpenRouter sign-in shows in any theme.
- **Status:** both theme cases reproduced on 2026-12-28 in Chromium with stock's CSS on this client's page. The code field was read from the code.
- **Treflex:** not affected; `broadcastMask.css` outranks a theme's CSS, and the field is marked.

## Find in thread: a sidebar message result leaves the caret in the message box

- **Where:** `selectThreadSearchResult` in `apps/web/src/components/Sidebar.tsx`, and `useFocusComposerOnThreadOpen`, which takes the focus back from `FindBar`.
- **What goes wrong:** picking a message result in the sidebar opens find on the match, but the caret ends in the message box, so Enter and typing don't reach find. The same result picked in the command palette leaves it in the find field.
- **Status:** reproduced on 2026-12-29 at 1280 px in Chromium.
- **Treflex:** not affected; both leave the caret in the find field.

## Guest links: a new link refused for the wrong reason

- **Where:** `create` in `apps/server/src/guest/GuestShareService.ts`, which turns every refusal from `decideGuestShareCommand` into `thread_unavailable`.
- **What goes wrong:** with a guest's message still waiting, a new link is refused with "This thread cannot be shared." The decider's own reason, "Answer or dismiss waiting guest messages before replacing this link.", is dropped.
- **Status:** read from the code on 2026-12-28, not reproduced, since it needs a real guest.
- **Treflex:** not affected; the dialog says to answer the messages first and disables Create link.

## Guest links: the header covers the thread's title on a phone

- **Where:** `GuestShareIndicator` in `apps/web/src/components/chat/ChatHeader.tsx`, which doesn't shrink.
- **What goes wrong:** at 390 px, "Ada is a guest" and Stop sharing cover the project and thread names.
- **Status:** seen in stock web with made-up share data on 2026-12-28.
- **Treflex:** not affected; the name is left out on a phone.

## New thread: "Open file in preview browser" fails before the first message

- **Where:** `openFileInPreview` in `apps/web/src/browser/openFileInPreview.ts`, which asks for a `workspace-file` address by thread id, where an unsent draft needs a `draft-workspace-file` one by folder.
- **What goes wrong:** the server doesn't know the draft's thread yet, so the button shows "Unable to open file in browser: Failed to resolve workspace context."
- **Status:** reproduced in stock web with an HTML file on 2026-12-28.
- **Treflex:** not affected; `openFileInBrowserTab` signs a draft's file by its folder.

## Timeline: a finished turn folds away every reply but its last

- **Where:** `deriveTurnFolds` in `apps/web/src/components/chat/MessagesTimeline.logic.ts`, which hides every entry of a run except its terminal reply (`deriveTerminalAssistantMessageIds`, the run's last assistant message). Only Codex marks a `final_answer` phase that `retainedAssistantReplyEntryIds` keeps; Claude doesn't.
- **What goes wrong:** an agent that answers, then calls a tool and writes a short follow-up has its answer folded under "Worked for …" with the thinking and tool calls; only the follow-up shows. Claude does this often (an answer, then `t3_thread_send`, then "I've sent it"), so the reader takes the follow-up for the whole reply and misses the answer.
- **Status:** Tam hit it in daily use, for example reflex Main (`50928a41-767b-4fe9-90a0-3bb92cf1292f`), run 1746: the answer at position 14818 sat under the fold and only 14820 showed. Reproduced in stock web (5733) on that turn on 2026-12-09.
- **Treflex:** shared it until 2026-12-09, when `turnFolds` in `timelineLayout.ts` stopped folding replies: each stretch of work between shown rows now folds on its own.

## Timeline: earlier rows can jump the view on iOS mid-scroll

- **Where:** `ScrollAdjust` in `@legendapp/list` 3.7.3 (`react.mjs`), which `MessagesTimeline.tsx` drives with `maintainVisibleContentPosition={{ data: true, size: true }}` on a scroller set to `[overflow-anchor:none]`.
- **What goes wrong:** when rows are added or resized above the viewport, it corrects with `el.scrollBy` straight away. Its `isDragging` and `isMomentumScrolling` checks are fed only by React Native's scroll callbacks, so on the web they never hold a correction back. iOS Safari overwrites a scroll change made while a finger is panning, and stops momentum at one made while flinging. So a correction during a touch is lost (the view jumps by the inserted height) or cuts the fling short.
- **Status:** found by reading the code on 2026-11-23. Tam confirmed it on an iPhone the same day: stock hitches on every row that lands above the view while scrolling up.
- **Treflex:** the timeline in `ThreadView.tsx` is bottom-anchored (`column-reverse`), so rows land above the viewport mid-gesture with no correction; growth at the tail while the reader is up the thread is held until the touch and its momentum end.

## Diff panel: the turn picker offers turns the server refuses

- **Where:** the Turn submenu in `apps/web/src/components/DiffPanel.tsx`, from `deriveThreadCheckpointSummaries` in `packages/client-runtime/src/state/threadCheckpoints.ts`, which lists every checkpoint with an `appRunOrdinal`.
- **What goes wrong:** an interrupted or failed turn is listed, but `CheckpointDiffQuery.ts` serves only completed runs, so picking one shows "Failed to load turn diff" and "No patch available for this selection."
- **Status:** reproduced on 2026-11-23 in the Test project's "Live State Check File Creation" thread: Turn 5 to Turn 15 are interrupted runs, and Turn 5 fails to load.
- **Treflex:** not affected. Its picker lists the turns the server serves (`diffTurns` in `OpenThread.ts`), apart from a run outside the loaded history window, whose status it doesn't hold.

## Diff panel: the toolbar doesn't fit a phone

- **Where:** `headerRow` in `apps/web/src/components/DiffPanel.tsx`.
- **What goes wrong:** at 390 px wide the buttons keep their size, so the counts cover the scope select, which can't be read or pressed, and the file tree button is cut off at the panel's edge.
- **Status:** reproduced on 2026-12-28 in the web client at 390 px on a branch with changes.
- **Treflex:** shared it until 2026-12-28, when its toolbar took a second row in a narrow panel.

## Diff panel: a failed expansion of unchanged lines shows nothing

- **Where:** `loadDiffFiles` in `apps/web/src/components/DiffPanel.tsx`, whose errors `@pierre/diffs` only writes to the console.
- **What goes wrong:** when a file changed after its diff was read, or can't be read, pressing the arrow beside "unmodified lines" does nothing. The message written for it, "This file changed since the diff was loaded. Refresh the diff to expand it.", never reaches the screen.
- **Status:** reproduced on 2026-12-28 in the web client, by adding a line to a file just before pressing the arrow.
- **Treflex:** doesn't share it. The message shows as a toast.

## Settings: Archive confirmation describes a second click it doesn't ask for

- **Where:** the Archive confirmation row in `GeneralSettingsPanel`, `apps/web/src/components/settings/SettingsPanels.tsx`.
- **What goes wrong:** it says "Require a second click on the inline archive action before a thread is archived", but `confirmThreadArchive` opens an `Archive thread "…"?` dialog from the thread menu in `Sidebar.tsx` and `useThreadActionMenu.ts`. No inline archive action asks for a second click.
- **Status:** found by reading the code on 2026-11-23, not run.
- **Treflex:** copies the description in `settingsPages.ts`, and the setting gates the thread menu's Archive dialog, as stock's does.

## Settings: a notification mode waiting on the browser can undo a later pick

- **Where:** the mode select's `onValueChange` in `apps/web/src/components/settings/NotificationSettings.tsx`.
- **What goes wrong:** the select is disabled while the browser's permission prompt is up, but by component state. Pick a mode that notifies, leave Settings with the prompt open, come back and pick Sound only: answering the prompt then saves the first mode over the second.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** not affected. A newer pick stops the one still waiting.

## Server: a restart drops pending idle compactions

- **Where:** `apps/server/src/orchestration-v2/IdleCompactionService.ts`. Timers live in memory, as its doc comment says.
- **What goes wrong:** a server restart within the hour after a turn completes drops that thread's compaction, so its next turn rereads the whole context uncached.
- **Status:** reproduced on 2026-11-22: the Notes Main thread's turn finished at 18:35, and the 18:40 and 18:43 restarts lost its 19:30 compaction. Upstream has an open fix by a maintainer, pingdotgg/t3code#27926 (issue #27915). Its commits apply to current main with test-file conflicts only, but its ProjectionStore candidate test asserts a row order the query doesn't guarantee, and failed until switched to `sameDeepMembers`.
- **Treflex:** the server is stock's, so affected until #27926 lands and a sync brings it in.

## Server: a paired browser is signed out 30 days after pairing, however much it's used

- **Where:** `createBrowserSession` in `apps/server/src/auth/EnvironmentAuth.ts`, and the `session` handler in `apps/server/src/auth/http.ts`.
- **What goes wrong:** the session row, its token and its cookie all expire 30 days after pairing, and nothing moves them. Native devices and peer links renew, and `docs/user/remote-access.md` says any device stays signed in while it's used.
- **Status:** reproduced: a phone in daily use, paired on 2026-11-16, was signed out on 2026-12-16 at the minute it had paired. Fixed on this fork: `GET /api/auth/session` renews the session and its cookie.
- **Stock web:** asks for the session only as a page loads, so a stock page left open for 30 days without a reload is still signed out.
- **Treflex:** was affected. It also repeats the check while a page stays open (`Infrastructure/sessionRenewal.ts`).

## Server: an approved MCP client is cut off 30 days after approval, however much it's used

- **Where:** `issueMcpClientSession` and `authenticateMcpClient` in `apps/server/src/auth/EnvironmentAuth.ts`, and `verify` in `apps/server/src/auth/SessionStore.ts`.
- **What goes wrong:** only a peer link's session renews on use. Any other MCP client, such as Claude Code's connection, holds a bearer token in its own config whose signed `exp` ends it 30 days after approval, and it has to be approved again.
- **Status:** found by reading the code on 2026-12-21, from Tam's token issued on 2026-11-22. Fixed on this fork: every MCP client's session row holds its deadline and renews on use, tokens issued before the fix included.
- **Client side:** renewing the row was not enough. The token response's `expires_in` (`exchangeCode` in `apps/server/src/auth/McpOAuth.ts`) told Claude Code the token ends in 30 days, and with no refresh token it asks for a new approval at that time without trying the server. Fixed on this fork: clients other than peer links get an `expires_in` of ten years, and the server's idle limit still ends an unused session. A token issued before this fix keeps its 30-day date in the client, so it is approved once more.
- **Treflex:** the server is stock's, so it was affected.

## Thread details: a failed Open in editor shows nothing

- **Where:** `apps/web/src/components/chat/OpenInPicker.tsx`, `openInEditor`. It runs `shellEnvironment.openInEditor` through `useAtomCommand`, which only logs a failure to the console (`runAtomCommand` in `packages/client-runtime/src/state/runtime.ts`).
- **What goes wrong:** when the server can't open the editor, the click does nothing visible. Stock's file links toast "Unable to open file" for the same failure (`MarkdownFileLink.tsx`).
- **Status:** found by reading the code, not reproduced.
- **Treflex:** not affected. The details card's editor row toasts "Unable to open editor".

## Git: the quick action's hint toast can't be reached

- **Where:** `apps/web/src/components/GitActionsControl.tsx`, `runQuickAction`'s `show_hint` branch, and `resolveQuickAction` in `GitActionsControl.logic.ts`.
- **What goes wrong:** every `show_hint` action `resolveQuickAction` returns is `disabled: true`, and the button is disabled when it is, so the info toast with the hint never shows. The hint reaches people only as the disabled button's tooltip.
- **Status:** found by reading the code. Harmless dead code.
- **Treflex:** shows the hint as the disabled row's tooltip, as stock does in practice.

## Connection: a replaced session's config stream never ends

- **Where:** `packages/client-runtime/src/rpc/session.ts`, `serverConfigEvents` behind `RpcSession.subscribeServerConfig`.
- **What goes wrong:** when the supervisor closes a session's scope, its config source is interrupted, and `onExit` completes neither `serverConfigExit` nor the unscoped `PubSub`. A consumer still holding that session's `subscribeServerConfig()` stream waits forever, with no event, end or failure.
- **Impact:** none in stock today. Stock reads config through `subscribe(WS_METHODS.subscribeServerConfig, …)`, which switches sessions, and the supervisor's own route learning lives in the lease's scope. It's a trap for any new caller of `session.subscribeServerConfig()`.
- **Status:** reproduced through reflex. Closing the WebSocket stalled a reflex tab's config stream until reload.
- **Reflex:** was affected (the stale usage ring), now reads config through `subscribe` in `Infrastructure/serverConfigEvents.ts`.

## Commands: a new thread's first message and a queued send-now or steer are lost to a dropped socket

- **Where:** `packages/client-runtime/src/operations/commands.ts`. `startThreadTurn`'s `bootstrap` branch sent `launchThread` with a plain `request`, and `resumeThreadQueue` and `promoteQueuedRun` with a plain `dispatch`. Only `message.dispatch` went through the resend loop.
- **What goes wrong:** a socket that drops as one of these is sent fails it with an interrupt or an `RpcClientError`, and nothing resends it. The server would replay a resend from its command receipt, as it does for messages.
- **Status:** found by reading the code, and shown failing first in `commands.test.ts`. Fixed on `treflex/resend-turns` in a commit that touches only `packages/client-runtime`, ready to offer upstream.
- **Treflex:** was affected, since it sends through the same functions. It now inherits the fix.

## Composer: sending again after a dropped send can post the message twice

- **Where:** `useComposerSend.ts` in `apps/web/src/components/chat`, which makes a new `messageIdForSend` with `newMessageId()` on every send and passes no `commandId`, so `startThreadTurn` in `packages/client-runtime/src/operations/commands.ts` allocates a new one.
- **What goes wrong:** once `resendAfterSocketLoss` gives up, or `dispatchMessage` times out after 60 seconds, the send fails as "Message may not have been sent" and the draft comes back. If the server had taken it, pressing Send again posts the same message a second time, because the server replays only a command id it has already seen (`dispatchCommandWithReceipt` in `apps/server/src/orchestration-v2/Orchestrator.ts`). A `/compact` sent before the message is sent twice the same way.
- **Status:** found by reading the code, not reproduced live. Treflex's test of the same flow failed before its fix.
- **Treflex:** was affected until 2026-12-26. `send` in `ThreadSession.ts` now keeps an unanswered send's ids, and sends the same message again under them.

## Composer: undoing a send brings a comment's chip back without its comment

- **Where:** `onPromptChange` in `apps/web/src/components/chat/ChatComposer.tsx`, and the payloads kept for undo in `composerContextUndo.ts`.
- **What goes wrong:** after a message with a comment on some lines is sent, undo in the empty box brings back its text and chip but not the comment. The chip shows a dashed circle, and sending it sends a `t3-context://` link with nothing behind it.
- **Status:** reproduced in stock web on 2026-12-28.
- **Treflex:** shares it only after a second message is sent. Undo straight after the send keeps the comment.

## History: a snapshot re-enables Load earlier while a fetch is running

- **Where:** `packages/client-runtime/src/state/threads.ts`, `loadEarlier` and the `snapshot` case of `applyItem`.
- **What goes wrong:** every socket snapshot writes `history.loading: false`, even when its cursor matches the fetch still running. The running fetch stays current, because `isActiveHistoryRequestCursor` still matches, so it lands. But the button is enabled again in the meantime, so a second fetch of the same cursor can start alongside the first.
- **Impact:** probably only a wasted request, since the second page has the same rows.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** not affected. It keeps an unchanged window entity, so the fetch's busy mark survives the snapshot.

## Requests: answer buttons can re-enable while the answer is in flight

- **Where:** `apps/web/src/components/chat/usePendingThreadRequests.ts`.
- **What goes wrong:** `respondingRequestIds` and `respondingUserInputRequestIds` are `useState` in the hook. If the component remounts while a response command runs, the mark is lost and the buttons enable again. Approvals also have no guard against a repeat beyond the button re-rendering as disabled. User input has one (`userInputResponsesInFlight`).
- **Impact:** a second answer to the same request, which the server most likely rejects.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** not affected. Each request is an entity with a `leading` answer action.

## Editors: some opens skip the remote-open check

- **Where:** the keybindings warning's Open `keybindings.json` (`apps/web/src/components/KeybindingsConfigWarning.tsx`), the Keybindings settings' open button (`openKeybindingsFile` in `components/settings/KeybindingsSettings.tsx`), terminal path links (`openTerminalPath` in `components/ThreadTerminalDrawer.tsx`) and a diff file in a repository's Git scope or in a turn's repository outside the thread's folder (`openDiffFile` and `repositoryFileTarget` in `components/DiffPanel.tsx`). Each calls `useOpenInPreferredEditor`, which checks the operate scope but not `useRemoteOpenState`.
- **What goes wrong:** from a phone, or any browser that reaches the server by a non-loopback address, these open an editor on the server's machine and show nothing, while file links and the details card's Open in editor apply the check and offer a preview or say why they can't.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** shares it for all of these, where it follows stock.

## Command palette: a message quoting a command's name outranks the command

- **Where:** `filterCommandPaletteGroups` in `apps/web/src/components/CommandPalette.logic.ts`, which puts the "In messages" exact-phrase group above Actions.
- **What goes wrong:** typing a command's name, such as "new thread in", while any thread's messages contain that phrase puts the thread first, so Enter opens the thread instead of running the command.
- **Status:** reproduced on 5733 with "new thread in".
- **Treflex:** shares it, since its palette ranking follows stock.

## Composer: deleting a whole draft without a key press can send it

- **Where:** `readDOMChange` in `prosemirror-view`, under `ComposerPromptEditorTiptap.tsx` in `apps/web/src/components`.
- **What goes wrong:** ProseMirror guesses that a page change it didn't see typed is an Enter key when the change leaves an empty line in place of several paragraphs. The composer takes that Enter as Send, so the draft goes to the agent instead of being deleted.
- **Status:** happened on 2026-12-28, once in each client, at 390 px wide: a script ran `execCommand("selectAll")` then `execCommand("delete")` on a draft of three paragraphs and a quote. The cause is from reading the code. Not tried with a browser menu's Delete or a phone keyboard. A physical Backspace is handled before this code.
- **Treflex:** shares it, through `ComposerEditor.tsx`.

## Composer: the collapsed phone composer takes two taps to type in

- **Where:** `expandMobileComposer` in `apps/web/src/components/chat/ChatComposer.tsx`, which the collapsed prompt row's `onClick` calls. It sets the composer focused and calls `focusAtEnd()` from `requestAnimationFrame`, a frame after the tap.
- **What goes wrong:** iOS raises the keyboard only for a focus made inside the user's gesture. The tap expands the composer, but the focus a frame later raises no keyboard, so a second tap on the prompt is needed to type.
- **Status:** Tam saw it on the iPhone in Safari on 2026-12-26. The cause was confirmed by reading the code, not by a trace.
- **Treflex:** doesn't share it. `expand` in `Composer.tsx` flushes the expanded composer and focuses the editor within the tap.

## Diagnostics: on a Windows server, INT kills a process without asking

- **Where:** `process.kill(input.pid, input.signal)` in `apps/server/src/diagnostics/ProcessDiagnostics.ts`, and the confirmation in `apps/web/src/components/settings/DiagnosticsSettings.tsx`, which covers `SIGKILL` only.
- **What goes wrong:** Windows has no signals, so Node ends the process at once for `SIGINT` too. INT then does what KILL does, but without KILL's confirmation.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** shares it, since its Diagnostics page follows stock and uses the same server call.

## Providers: a failed refresh shows nothing

- **Where:** `refreshProviders` in `apps/web/src/components/settings/ProviderSettingsPanel.tsx`, and `refresh` in `apps/web/src/components/chat/ProviderStatusBanner.tsx`.
- **What goes wrong:** when the server refuses or the request fails, the page only writes a warning to the console. The button stops spinning and "Checked …" keeps its old time, so the person can't tell the check failed.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** doesn't share it. The failure shows as a toast.

## Threads: the provider status banner covers the details card

- **Where:** `ProviderStatusBanner` in `apps/web/src/components/chat/ProviderStatusBanner.tsx`, shown in `ChatBannerLane.tsx`.
- **What goes wrong:** the banner is as wide as its message, up to the whole chat area, so a long message runs over the left side of the thread details card and hides its icons and labels.
- **Status:** reproduced in stock web on 2026-12-28 at 1440 px, on an open thread and on a new-thread draft.
- **Treflex:** doesn't share it. The banner keeps to the messages' column.

## Files: a live SQLite database's newest rows are left out without a word

- **Where:** `new SQL.Database` in `apps/web/src/components/files/binaryPreview.worker.ts`, which gets the bytes of the main file only.
- **What goes wrong:** a database in WAL mode keeps recent writes in a `-wal` file beside it until a checkpoint. The preview shows the tables without those rows and doesn't say any are missing; a database that was never checkpointed shows no tables at all.
- **Status:** reproduced in stock web on 2026-12-28, with one row checkpointed and one only in the `-wal`: the preview showed one row.
- **Treflex:** shares it, since it imports stock's worker.

## Files: a half-written comment is lost when the tab or thread changes

- **Where:** `localDraftText` of `DiffCommentAnnotation` in `apps/web/src/components/diffs/DiffCommentAnnotation.tsx`, which holds the text in the card, and `EditableFileSurface` in `apps/web/src/components/files/FilePreviewPanel.tsx`, which holds the card.
- **What goes wrong:** opening another file's tab, or another thread, throws away a comment being written on a file's lines, without a word. Scrolling its lines away keeps it.
- **Status:** reproduced in stock web on 2026-12-28, for a tab and for a thread.
- **Treflex:** doesn't share it. The text is kept with the file's tab.

## Files: a comment stays on its line number when the file changes on disk

- **Where:** `EditableFileSurface` in `apps/web/src/components/files/FilePreviewPanel.tsx`. The editor moves its comments with the person's own edits, but a reload only replaces the text.
- **What goes wrong:** when an agent adds or removes lines above it, a comment being written ends up under different code, and those lines are what it sends. One already in the message keeps the lines it was made on until the person next edits the file, then takes whatever is on its line numbers.
- **Status:** reproduced in stock web on 2026-12-28, with a line added above a half-written comment. The change at the next edit is from reading the code.
- **Treflex:** doesn't share it, unless the change touched the comment's own lines: then it stays on its line number.

## Files: a selection made with quick keys can be dropped

- **Where:** the `selectionchange` listener in Pierre's editor (`@pierre/diffs`, `editor/editor.js`), which takes the browser's own caret as the selection. Pierre moves its selection on Shift and an arrow key, and leaves the browser's caret behind.
- **What goes wrong:** a `selectionchange` left over from the click or Home key before it can land after the selection is made, and replaces it with a bare caret, so Quote and Comment don't appear.
- **Status:** reproduced in treflex's browser tests on 2026-12-28, in about 1 run in 100 with keys sent within 20 ms of each other, and every time with the event sent by hand. Not seen with a person typing, and not tried in stock, which uses the same editor.
- **Treflex:** shares it.

## Find: matches keep the light theme's colours in the dark theme

- **Where:** the `@variant dark` block inside the `::highlight(t3-thread-find)` and `::highlight(t3-file-find)` rule in `apps/web/src/index.css`.
- **What goes wrong:** a nested rule can't add to a highlight pseudo-element, so the dark colours compile to a selector that matches nothing. Every match but the current one is pale yellow on the dark page, in a file and in a thread. The comment above the read-aloud rule in the same file describes the limit.
- **Status:** reproduced in stock web on 2026-12-28 with a file's find: with the `dark` class set, a match computes to `oklch(0.915 0.11 85)`, the light value. Thread find shares the rule and wasn't tried.
- **Treflex:** doesn't share it. Its dark rule is spelled out.

## Chat: a heading link with no target in its own message jumps to another message

- **Where:** `findMarkdownFragmentTarget` in `apps/web/src/components/chat/markdownFragments.ts`, which searches the whole page when the link's own message has no match.
- **What goes wrong:** every message uses the same ids for the same headings and notes. A link to a heading its message doesn't have scrolls the thread to whichever other message does have one, though the two are unrelated.
- **Status:** reproduced in stock web on 2026-12-28: a link in the first reply scrolled to a heading that only the second reply had.
- **Treflex:** doesn't share it. Such a link does nothing.

## Chat: a heading link followed at the end of a streaming reply is scrolled away

- **Where:** `handleMarkdownFragmentClick` in `apps/web/src/components/chat/markdownFragments.ts`, which only scrolls. `onIsAtEndChange` in `useTimelineFollow.ts` keeps following the end.
- **What goes wrong:** when the heading is already in the last screen of a reply that's still arriving, following a link to it doesn't hold it there. The next text pushes it up and off the screen.
- **Status:** reproduced in stock web on 2026-12-28: the heading moved up 615px in the 20 seconds after the click.
- **Treflex:** shares it. See the Timeline entry in `issues.md`.

## Providers: saving an ACP agent's provider reports an error after it worked

- **Where:** `loadProviders` after a save or a disable in `apps/web/src/components/settings/AcpSessionManagementSection.tsx`, and `listAcpRegistryProviders` in `apps/server/src/ws.ts`.
- **What goes wrong:** the server starts checking the agent again after the change, and until that ends it answers as if the agent could do nothing. Stock lists the providers straight away, so the person sees "Could not list ACP providers" and the row keeps its old state. The whole section also disappears until the check ends.
- **Status:** the toast was reproduced in stock web on 2026-12-28 with the repo's mock ACP agent. The section disappearing was found by reading the code.
- **Treflex:** doesn't share it. The row shows what the server accepted, and the section stays, with its controls off, until the check ends.

## Providers: an error about an ACP agent's headers can quote them

- **Where:** `parseProviderHeaders` in `apps/web/src/components/settings/AcpSessionManagementSection.tsx`.
- **What goes wrong:** the headers field is write-only and masked, but when its text isn't valid JSON the toast shows `JSON.parse`'s own message, which quotes part of the text. That can be part of a key.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** doesn't share it. Its errors have fixed text.

## Terminal: a closed terminal's number stays hidden when another client reuses it

- **Where:** `suppressedTerminalIdsByThreadKey` in `apps/web/src/terminalUiStateStore.ts`, which `reconcileTerminalIds` reads.
- **What goes wrong:** closing a terminal hides its id until this client places that id again or the page reloads, even after the server has dropped the shell. Another client's next terminal takes the lowest free number, so it can get the same id, and this client never shows it.
- **Status:** found by reading the code, not reproduced.
- **Treflex:** doesn't share it. A closed shell's id is free again once the server stops listing it.

## Terminal: Alt+Left and Alt+Right type a letter into PowerShell

- **Where:** `terminalNavigationShortcutData` in `apps/web/src/keybindings.ts`, used by `components/ThreadTerminalDrawer.tsx`.
- **What goes wrong:** the keys send Escape then `b` or `f`, which move by word in bash and zsh. PowerShell on Windows has no such binding, so the letter lands in the command.
- **Status:** Alt+Left reproduced in stock web on 2026-12-28, on a Windows server. Alt+Right not tried.
- **Treflex:** doesn't share it. `terminalKeys.ts` leaves these keys to the emulator on a Windows server.

## Voice settings: a failed key save touches the dialog's footer

- **Where:** the error under the key form in `apps/web/src/components/settings/CloudVoiceConfiguration.tsx`.
- **What goes wrong:** there is no space between "Couldn’t save this change. Check your connection and try again." and the footer's top edge.
- **Status:** reproduced in stock web on 2026-12-28, with the server's answer stubbed.
- **Treflex:** shares it, in `CloudVoiceDialog.tsx`.

## Project scripts: a refused save in the script dialog can show nothing

- **Where:** `ProjectScriptEditor` in `apps/web/src/components/projectScriptEditor.tsx`.
- **What goes wrong:** the error is the last thing in the dialog's scrolling form. On a window too short for the whole form, saving with no name or command, or a save the server refuses, puts it below the visible part, so the button seems to do nothing.
- **Status:** reproduced in stock web on 2026-12-28, at 1280 by 800.
- **Treflex:** doesn't share it. The error sits between the form and the buttons, outside the part that scrolls.

## Project scripts: a script can be typed into a shell that has just become busy

- **Where:** `hasRunningSubprocess` in `apps/server/src/terminal/Manager.ts`, which `findReusableProjectScriptTerminal` in `apps/web/src/lib/projectScriptTerminal.ts` relies on.
- **What goes wrong:** the server looks for running commands on a timer. A script started in the few seconds after a command starts goes to that command's shell, as input to it, instead of to a new shell.
- **Status:** reproduced in treflex on 2026-12-28, on Windows, about four seconds after starting `ping`. Stock follows the same flag; not tried there.
- **Treflex:** shares it.

## Workflows: switching Labs → Workflows off just after a workflow file changes hangs it until the server restarts

- **Where:** `build` in `make`, `apps/server/src/workflows/WorkflowRuntime.ts`, reached from `turn` in `gate`.
- **What goes wrong:** a change to a workflow file, or removing one, rebuilds the engine, which first gives a step still running up to 15 seconds to end. Switching off in that time closes the scope the new engine is about to be built in, then waits for the rebuild, which never finishes. The server never logs "Workflows are off", and switching on again waits behind it. The Workflows page stays on its loading rows, `t3 workflow list` never answers, and no run moves. Without a file change, switching off with a step running takes up to 15 seconds and then works.
- **Status:** reproduced twice on 2026-12-28, on a Windows dev server with a step running and a broken workflow file removed a few seconds before the switch. Not tried on another system.
- **Treflex:** not affected; this fork's server doesn't start an engine once workflows are being switched off.

## Workflows: a subagent or file link clicked in an agent's thread does nothing you can see

- **Where:** `ConnectedWorkflowThreadPane` in `apps/web/src/components/workflows/WorkflowThreadPane.tsx`, which sends only diffs and shell commands to the full thread view.
- **What goes wrong:** the thread shown on the Workflows page has no right panel, but a subagent row and a file link still open a tab in that thread's panel. Nothing changes on screen, and the tab is there the next time the thread is opened.
- **Status:** the subagent row was reproduced on 2026-12-28, with the setting that opens subagents in the panel. The file link was found by reading the code.
- **Treflex:** not affected; both lead to the main view.

## Workflows: an open file's header overlaps itself on a phone

- **Where:** the breadcrumb and the editor's actions in the header, `WorkflowsPage.tsx` and `WorkflowDefinitionEditor.tsx` in `apps/web/src/components/workflows`.
- **What goes wrong:** with unsaved changes, the status text and Delete button lie over the breadcrumb and the file's name.
- **Status:** reproduced in stock web at 390 px on 2026-12-28.
- **Treflex:** not affected; an open file has a back arrow there, with the status under its name.

## Browser tab: a failed open or close says nothing

- **Where:** `addBrowserSurface`'s caller in `apps/web/src/components/chat/useRightPanelActions.ts`, `handleOpenServerUrl`'s `openPreviewSession` call in `apps/web/src/components/preview/PreviewView.tsx`, and `releaseSurfaceResources` in `apps/web/src/hooks/useRightPanelSurfaceClose.ts`.
- **What goes wrong:** opening shows a message only when the browser settings can't be read, so a refused or failed open leaves the panel as it was. Closing drops the result, so a tab the server couldn't close comes back with no reason.
- **Status:** found by reading the code on 2026-12-28.
- **Treflex:** not affected; both show a toast.

## Browser tab: the control bar covers the top of the empty page

- **Where:** `PreviewEmptyState` in `apps/web/src/components/preview/PreviewEmptyState.tsx`, under the control bar in `apps/web/src/browser/ServerBrowserSurface.tsx`.
- **What goes wrong:** for a tab on the server, the bar lies over the empty page's first 32 px, or 37 px on touch, and the page's padding is 32 px. The "Recently used" or "Local servers" heading touches the bar, and at phone width its top is cut off.
- **Status:** seen in treflex on 2026-12-28 while it had stock's padding. Stock has the same classes; not looked at there.
- **Treflex:** not affected; `BrowserStart.tsx` has more padding at the top.

## Local servers: one an agent started is never listed on Windows

- **Where:** `agentsPossible` in `scanUnlocked`, `apps/server/src/preview/PortScanner.ts`.
- **What goes wrong:** it is always false on Windows, so the scan looks only for servers started in a terminal. A server an agent started is missing from the browser's empty page and from a thread's servers. The same file does find those servers on Windows for `hasAgentServerForThreads`, so leaving them out may be meant to save work on each scan.
- **Status:** a missing server seen in stock web and treflex on 2026-12-28, on Windows; the cause found by reading the code.
- **Treflex:** shares it, as the list is the server's.

## Floating preview: a mouse can barely drag it

- **Where:** the handle's pill in `apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx`.
- **What goes wrong:** pointing at the dot to drag it shows the pill, whose close button then sits under the pointer and keeps the press. Only the pill's thin edge drags the player.
- **Status:** reproduced in stock web on 2026-12-28, at 1440 by 900.
- **Treflex:** not affected; the pill in `BrowserFloat.tsx` has a grip.

## Subagent approvals: a long subagent name runs off the card on a phone

- **Where:** `ChildApproval` in `apps/web/src/components/chat/ChildThreadApprovals.tsx`, whose `InlineButton` never wraps.
- **What goes wrong:** a subagent's name wider than the card is cut off at the edge of the screen, with no ellipsis.
- **Status:** reproduced in stock web at 390 px on 2026-12-28.
- **Treflex:** not affected; the name wraps.

## Pull request actions: without write permission the buttons do nothing

- **Where:** `perform` in `apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx`.
- **What goes wrong:** someone connected without the source control write permission still sees Merge, Close and the other actions as usable. Pressing one returns early and says nothing.
- **Status:** found on 2026-12-28 by reading the code, not reproduced.
- **Treflex:** not affected; the actions aren't shown.

## Pull request actions: a double-click merges without asking

- **Where:** `props` in `apps/web/src/components/pullRequest/useInlineActionConfirm.ts`.
- **What goes wrong:** the first press turns the button into its question and any second press answers it, however soon. A double-click, or a held Enter, on Merge, Approve, Close or Revert does it for real, with no time to read the question.
- **Status:** found on 2026-12-28 by reading the code, not reproduced.
- **Treflex:** not affected; `ui/inlineConfirm.ts` ignores such a press and keeps asking.

## Issue panel: the pencil that edits the description never shows for a mouse

- **Where:** the Description section's `actions` in `apps/web/src/components/issue/IssueDetailPanel.tsx`, and `PullRequestSection` in `apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx`.
- **What goes wrong:** `PullRequestEditButton` is transparent until the pointer is over an ancestor with the `group` class, and the section's heading has none. It shows only on touch screens or with keyboard focus, though a click on the empty space still opens the editor.
- **Status:** reproduced on 2026-12-28: its opacity stays 0 with the pointer on the heading and on the button itself.
- **Treflex:** not affected; the button is beside the text, inside a `group`.

## Issue panel: saving a title with Enter puts the focus on the issue's link

- **Where:** `save` and `cancelEditing` in `apps/web/src/components/issue/IssueDetailPanel.tsx`.
- **What goes wrong:** the focus is meant to return to the Edit title button. It ends up on the link that opens the issue on its host.
- **Status:** reproduced on 2026-12-28, with the server's answers replaced by a stand-in; the cause wasn't looked into.
- **Treflex:** not affected.

## Usage: the environment and provider pickers run under the period picker on a phone

- **Where:** the header in `apps/web/src/components/usage/UsagePage.tsx`, whose picker breadcrumbs have a minimum width.
- **What goes wrong:** at 390 px, with the Past 24h and Tokens pickers showing, the provider picker's text overlaps "Past 24h".
- **Status:** reproduced on 2026-12-28 in Chromium at 390 px.
- **Treflex:** not affected; it has neither picker.

## Usage limits: spending a hub account's last reset credit can hide the outcome

- **Where:** `PoolSegment` in `apps/web/src/components/usage/UsageLimitsPooled.tsx`, which renders `RedeemableSegment` only while `account.redeem` is set.
- **What goes wrong:** a hub account's `redeem` is null once its last credit is gone, so when the refreshed limits arrive the component holding "Reset applied" unmounts and the message goes with it.
- **Status:** read in the code, not reproduced.
- **Treflex:** not affected; `PoolSegment` in `UsageLimits.tsx` keeps the outcome whether or not the account can redeem.

## Review guides: the desktop notification's tag can be too long for Windows

- **Where:** the `tag` in `onGuide` in `apps/web/src/components/pullRequest/guide/PullRequestGuideRunCoordinator.tsx`.
- **What goes wrong:** the tag holds the pull request's whole key, which can pass the 64 characters Windows allows, so the notification wouldn't show.
- **Status:** read in the code, not reproduced.
- **Treflex:** not affected; the tag is shortened as a thread's is.

## Device picker: "Running" slides under the Stop button on a phone

- **Where:** the device row in `apps/web/src/components/device/DevicePanel.tsx`, whose version and state are `shrink-0`.
- **What goes wrong:** in a narrow panel the line is wider than its column, so its end is drawn behind the Stop button.
- **Status:** reproduced on 2026-12-28 at 390 px, with made-up devices.
- **Treflex:** not affected; the end of the line is cut with "…" instead.

## Device picker: a second open can start after switching tabs

- **Where:** `operation` in `apps/web/src/components/device/DevicePanel.tsx`, component state that `RightPanelSurfaceContent.tsx` drops by keying the panel on its tab.
- **What goes wrong:** going to another panel tab and back while a device starts enables the list again, so a second device can be opened meanwhile. If the first open fails, nothing says so.
- **Status:** read in the code, not reproduced.
- **Treflex:** not affected; the thread keeps the open, whichever tab shows.

## Device view: a finger's drag may scroll the page instead of the device

- **Where:** the device picture in `apps/web/src/components/device/DeviceStreamView.tsx`, which sets no `touch-action`.
- **What goes wrong:** a touch browser can take the drag as its own pan and cancel the pointer, so the device would get only the start of a swipe.
- **Status:** read in the code, not reproduced; it needs a phone and a running device.
- **Treflex:** not affected; the picture has `touch-none`.

## Broadcast mode: an email in the composer can freeze the page

- **Where:** `flush` in `apps/web/src/hooks/useBroadcastMode.ts`, which sets `data-broadcast-highlight` on the paragraph that holds a match.
- **What goes wrong:** ProseMirror, under the composer, redraws a paragraph whose attributes change. The mask sees the new paragraph and marks it, and the two repeat without end. A saved draft with a match in it can freeze the page again on each load.
- **Status:** reproduced on 2026-12-28 in stock web by typing an email address with the mode on. The marks were capped at 300 for the test, and it reached the cap at once. The freeze itself was seen in treflex with the same code.
- **Treflex:** not affected; `broadcastMask.ts` never marks a node inside an editor.

## Broadcast mode: an address next to a time stays readable

- **Where:** `inlineText` in `apps/web/src/hooks/useBroadcastMode.ts`, which joins all the text in a list item, table cell or paragraph before matching it.
- **What goes wrong:** separate boxes run together, so a sidebar row's title ending in "192.0.2.7" beside a time of "11m" reads as "192.0.2.711m", which no pattern matches. A key that follows another box's text loses its start the same way.
- **Status:** reproduced on 2026-12-28 in treflex with the same code, and read in stock's.
- **Treflex:** fixed in ours; each piece of text is matched alone too.

## Broadcast mode: details show while they stream in, and outside the page

- **Where:** the patterns in `apps/web/src/hooks/useBroadcastMode.ts`, `ThreadNotificationCoordinator.tsx` and `PullRequestGuideRunCoordinator.tsx`, and the Version and MCP URL rows and a task's webhook address in Settings.
- **What goes wrong:** an email, address or key is covered only once enough of it has arrived to match, so its first part shows while a reply streams. Desktop notifications show thread titles and messages uncovered. This server's own web address, such as a private network name, matches no pattern and isn't marked.
- **Status:** read in the code; not reproduced in stock.
- **Treflex:** fixed in ours: unfinished details at the end of a text are covered, notifications have them replaced with dots, and those addresses are hidden.

## Theme library: the theme in use isn't announced

- **Where:** the four places in `apps/web/src/components/settings/ThemeSettings.tsx` that pass `isActive={false}` to the theme cards.
- **What goes wrong:** the card's button always has `aria-pressed="false"`, and its "currently active" label is never used, so a screen reader can't tell which theme is on.
- **Status:** read in the code, and `aria-pressed` seen false on the theme in use on 2026-12-28.
- **Treflex:** not affected; the button says whether its theme is in use.

## Find in thread: only the current match is coloured

- **Where:** `makeThreadFindHighlightPainter` in `apps/web/src/components/chat/threadFindHighlights.ts`, and the `t3-thread-find` rules in `apps/web/src/index.css`.
- **What goes wrong:** the other matches on screen are registered to be coloured, and stock has a colour for them, but they look like plain text.
- **Status:** seen on 2026-12-28 in headless Chromium, light and dark, at 1280 and 390 px. The cause wasn't found, and it wasn't tried in another browser.
- **Treflex:** not affected; every match is coloured.

## Tools: an unreachable server's name disappears on a phone

- **Where:** the name and status row of `McpGatewayServerRow` in `apps/web/src/components/settings/ToolsSettingsPanel.tsx`, which doesn't wrap.
- **What goes wrong:** at phone width Check again, Edit and Remove leave the name no room, so it isn't shown at all, and the word "Unreachable" runs under Check again.
- **Status:** reproduced on 2026-12-28 at 390 px in Chromium.
- **Treflex:** not affected; the buttons sit on the line below the name and status.

## Tools: an agent's config file shows its full path on Windows

- **Where:** `tilde` in `listFrom`, `apps/server/src/mcp/AgentMcpServers.ts`, which looks for the home folder followed by `/`.
- **What goes wrong:** Windows paths use `\`, so the "From" tooltip in "Found in your agents" shows the whole path, with the person's user name, where other systems show `~/.claude.json`.
- **Status:** reproduced on 2026-12-28 on Windows.
- **Treflex:** the same, since the path comes from the server.

## About: the Android button runs past its card on a phone

- **Where:** the two store buttons in `apps/web/src/components/settings/MobileAppSettingsRow.tsx`, in a row that doesn't wrap.
- **What goes wrong:** at phone width the buttons are wider than the card, so "Android" crosses its right edge.
- **Status:** seen on 2026-12-28 at 390 px in Chromium.
- **Treflex:** not affected; the buttons wrap.
