# Todo

Everything in the pipeline for the treflex client, in the order to do it. Within a stage, the items can run in parallel threads unless an item says otherwise. An item being worked on is marked **In progress** with its branch. Gaps against stock that nobody has asked for yet go in [issues.md](./issues.md) instead. The long-term goal is full parity with stock, so `issues.md`'s gaps move in here a few at a time.

## 1. Style parity

Nothing hand-rolled that stock already has. Before parity and the missing features, so new work uses the shared components.

- **Shared components, the gaps left.** Stock's tokens and `components/ui` are ported (see the README's "Components copied from stock"). What remains:
  - Stock's overlay scrollbars (`ScrollArea`'s `overlayScrollbars`) where the code belongs to other work: the composer's banners, the thread details card, the Git actions dialog's file list, the pull request checks popover, project content search, and rendered Markdown in the file preview (`FilePreviewPanel.tsx`). Stock's virtualized lists keep native scrollbars, and its right panel tabs and file breadcrumbs hide theirs.
  - Press-and-drag to pick a menu item, and Select's popup growing as it scrolls in aligned mode.
  - `MiddleTruncate`, for branch and path names.
  - The timeline sender label, which stock replaces with an "Open thread" button in the message actions, and the sidebar's "Show more", which stock draws as a full row with a chevron.
  - The secret card's frame (`SecretRequestCard.tsx`): stock heads it with a key icon, the label and "Hidden from agent", puts the reason and field in an inner box, and sets Decline beside Save; treflex's card has the note under the field and Decline on its own line.
  - Ports for components no treflex view uses yet: `NumberField`, `RadioGroup`, `Calendar`, `ColorPicker`, `Group`, `PreviewCard`, `QrCode`, `DiscoveryList`, `PanelTabCloseButton`, `Table`.

## 2. Parity and polish

From a pass over `issues.md` for gaps Tam hits in daily use. Each item names its `issues.md` entry, which has the detail.

- **Settings treflex ignores.** Of Tam's picks (2026-11-23), Render math, Effort display, the two screen reader settings and Project grouping stay unwired for now.
- **Changed-files card: virtualize past 250 rows,** as stock's `ChangedFilesTree` does (`VIRTUALIZE_AFTER_ROWS`). Left for now: the server sends at most 200 files per folder, so the card passes 250 rows only with Expand all on a deep tree or several repositories, and a virtual list inside the timeline's `column-reverse` scroller has to keep the scroll anchoring right, which needs Tam's phone to check.
- **Phone: the send button misbehaves near the caret.** On the iPhone (2026-11-23), a tap on the send button sometimes does nothing when the text cursor is close to it, likely iOS's caret and selection handles taking the tap. It's rare; Tam will send a screenshot next time (2026-11-24). Start from that, or reproduce it on the phone, compare stock's phone composer layout, and if the button is the problem, move it or give it room on phone only.
- **Escape doesn't close the full-screen HTML render while the page has focus** (`fullscreenSrc` in `apps/web/src/components/chat/HtmlRenderFrame.tsx`; row `HtmlRender.tsx`). Stock adds `HTML_RENDER_FULLSCREEN_PARAM` (`t3-fullscreen`, in `packages/shared/src/htmlRender.ts`) to the full-screen URL, so the server injects `HTML_RENDER_ESCAPE_SCRIPT` and the page passes Escape up to the dialog. Treflex loads the plain URL. Found in the HTML reconnect port (2026-12-26).
- **Notifications hidden by a filter change** (`apps/web/src/components/ThreadNotificationCoordinator.tsx` `closeHiddenPending`): a notification already showing closes when the project filter later hides its thread. Left out of the Notifications port.
- **Work-row icons and the shell command frame differ from stock.** Treflex shows a wrench where stock shows eye and search icons, and stock frames a shell command with `$` and an exit badge. Found in the Timeline port (2026-12-26).
- **Dictation: a keystroke as the transcript lands is refused** (low priority, rare). A key typed between the voice controller committing a transcript and `applyTranscript` in `ThreadSession.ts` changes the draft, so the transcript gets `refuseTranscript`'s stale-draft error instead of being rebased onto the new text. Stock rebases it in `resolveTranscriptCommit` (`packages/client-runtime/src/voice-input/controller.ts`), which `controller.ts` exports but the package's `./voice-input` entry doesn't: add it to `voice-input/index.ts` upstream, or copy it. Found in the Attachments port (2026-12-26).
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

### Timeline and lineage

