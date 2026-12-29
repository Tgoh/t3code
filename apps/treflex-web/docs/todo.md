# Todo

Everything in the pipeline for the treflex client, in the order to do it. Within a stage, the items can run in parallel threads unless an item says otherwise. An item being worked on is marked **In progress** with its branch. Gaps against stock that nobody has asked for yet go in [issues.md](./issues.md) instead. The long-term goal is full parity with stock, so `issues.md`'s gaps move in here a few at a time.

## 1. Style parity

Nothing hand-rolled that stock already has. Before parity and the missing features, so new work uses the shared components.

- **Shared components, the gaps left.** Stock's tokens and `components/ui` are ported (see the README's "Components copied from stock"). What remains:
  - Ports for components no treflex view uses yet: `NumberField`, `RadioGroup`, `Calendar`, `ColorPicker`, `Group`, `PreviewCard`, `QrCode`, `DiscoveryList`, `PanelTabCloseButton`, `Table`.

## 2. Parity and polish

From a pass over `issues.md` for gaps Tam hits in daily use. Each item names its `issues.md` entry, which has the detail.

- **Settings treflex ignores.** Of Tam's picks (2026-11-23), Effort display, the two screen reader settings and Project grouping stay unwired for now.
- **Changed-files card: virtualize past 250 rows,** as stock's `ChangedFilesTree` does (`VIRTUALIZE_AFTER_ROWS`). Left for now: the server sends at most 200 files per folder, so the card passes 250 rows only with Expand all on a deep tree or several repositories, and a virtual list inside the timeline's `column-reverse` scroller has to keep the scroll anchoring right, which needs Tam's phone to check.
- **Phone: the send button misbehaves near the caret.** On the iPhone (2026-11-23), a tap on the send button sometimes does nothing when the text cursor is close to it, likely iOS's caret and selection handles taking the tap. It's rare; Tam will send a screenshot next time (2026-11-24). Start from that, or reproduce it on the phone, compare stock's phone composer layout, and if the button is the problem, move it or give it room on phone only.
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
- A device doesn't keep threads that finish while nobody views them (Tam, 2026-12-28). It's written, on `feat/cold-open-unseen`; to go in, it would have to keep within `MAX_COPIES` without pushing out threads that were opened.
- Connecting to more than one machine, for now (Tam, 2026-12-29): there's no second one to use. That holds back every item here that needs the multi-machine work. The plan is in `G:\Sorted\Code\t3code-dev-home\notes\treflex-several-machines-plan.md`.
- Stock's drag-and-drop sidebar row layout in Appearance, and running terminals or subagents on a row (Tam, 2026-12-29).
- Translating this client, and with it the Language setting (Tam, 2026-12-29).
- Stock's layout for Settings > Providers, with the list and the editor side by side in one fixed-height card (Tam, 2026-12-29). Ours stays.

### New in stock, not ports

For Tam to pick from: chat file links opening in the diff.

## 3. Missing features

Each item groups related gaps from `issues.md`, which lists them in full. They can run in parallel, apart from items that touch the same view.

- **Pull requests.** What remains, each piece able to go live alone:
  - Not tried on a real iPhone: the Code and Guide tabs' scrolling, picking lines, and whether the keyboard leaves a line's comment and a reply in view.
- **Issues** (`apps/web/src/components/issue`). What remains:
  - Not tried on a real iPhone: writing a comment in the panel (whether the keyboard leaves the box in view, and whether it stays up after a refused comment), and editing a title and a description.
- **Right panel surfaces.** What's left in the panel's tabs:
  - Browser tab, not tried on a real iPhone: a PDF in the tab (Safari may show only its first page), typing into a page (whether the keyboard opens and stays), scrolling and tapping a page, a page's select menus and dialogs, and the floating player (dragging it by its dot, resizing it, and tapping the dot for its buttons).
  - Files cases not tried on a real iPhone: commenting on and quoting a file's lines (whether the keyboard opens with the card and leaves it in view, whether the iOS Copy menu covers the toolbar, whether tapping Quote or Comment keeps the selection, and tapping or dragging the line numbers and the + button), the find panel and heading links in rendered Markdown, touch scrolling a very long text file or table, scrolling inside an HTML page, a font's specimen, a notebook with long code cells and tables, a spreadsheet (where a touch that starts a scroll also selects the cell under it, as in stock), a long Word file or slide deck and selecting a Word file's text, an OpenDocument or rich text file, an archive's list and a database's table, an EPUB (scrolling a chapter, its links, narration, and playing a sound or video inside one), and a PDF: scrolling, pinching to zoom and selecting its text. Not tried in the whole app: Word, Excel and PowerPoint files attached to a message, and a PDF in the browser's own viewer, which the preview browser doesn't have.
  - Choosing which machine acts on a pull request (`ActOnEnvironmentPicker` in `PullRequestDetailActions.tsx`, `resolvePickableEnvironments`). Needs this client connected to more than one machine, each with a project on the same repository, so build it with the multi-machine work.
- **Settings pages.** Two are still greyed out in the nav.
  - Environments: build with the multi-machine work.
  - With it, **threads on a linked environment,** what's left of side threads. The server and contracts already have the four `peerLinks` reads, which need only the read permission. The main cost is that open threads are keyed by id within one environment. Without a second connection such a thread is read-only, and stock's "Connect to interact" has nothing to connect to.
  - SnapShots: desktop only, so build it if this client ever runs in the desktop app.
- **Usage.** In the limits view: pooling a provider's accounts. In the chat: hiding the repeated limit lines while the usage limit banner is up.
- **Voice input.** The first mic press recording straight away on the server's PC when no destination is picked. Testing the transcription model in use from the list of models, and trying the cloud services with a real key.
- **Chat and timeline.** In Find in thread: opening a message result with find on it. Messages sent back to back drawn as one group, as in stock. Issue links in a message opening in the side panel.
- **Device panel** (`apps/web/src/components/device`). What remains:
  - Not tried on a real simulator or emulator, nor on a real iPhone: tapping, dragging and typing on the device's picture, in the panel and in the floating player, turning and pinching it in 3D, and whether the page stays still under a drag.
- **Guest links.** Not tried with a real link, which needs a T3 Connect tunnel: making and copying one, a guest joining, and sending or dismissing a guest's message and its files. Only the server's refusal was tried live.
- **Settings → Tools** (`ToolsSettingsPanel.tsx`). Not tried with a real MCP server: signing in, including on a real iPhone, where the address has to be copied from the approval page and pasted back. Nor has a real agent raised the timeline's sign-in notice, or the card for a server it just added.
- **Browser tab tools,** if this client ever runs in the desktop app, the only place stock has them: finding text in a page, annotating and picking elements, screenshots and recording, and muting a tab.

## 4. Performance

- **Lighter long threads: on by default.** Settings → Labs → "Lighter long threads" draws only the responses near the view (`TimelineSlot.tsx`), off by default and per device. It's on trial on Tam's iPhone. Once that passes, turn it on for everyone, drop the switch and the old path, and run `ThreadView.browser.test.tsx` once rather than for both. virtua and LegendList were ruled out because they place rows by estimated height from the top, so rows measured mid-scroll need scroll writes, which iOS drops or which stop a fling. With the switch off, a far jump (a link, Find, the minimap, Home) and "Load earlier" still draw every row on the way, about 1 s for 400 turns on a desktop PC; dropping the old path fixes that.
- **Short threads cost more than in November.** The rise is real and has no single cause: see "Treflex since November" in `docs/benchmarks.md`. What could be trimmed, none of it measurable on a short thread by itself:
  - `rowShiftGuard.ts` measures every sidebar row when their order may have changed.
  - The settings pages and the pull request and issue panels load at start. Loading them when opened saves about 0.4 MB of heap and a twelfth of the start-up code.
- **Actions that copy the whole replica for a few fields** (low priority). A `getData` in an action copies all it returns, so the fields should come from a selector through `select`. Those that run while a reply streams are fixed. What's left runs once per press or tab opened:
  - `ThreadSession.ts`: `loadFamily`, and the sends and edits that read `Replica`.
  - Find's own actions in `threadFind.ts`, `openThreadOf` in `threadJump.ts`, and `holdRows` in `Shell.ts`, which copies the sidebar's list when the pointer enters it.
  - `Files.ts`, `GitWork.ts`, `limitRecovery.ts`, `newThreadWorkspace.ts`, `PullRequestsActions.ts`, `RuntimeRequest.ts`, `ScriptEdits.ts`, `SeveralModels.ts` and `Terminal.ts`.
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