Large. Touches `timelineLayout.ts`, `TimelineRows.tsx`, `TimelineResponse.tsx`, `SubagentRows.tsx`, `subagents.ts`, `TurnStatus.tsx`, `workLog.ts`, `OpenThread.ts`, `ThreadView.tsx`, `lineage.ts`.

- **Remote lineage rows from the linked environment** (`ThreadRelationshipsControl.tsx` `RemoteSubagentRow`, `useReopenedRemoteTasks` in `apps/web/src/state/entities.ts`; row `lineage.ts`): a finished task whose remote thread works again shows as running and counts in Running, and a remote row prefers the remote shell's title. Both read the linked environment's shell, which treflex can't until it connects to more than one environment.
- **Completed wake notices** (`MessagesTimeline.logic.ts` `completedWakeIds`; row `timelineLayout.ts`): a completed delegated-task wake notice hides. It needs stock's wake merging first, which folds a subagent's wake run into the turn that launched it; treflex starts a new response at every notification.

### Requests

Medium. Touches `ItemRequestViews.tsx` (`HandoffCard`) and `ItemRequest.ts` (`handoffChoice`).

- **Move card's other machines and projects** (`HandoffRequestCard.tsx`, `apps/web/src/state/threadHandoff.ts`, `createThreadHandoffEnvironmentAtoms` in `packages/client-runtime/src/state/peerLinks.ts`; row `ItemRequestViews.tsx` `HandoffCard`): offer connected machines that aren't linked yet, linking them first; offer the target's projects this client knows from its own connection there, and adding the project to that machine. Needs stock's thread move and linkable-machine list, and a connection to more than one environment.

### Checked, nothing to port

- `resolveChangesTotals` `filesOmitted`: treflex computes no breakdown and never asks the server to omit files.
- `actionIsDefaultBranch` via `isDefaultRef`: treflex reads one status, whose `isDefaultRef` it already uses.
- Keybindings file opened as exact: stock opens it without `exactPath` too.
- `needsUsageAccess` in the limits view: arrives through the shared `limitsNotice`.
- Subagent wake no longer folds the answer, and stock's fold-retained replies: fold grouping is ours now.
- Attachment-path stripping in question answers: comes with "Answered questions show answers".
- Usage report timing: ported; the rest is "Usage summary caching".

### Decided against, not to port or add

- Escape doesn't stop a run (Tam, 2026-12-28). The Stop button does.
- A phone without a keyboard can't stash a message (Tam, 2026-12-28), which is as stock has it: only the shortcut stashes.

### New in stock, not ports

For Tam to pick from: cancelling a running push; host pressure warnings; drag-to-collapse sidebar; Ctrl+Tab recent threads; folder previews of six threads with a folder dot; dropping a thread on a folder to move it; usage bars showing used or remaining; changed-image previews in diffs; Claude's Auto shown unavailable where its settings turn it off; chat file links opening in a dialog or the diff; download from Files and chat links; table "Copy for chat apps" and "Copy as PNG"; the new commands (`thread.toggleRead`, `thread.previousTurn`, `thread.nextTurn`).

## 3. Missing features

Each item groups related gaps from `issues.md`, which lists them in full. They can run in parallel, apart from items that touch the same view.

- **The rest of Workflows** (`apps/web/src/components/workflows`), in this order. The inbox and runs are done.
  1. Links in: a workflow step in a thread and `/workflows?…` links in Markdown open the run, an agent's thread opens beside its run, and the L key.
  2. Definitions: the file list and editor (`WorkflowDefinitionEditor.tsx`), and "Open the file" on a file's problem.
  3. The opening block of a workflow's own thread (`WorkflowOpeningBlock`).
  4. A run's linked issues and pull requests beside it, and "Workflow runs" in those views (`WorkflowRunsAbout.tsx`).
- **A subagent's approval above its parent's message box,** with Decline and Approve (`ChildThreadApprovals.tsx` in `apps/web/src/components/chat`).
- **Terminal.** See the terminal entries under "Skipped for the prototype" and "Thread details, scripts".
- **Pull requests.** The tab reads a pull request. What remains, each piece able to go live alone:
  - Acting on one: approve, merge, comment, reply, resolve, react, edit, reviewers and labels, update the branch, the stack menu, the Fix buttons, and the notice that new commits were pushed.
  - The Pull requests page, its footer button and command palette entry, and saved views.
  - Links to one in chat: opening them in the tab, with the "Open pull requests in T3 Code" switch (built, waiting for Tam); the hover card; and linking or unlinking it from the right-click menu.
  - In all Markdown, a `<picture>`'s dark image in a dark theme; and `> [!NOTE]` quotes as titled notes in chat and files, which only pull request text has.
  - The Code, Guide and Artifacts tabs, on the diff panel. With Code, links to a file, line or commit open here too.
- **Right panel surfaces.** What's left in the panel's tabs:
  - Browser tab, still to come: the floating player over the chat; opening a script's preview URL, a thread's servers, links and an HTML or PDF file in the tab. Not tried on a real iPhone: typing into a page (whether the keyboard opens and stays), scrolling and tapping a page, and a page's select menus and dialogs.
  - Files cases not tried on a real iPhone: commenting on and quoting a file's lines (whether the keyboard opens with the card and leaves it in view, whether the iOS Copy menu covers the toolbar, whether tapping Quote or Comment keeps the selection, and tapping or dragging the line numbers and the + button), the find panel and heading links in rendered Markdown, touch scrolling a very long text file or table, scrolling inside an HTML page, a font's specimen, a notebook with long code cells and tables, a spreadsheet (where a touch that starts a scroll also selects the cell under it, as in stock), a long Word file or slide deck and selecting a Word file's text, an OpenDocument or rich text file, an archive's list and a database's table, an EPUB (scrolling a chapter, its links, narration, and playing a sound or video inside one), and a PDF: scrolling, pinching to zoom and selecting its text. Not tried in the whole app: Word, Excel and PowerPoint files attached to a message, and a PDF in the browser's own viewer, which the preview browser doesn't have.
  - The Diffs & pull requests settings page's "Open subagents, pull requests, and changes panels proactively" switch.
  - Linked issues in the Linked items tab, the thread details card and the sidebar's hover card (`ThreadDetailsIssueRows.tsx`, `ThreadLinkedIssueBadgeControl` in `ThreadStatusIndicators.tsx`). Needs the thread's `issues` read from the shell, `thread.issue.link` and `thread.issue.unlink` as thread commands, an issue picker (`issues.candidates`), and `issues.detail` for each one's live title and state. Rows can open the tracker's page until this client has stock's issue panel.
  - Choosing which machine acts on a pull request (`ActOnEnvironmentPicker` in `PullRequestDetailActions.tsx`, `resolvePickableEnvironments`). Needs acting on one, above, and this client connected to more than one machine, each with a project on the same repository, so build it with the multi-machine work.
  - With a Device panel, take "which this client doesn't have" out of the Devices settings page's "Use devices" text.
- **Settings pages.** Two are still greyed out in the nav.
  - Environments: build with the multi-machine work.
  - With it, **threads on a linked environment,** what's left of side threads. The server and contracts already have the four `peerLinks` reads, which need only the read permission. The main cost is that open threads are keyed by id within one environment. Without a second connection such a thread is read-only, and stock's "Connect to interact" has nothing to connect to.
  - SnapShots: desktop only, so build it if this client ever runs in the desktop app.

## 4. Performance

- **A cold open from HTTP and a cache.** Load the first snapshot over HTTP and seed it from a persisted thread cache, as stock does, so a reload doesn't wait on a socket snapshot. See "Mismatch: a cold open takes a full socket snapshot".
- **Jump into history.** Support `throughEntryId` history pages, which jump-to-row needs once the timeline is virtualized. See "History pages load older rows only".
- **Virtualize the timeline.** The timeline window only grows as you scroll up, so a long thread scrolled back through keeps every row mounted: 162 MB of heap against stock's 60 MB in `docs/benchmarks.md`. When the next turn starts, the window collapses to the tail in one long task, 184 ms unthrottled and about 860 ms at 4× CPU. Prototype on [virtua](https://github.com/inokawa/virtua)'s Solid list first. Then rerun the benchmark's long-thread case and check by hand that treflex still matches stock in four cases: staying pinned to the bottom while streaming, Load earlier without a jump, jump-to-row, and a streaming row that grows. If virtua can't match stock in one of those, port `@legendapp/list` (MIT): its `src/core` is framework-free, and only its React container layer needs a Solid rewrite. Carry over T3 Code's `patches/@legendapp__list@3.7.2.patch` too.
- **`RUN_WITH_ANCESTOR_OWNER` warnings when a thread opens** (low priority, dev only). `factsOf` in `TimelineResponse.tsx` makes a memo per timeline row with `runWithOwner(owner, …)` from inside another memo, and Solid warns once for each, about 124 times on one thread. The memos go when the response unmounts, so nothing leaks. The likely fix is an owner made up front with `createRoot(() => getOwner())`. The cost in a production build was judged small from reading the code, not measured.

## Waiting on treflex

- **treflex 0.4's router.** Whether to adopt it is Tam's call.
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
