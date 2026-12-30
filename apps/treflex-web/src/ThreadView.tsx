import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { visibleThreadPullRequests } from "@t3tools/client-runtime/thread-pull-requests";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import {
  useDispatch,
  useInFlight,
  useResource,
  useEntity,
  useProvider,
  useSelect,
} from "treflex-solid";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  flush,
  For,
  Match,
  onCleanup,
  onFlush,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { MediaAttaching } from "./AttachMedia";
import { ProjectBadge } from "./brand";
import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { resumeComposerGlide } from "./composerGlide";
import { DEFAULT_PANEL_ANIMATION_MS } from "./settingsPages";
import { useTypingGuard } from "./composerTypingGuard";
import { Composer, COMPOSER_LANE, FileDropSection, SIDE_PANE } from "./Composer";
import type { IComposerScrollKey } from "./composerScroll";
import { openDevicePicker } from "./DeviceTabs";
import Environment from "./Environment";
import { FileDialogHost } from "./FileDialog";
import { FileLinksInChat } from "./filePlace";
import { openFiles } from "./Files";
import { scrollRangeIntoView } from "./findRuns";
import { FolderCatalog } from "./FolderCatalog";
import { GuestPendingMessages } from "./GuestPendingMessages";
import { GuestShareIndicator } from "./GuestShareControls";
import HistoryWindow, { loadEarlier, type IHistoryWindow } from "./HistoryWindow";
import { type IThreadMenuItem, ThreadMenu, UsageRing } from "./HeaderActions";
import { ChevronDown } from "./icons";
import { isEditable } from "./keybindings";
import { MissingWorkspaceNotice } from "./MissingWorkspaceNotice";
import { IssuePanel } from "./IssuePanel";
import { threadIssues } from "./LinkedIssues";
import {
  currentPullRequest,
  openPullRequest,
  openPullRequests,
  threadPullRequests,
} from "./LinkedPullRequests";
import { limitNoticeRows } from "./limitRecovery";
import { LinkedPullRequestsPanel } from "./LinkedPullRequestsPanel";
import { LinkPullRequestDialogHost } from "./LinkPullRequestDialog";
import { MarkdownFinding } from "./Markdown";
import { useNavigation } from "./navigation";
import { useOverlays } from "./overlays";
import OpenThread, {
  timelineItem,
  latestRun,
  pendingApprovalIds,
  pendingOtherIds,
  pendingQuestionIds,
  threadLoadError,
  threadSynchronized,
  timelineIds,
  type IOpenThread,
} from "./OpenThread";
import { OriginDivider } from "./OriginDivider";
import { FloatingBrowser } from "./FloatingBrowser";
import { ProviderSubagentBar } from "./ProviderSubagentBar";
import { PullRequestPanel } from "./PullRequestPanel";
import { PendingApproval, PendingQuestion, UnansweredRequest } from "./RequestViews";
import { type ISurface, shownSurface, threadSurfaceId } from "./RightPanel";
import { PanelRow, RightPanelFrame, usePanelLayout } from "./RightPanelFrame";
import { runStatus, toggleReadCommand } from "./Shell";
import {
  CONVERSATION_COMMAND_EVENT,
  inBrowserPanel,
  runConversationCommand,
  terminalOwner,
} from "./shortcuts";
import { type IShowReply, SHOW_REPLY_EVENT } from "./showReply";
import { SidebarToggle } from "./Sidebar";
import { SidePaneHeader } from "./SidePaneHeader";
import { subagentsTab } from "./subagentsOverview";
import { SubagentsPanel } from "./SubagentsPanel";
import { type ISurfaceKind, surfaceActions } from "./surfaces";
import { TerminalPanel, useTerminalMenuItem } from "./TerminalPanel";
import { TimelineMinimap } from "./TimelineMinimap";
import { createDetailsStage, StageDetails } from "./detailsStage";
import { CONTENT_COLUMN, ThreadBanners } from "./ThreadBanners";
import { canFind, closeFind, openFind, setFindQuery, stepFind } from "./threadFind";
import { focusAfterFind, ThreadFindBar } from "./ThreadFindBar";
import { findEntryId, findRowId, jumping, loadReply, returning, stopJump } from "./threadJump";
import { childrenWaiting } from "./threadNow";
import { ThreadNow } from "./ThreadNowLines";
import ThreadSession, {
  type IReadingPlace,
  type IThreadSession,
  closeSurfaces,
  openBrowserTab,
  openDiff,
  openSubagents,
  openTerminalTab,
  panels,
  projectId,
  projectName,
  rememberScroll,
  searchRoot,
  toggleRightPanel,
} from "./ThreadSession";
import {
  type IResponseSegments,
  responseNeighbours,
  segmentResponses,
  showsUserMessage,
  startsResponse,
  startsWithOwnMessage,
} from "./timelineLayout";
import { childRequestKey, runlessWorkStartedAt } from "./subagents";
import { TaskTitles } from "./TaskTitles";
import { createKeyScroll, type IScrollKey, pageStep, scrollKeyFor } from "./keyScroll";
import { findStart, type IRowMatch, type ITimelinePainter, paintTimeline } from "./timelineFind";
import { TimelineResponse } from "./TimelineResponse";
import { createTimelineSlots, TimelineSlot } from "./TimelineSlot";
import { RewindDialog } from "./TimelineRows";
import {
  firstAfterChange,
  followAfterScroll,
  grow,
  INITIAL_ROWS,
  initialFirst,
  trimToTail,
} from "./timelineWindow";
import { TURN_OFFSET, turnStep } from "./turnSteps";

import { endText, isTracing, trace, traceScroll } from "./scrollTrace";
import { checklistRows, TurnStatus, useChecklist } from "./TurnStatus";
import { Button } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { BREADCRUMB, CRUMB_MUTED, CRUMB_SEPARATOR, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { newThread, startSideChat, threadCommand } from "./Environment";
import { colorScheme, toggleViewportDebug } from "./Preferences";

const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const SCROLL_KEYS = new Set([...SCROLL_UP_KEYS, "ArrowDown", "PageDown", "End"]);
/** Keys the browser itself can scroll for, besides the scroll keys. */
const FOCUS_OR_PAGE_KEYS = new Set(["Tab", " "]);
// Only Chrome ends its own key scroll at a layout change. Its iPhone app is Safari's engine, `CriOS`.
const CHROMIUM = /Chrom(e|ium)\//.test(navigator.userAgent);

const MOMENTUM_QUIET_MS = 150;
const PAGE_ALIGNMENT_OFFSET_PX = 36;
/** How near the top of the rendered rows comes to the view before earlier ones are added. */
const GROW_MARGIN_PX = 800;
const FIND_MARGIN_PX = 96;

/** `chat-stage` and `with-details` have no rule: the timeline and the composer lane key on them. */
export const CHAT_STAGE =
  "chat-stage relative flex min-h-0 flex-1 flex-col [--turn-status-height:1.5rem] data-checklist:[--checklist-row-height:1.375rem] data-checklist:[--turn-status-height:calc(var(--checklist-rows)*var(--checklist-row-height)+0.5rem)]";

// The scroller's only flex child with any height: `mb-auto` puts a short thread at the top of the
// column-reverse scroller, and the bottom padding keeps the end clear of the composer lane.
const TIMELINE_COLUMN = `${CONTENT_COLUMN} mb-auto shrink-0 pt-[calc(--spacing(2)+var(--keyboard-pan,0px))] pb-[calc(var(--composer-height,0px)+var(--turn-status-height))]`;

const NOTICE =
  "mx-auto my-0 w-full max-w-(--chat-content-max-width) py-1 text-[0.875rem] text-warning-foreground";

const CRUMB_LINK =
  "group/crumb inline-flex flex-none cursor-pointer items-center gap-1.5 rounded-xs border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground";

const LoadEarlierBody = () => {
  const history = useProvider(HistoryWindow);
  const dispatch = useDispatch();
  const historyState = useEntity(history);
  const loading = useInFlight(loadEarlier, () => historyState());
  return (
    <>
      <Show when={historyState().HasMore}>
        <button
          type="button"
          class="mb-4 flex w-full cursor-pointer items-center gap-3 py-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
          disabled={loading()}
          onClick={() => dispatch(loadEarlier, history)}
        >
          <span aria-hidden="true" class="h-px flex-1 bg-border/70" />
          <span class="shrink-0">{loading() ? "Loading…" : "Load earlier"}</span>
          <span aria-hidden="true" class="h-px flex-1 bg-border/70" />
        </button>
      </Show>
      <Show when={historyState().Error}>
        <p class={NOTICE}>{historyState().Error}</p>
      </Show>
    </>
  );
};
const LoadEarlier = (props: { state: IHistoryWindow }) => {
  return (
    <HistoryWindow value={props.state}>
      <LoadEarlierBody />
    </HistoryWindow>
  );
};

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1'])";

function isTabbable(element: Element): boolean {
  if (!element.matches(FOCUSABLE)) return false;
  const details = element.parentElement?.closest("details");
  return details == null || details.open || element.closest("summary") !== null;
}

function tabbableFrom(
  root: HTMLElement,
  start: Element | null,
  forward: boolean,
): HTMLElement | null {
  if (start === null || !start.isConnected) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  walker.currentNode = start;
  const step = () => (forward ? walker.nextNode() : walker.previousNode());
  for (let node = step(); node !== null; node = step()) {
    if (node !== root && isTabbable(node as Element)) return node as HTMLElement;
  }
  return null;
}

function TimelineSentinel(props: {
  root: HTMLElement;
  onReach: () => void;
  onFocus: (forward: boolean) => void;
}) {
  const [sentinel, setSentinel] = createSignal<HTMLButtonElement>();
  onSettled(() => {
    const element = sentinel();
    if (element === undefined) return;
    // Observations report only changes, so the view remounts the sentinel after each grow to check
    // again from where it lands.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) props.onReach();
      },
      { root: props.root, rootMargin: `${GROW_MARGIN_PX}px 0px 0px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <button
      ref={setSentinel}
      class="block h-px w-full border-0 bg-transparent p-0"
      aria-label="Show earlier messages"
      onFocus={(event) => {
        const from = event.relatedTarget;
        props.onFocus(
          !(from instanceof Node) ||
            (from.compareDocumentPosition(event.currentTarget) &
              Node.DOCUMENT_POSITION_FOLLOWING) !==
              0,
        );
      }}
      onClick={() => props.onFocus(true)}
    />
  );
}

function useTurnState() {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadLatestRun = useSelect(latestRun, thread);
  const runless = createMemo(() => runlessWorkStartedAt(threadState()) !== null);
  return () => {
    const run = threadLatestRun();
    const status = run === null ? null : runStatus(run.status);
    if (status === "running" || status === "waiting") return status;
    return runless() ? "running" : null;
  };
}

// Follows ScrollToEndButton in apps/web/src/components/chat/TimelineOverlays.tsx.
function ScrollToEnd(props: { onClick: () => void }) {
  const waiting = useSelect(childrenWaiting, useProvider(ThreadSession));
  return (
    <Button
      variant="glass"
      size="xs"
      class="absolute bottom-[calc(100%+var(--turn-status-height)+4px)] left-1/2 z-30 -translate-x-1/2"
      onClick={() => props.onClick()}
    >
      <ChevronDown class="size-3.5" />
      Scroll to end
      <Show when={waiting()}>
        {(label) => (
          <span class="text-muted-foreground">
            <span aria-hidden="true">· </span>
            {label()}
          </span>
        )}
      </Show>
    </Button>
  );
}

const ThreadConversationBody = (
  props: {
    children?: JSX.Element;
    stageClass?: Record<string, boolean>;
    stageStyle?: JSX.CSSProperties;
    onStageSize?: (size: { Width: number; Height: number }) => void;
  } & { state: IThreadSession },
) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadTimelineIds = useSelect(timelineIds, thread);
  const threadThreadSynchronized = useSelect(threadSynchronized, thread);
  const threadPendingApprovalIds = useSelect(pendingApprovalIds, thread);
  const threadThreadLoadError = useSelect(threadLoadError, thread);
  const threadPendingOtherIds = useSelect(pendingOtherIds, thread);
  const threadPendingQuestionIds = useSelect(pendingQuestionIds, thread);
  const typingGuard = useTypingGuard(() => [
    ...threadPendingApprovalIds(),
    ...threadPendingQuestionIds(),
  ]);
  const shownApprovalIds = () =>
    threadPendingApprovalIds().filter((id) => !typingGuard.held().has(id));
  const shownQuestionId = () => {
    const [first] = threadPendingQuestionIds();
    return first === undefined || typingGuard.held().has(first) ? undefined : first;
  };
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const stream = useResource(() => threadState(), "Thread/Stream");
  const retrying = () => {
    const status = stream.status();
    return status.state === "live" && status.detail === "retrying";
  };
  const endedReason = () => {
    const status = stream.status();
    return status.state === "ended" ? status.reason : null;
  };
  const turnState = useTurnState();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const requestKey = createMemo(() =>
    childRequestKey(
      Object.values(environmentState().Replica.Shell.Threads),
      threadState().ThreadId,
    ),
  );
  const agentRequests = createMemo(() => new Set(requestKey().split("\n").filter(Boolean)));
  const checklist = useChecklist(() => turnState() !== null);
  const readOnly = () => {
    const kind = sideThreadKindOf(threadState().Thread);
    return kind !== null && sideThreadComposer(kind) === "read-only";
  };
  const limitRows = useSelect(limitNoticeRows, session);
  const [linkedRow, setLinkedRow] = createSignal<string | null>(null);
  // A search or a link can land on one of them, and a read-only thread has no banner.
  const hiddenRows = createMemo<ReadonlySet<string>>(
    () => {
      const shown = readOnly() || sessionState().Find !== undefined;
      return new Set(shown ? [] : limitRows().filter((id) => id !== linkedRow()));
    },
    { equals: (left, right) => left.size === right.size && [...left].every((id) => right.has(id)) },
  );
  let scroller!: HTMLDivElement;
  let content!: HTMLDivElement;
  let head!: HTMLDivElement;
  let pending!: HTMLDivElement;
  let stage!: HTMLDivElement;
  let lane!: HTMLDivElement;
  let textSample: HTMLDivElement | undefined;
  const saved = untrack(() => sessionState().Scroll);
  const light = untrack(() => environmentState().Local.Preferences.LightTimeline);
  const [stuck, setStuck] = createSignal(saved === null);
  // The scroller is column-reverse, so scrollTop is 0 at the end and negative above it.
  const fromEnd = () => -scroller.scrollTop;
  const at = () => endText(fromEnd());
  let lastFromEnd = 0;
  // Scroll events from the view's own writes aren't the reader scrolling.
  let ownTop: number | null = null;
  const wrote = () => {
    ownTop = scroller.scrollTop;
  };
  const scrollToEnd = (cause: string) => {
    trace(`to end ${cause} ${at()}`);
    scroller.scrollTop = 0;
    wrote();
  };
  const roomAbove = () => scroller.scrollHeight - scroller.clientHeight - fromEnd() > 1;
  const statusRows = createMemo(() => checklistRows(checklist()));
  const loadingBack = useSelect(jumping, session);
  // Stuck before the write, so growth in the same frame isn't corrected back up from the end.
  const goToEnd = (cause: string) => {
    release();
    keyScroll.stop();
    if (untrack(loadingBack)) void dispatch(stopJump, session);
    setStuck(true);
    releaseTail(cause);
    scrollToEnd(cause);
  };

  const firstBelow = (parent: Element, top: number): Element | null => {
    const children = parent.children;
    let low = 0;
    let high = children.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (children[middle]!.getBoundingClientRect().bottom > top) high = middle;
      else low = middle + 1;
    }
    return children[low] ?? null;
  };
  // The head grows upwards as earlier rows load, so it never anchors.
  const firstVisible = (): Element | null => {
    const top = scroller.getBoundingClientRect().top;
    let block = firstBelow(content, top);
    if (block === head) block = head.nextElementSibling;
    if (block instanceof HTMLElement && block.dataset.response !== undefined)
      return firstBelow(block, top) ?? block;
    return block;
  };
  const offsetOf = (row: Element) =>
    row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  let anchor: {
    Row: Element;
    Offset: number;
    ScrollTop: number;
    ScrollHeight: number;
    ClientHeight: number;
  } | null = null;
  const pickAnchor = () => {
    const row = firstVisible();
    anchor =
      row === null
        ? null
        : {
            Row: row,
            Offset: offsetOf(row),
            ScrollTop: scroller.scrollTop,
            ScrollHeight: scroller.scrollHeight,
            ClientHeight: scroller.clientHeight,
          };
  };
  // Growth above the anchor moves nothing; growth at or below it pushes it up. Either changes the
  // scroll range, so an unchanged range is a pure scroll. A scroll event can run after a layout change
  // and before the observers, so the reader's own scroll is taken out of the shift, as is the pull
  // towards 0 when the range shrinks. iOS overscroll past either end is never corrected.
  const keepAnchor = (cause: string, repick = true) => {
    const range = scroller.scrollHeight - scroller.clientHeight;
    if (scroller.scrollTop < -range - 1 || scroller.scrollTop > 1) return;
    const held = anchor;
    const resized =
      held !== null &&
      (held.ScrollHeight !== scroller.scrollHeight || held.ClientHeight !== scroller.clientHeight);
    if (held !== null && resized && held.Row.isConnected && !stuck()) {
      const heldRange = held.ScrollHeight - held.ClientHeight;
      const clamp = Math.max(0, Math.min(-held.ScrollTop, heldRange) - range);
      const expected = held.Offset - (scroller.scrollTop - held.ScrollTop - clamp);
      const shift = offsetOf(held.Row) - expected;
      if (Math.abs(shift) >= 0.5) {
        const from = at();
        scroller.scrollBy(0, shift);
        wrote();
        keyScroll.shift(shift);
        if (isTracing()) traceCorrection(cause, held.Row, expected, shift, from);
      }
      // The target rather than a re-measure, so neither scrollBy's rounding to device pixels nor a
      // skipped sub-pixel shift adds up. A reader scroll with an unchanged range re-picks.
      anchor = {
        ...held,
        Offset: expected,
        ScrollTop: scroller.scrollTop,
        ScrollHeight: scroller.scrollHeight,
        ClientHeight: scroller.clientHeight,
      };
      return;
    }
    if (repick || held === null || !held.Row.isConnected) pickAnchor();
  };
  const traceCorrection = (
    cause: string,
    row: Element,
    expected: number,
    shift: number,
    from: string,
  ) => {
    const phase = touching ? " touch" : scrolling ? " scrolling" : "";
    trace(
      `correct ${cause} anchor ${expected.toFixed(1)}>${(expected + shift).toFixed(1)} by ${shift.toFixed(1)} now ${offsetOf(row).toFixed(1)} ${from}>${at()}${phase}`,
    );
    // A dropped write shows here as the anchor back at its shifted place.
    requestAnimationFrame(() => {
      if (row.isConnected) trace(`frame anchor ${offsetOf(row).toFixed(1)} ${at()}`);
    });
  };

  // iOS Safari drops a scroll write made mid-touch and stops momentum at one, so while the reader is
  // up the thread the tail's height is held until scrolling goes quiet. Any scroll engages it: iOS
  // doesn't always send touchstart for a re-flick or a status bar tap. `flow-root` on the held
  // elements keeps their margins inside the held height.
  let touching = false;
  let scrolling = false;
  let gesture: AbortController | undefined;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  let heldTail: HTMLElement[] = [];
  let resizeCause = "resize";
  // The content's bottom padding is the composer and status band, which grow mid-turn too.
  const tailHeight = (elements: readonly HTMLElement[]) =>
    elements.reduce(
      (sum, element) => sum + element.getBoundingClientRect().height,
      parseFloat(getComputedStyle(content).paddingBottom),
    );
  const clip = (element: HTMLElement, height: number) => {
    element.style.height = `${height}px`;
    element.style.overflow = "clip";
  };
  // A response that lands while the tail is held goes in after the held one, so it's held at no
  // height. Mutation records arrive before layout, so it never shows.
  const tailInserts = new MutationObserver((records) => {
    const first = heldTail[0];
    if (first === undefined) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || heldTail.includes(node)) continue;
        if (!(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        clip(node, 0);
        heldTail.push(node);
        trace(`tail held insert ${at()}`);
      }
    }
  });
  const holdTail = () => {
    if (heldTail.length > 0) return;
    const last = pending.previousElementSibling;
    heldTail = last instanceof HTMLElement && last !== head ? [last, pending] : [pending];
    const heights = heldTail.map((element) => element.getBoundingClientRect().height);
    const padding = getComputedStyle(content).paddingBottom;
    heldTail.forEach((element, index) => clip(element, heights[index]!));
    content.style.paddingBottom = padding;
    tailInserts.observe(content, { childList: true });
    if (isTracing()) trace(`tail held ${tailHeight(heldTail).toFixed(1)} ${at()}`);
  };
  const releaseTail = (cause: string) => {
    if (heldTail.length === 0) return;
    tailInserts.disconnect();
    const held = heldTail;
    heldTail = [];
    const before = isTracing() ? tailHeight(held) : 0;
    for (const element of held) {
      element.style.height = "";
      element.style.overflow = "";
    }
    content.style.paddingBottom = "";
    if (!isTracing()) return;
    const grew = tailHeight(held) - before;
    trace(`tail released ${cause} grew ${grew.toFixed(1)} ${at()}`);
    if (grew !== 0) resizeCause = `release ${cause}`;
  };
  const settle = (cause: string) => {
    scrolling = false;
    pageTarget = null;
    heading = null;
    clearTimeout(quietTimer);
    quietTimer = undefined;
    trace(`quiet ${cause} ${at()}`);
    releaseTail(cause);
    slots?.Rest();
  };
  // Momentum can pause its scroll events while still moving, so quiet also needs an unmoved scrollTop.
  // A finger resting without moving isn't quiet; its touchend arms the timer again.
  const awaitQuiet = () => {
    clearTimeout(quietTimer);
    const top = scroller.scrollTop;
    quietTimer = setTimeout(() => {
      quietTimer = undefined;
      if (touching) return;
      if (scroller.scrollTop === top && keyScroll.target() === null) settle("timeout");
      else awaitQuiet();
    }, MOMENTUM_QUIET_MS);
  };
  const onScrollEnd = () => {
    trace(`scrollend ${at()}`);
    // Each frame of a key's scroll ends with one of these.
    if (!scrolling || touching || keyScroll.target() !== null) return;
    const top = scroller.scrollTop;
    requestAnimationFrame(() => {
      if (scrolling && !touching && scroller.scrollTop === top) settle("scrollend");
    });
  };
  const endTouch = (ended: Event) => {
    if (ended instanceof TouchEvent && ended.touches.length > 0) return;
    gesture?.abort();
    gesture = undefined;
    touching = false;
    trace(`${ended.type} ${at()}`);
    if (scrolling) awaitQuiet();
    // A tap's click lands after this, so what it expands isn't clipped.
    else releaseTail("tap");
  };
  // Chrome drops a keyboard scroll's smooth animation in this column-reverse scroller at any layout
  // change, so the tail is held and Home's rows are added before it starts.
  const beforeKeyScroll = (key: string) => {
    const leaving = SCROLL_UP_KEYS.has(key) && roomAbove();
    if (leaving) setStuck(false);
    if (key === "Home" && !untrack(reachedTop)) {
      growTo(0, false);
      flush();
    }
    if (leaving || !stuck()) startOwnScroll();
  };
  const keyScroll = createKeyScroll(() => scroller);
  onCleanup(keyScroll.stop);
  /** Scrolls for a key, and says whether there was anywhere to go. */
  const scrollByKey = (key: IScrollKey): boolean => {
    const up = key === "PageUp" || key === "Home";
    if (up ? !roomAbove() && untrack(reachedTop) : fromEnd() < 1) return false;
    beforeKeyScroll(key);
    const top = () => scroller.clientHeight - scroller.scrollHeight;
    if (key === "Home") keyScroll.to(top);
    else if (key === "End") keyScroll.to(() => 0);
    else {
      const page = pageStep(scroller.clientHeight, isMacPlatform(navigator.platform));
      const target = (keyScroll.target() ?? scroller.scrollTop) + (up ? -page : page);
      while (target < top() && !untrack(reachedTop)) addEarlierRows();
      keyScroll.to(Math.min(0, Math.max(top(), target)));
    }
    return true;
  };
  const startOwnScroll = () => {
    scrolling = true;
    holdTail();
    awaitQuiet();
  };
  const scrollBehavior = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  // Repeated keys step from where the running animation is headed, not from where it is.
  let pageTarget: number | null = null;
  /** The row a scroll is following, whose place changes as the rows on the way are drawn. */
  let heading: HTMLElement | null = null;
  const scrollFromComposer = (key: IComposerScrollKey) => {
    release();
    keyScroll.stop();
    if (key === "End") {
      goToEnd("composer");
      return;
    }
    const growsUp = key === "Home" && !untrack(reachedTop);
    if (key === "PageDown" ? fromEnd() < 1 : !roomAbove() && !growsUp) return;
    beforeKeyScroll(key);
    const behavior = scrollBehavior();
    const top = -(scroller.scrollHeight - scroller.clientHeight);
    if (key === "Home") {
      pageTarget = null;
      if (slots?.Guessing() === true)
        keyScroll.to(() => scroller.clientHeight - scroller.scrollHeight);
      else scroller.scrollTo({ top, behavior });
      return;
    }
    const page = Math.max(
      0,
      scroller.clientHeight -
        PAGE_ALIGNMENT_OFFSET_PX -
        parseFloat(getComputedStyle(content).paddingBottom),
    );
    const from = pageTarget ?? scroller.scrollTop;
    pageTarget = Math.min(0, Math.max(top, from + (key === "PageUp" ? -page : page)));
    scroller.scrollTo({ top: pageTarget, behavior });
  };
  const addEarlierRows = () => {
    growTo(grow(untrack(timeline).First), false);
    flush();
  };
  const stepTurn = (direction: "previous" | "next"): boolean => {
    const from = pageTarget ?? scroller.scrollTop;
    if (direction === "next" && from > -1) return false;
    const ahead = from - scroller.scrollTop;
    const find = () => {
      const messages = [
        ...content.querySelectorAll<HTMLElement>("[data-user-message], [data-empty]"),
      ];
      const spans = messages.map((message) => {
        const top = offsetOf(message) - ahead;
        return { Top: top, Bottom: top + message.offsetHeight };
      });
      const index = turnStep(spans, scroller.clientHeight, direction);
      // The message may be in rows that aren't drawn, at the place stepped to or the one stepped from.
      const undrawn = [messages[index], messages[index + (direction === "next" ? -1 : 1)]].filter(
        (message) => message?.dataset.empty !== undefined,
      );
      return { Index: index, Message: messages[index], Undrawn: undrawn };
    };
    const draw = () => {
      let held = find();
      while (held.Undrawn.length > 0) {
        for (const box of held.Undrawn) slots?.Show(box!.dataset.response!);
        flush();
        held = find();
      }
      return held;
    };
    let found = draw();
    while (found.Index < 0 && !untrack(reachedTop)) {
      addEarlierRows();
      found = draw();
    }
    const message = found.Message;
    if (message === undefined) return false;
    scrollToRow(message, direction === "previous");
    return true;
  };
  const scrollToRow = (row: HTMLElement, leavesEnd: boolean) => {
    keyScroll.stop();
    // Rows the sentinel added mid-scroll would drop the animation.
    while (!untrack(reachedTop) && offsetOf(row) - offsetOf(content) < 2 * GROW_MARGIN_PX)
      addEarlierRows();
    release();
    if (leavesEnd) setStuck(false);
    startOwnScroll();
    const target = () => {
      const top = -(scroller.scrollHeight - scroller.clientHeight);
      return Math.min(0, Math.max(top, scroller.scrollTop + offsetOf(row) - TURN_OFFSET));
    };
    pageTarget = target();
    if (slots?.Guessing() === true) {
      heading = row;
      keyScroll.to(target);
    } else scroller.scrollTo({ top: pageTarget, behavior: scrollBehavior() });
  };
  /** Goes to a row that `attribute` marks with its id, adding the earlier rows down to it first. */
  const goToRow = (id: string, attribute: "data-reply" | "data-user-message"): boolean => {
    const { Ids, First } = untrack(timeline);
    const index = Ids.indexOf(id);
    if (index >= 0 && index < First) {
      growTo(index, false);
      flush();
    }
    showResponse(id);
    flush();
    const row = content.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"]`);
    if (row === null) return false;
    scrollToRow(row, offsetOf(row) < TURN_OFFSET);
    return true;
  };
  const onShowReply = (event: Event) => {
    const request = (event as CustomEvent<IShowReply>).detail;
    if (request.Shown || request.ThreadId !== threadState().ThreadId) return;
    request.Shown = true;
    setLinkedRow(request.RowId);
    flush();
    if (goToRow(request.RowId, "data-reply")) return;
    release();
    void dispatch(loadReply, session, request.MessageId).then((loaded) => {
      if (loaded !== true || !scroller.isConnected) return;
      flush();
      goToRow(request.RowId, "data-reply");
    });
  };
  window.addEventListener(SHOW_REPLY_EVENT, onShowReply);
  onCleanup(() => window.removeEventListener(SHOW_REPLY_EVENT, onShowReply));
  const toggleRead = (): boolean => {
    const row = environmentState().Replica.Shell.Threads[threadState().ThreadId];
    const command = row === undefined ? null : toggleReadCommand(row);
    if (command === null) return false;
    void dispatch(threadCommand, environment, threadState().ThreadId, command);
    return true;
  };
  const onConversationCommand = (event: Event) => {
    const focusedPane = document.activeElement?.closest(SIDE_PANE) ?? null;
    if ((stage.closest(SIDE_PANE) !== null) !== (focusedPane !== null)) return;
    const command = (event as CustomEvent<string>).detail;
    const ran =
      command === "chat.find"
        ? showFind()
        : command === "thread.toggleRead"
          ? toggleRead()
          : stepTurn(command === "thread.nextTurn" ? "next" : "previous");
    if (ran) event.preventDefault();
  };
  const find = () => sessionState().Find;
  const findable = useSelect(canFind, session);
  const scheme = useSelect(colorScheme, environment);
  const overlays = useOverlays();
  let findField: HTMLInputElement | undefined;
  const showFind = (): boolean => {
    if (!findable()) return false;
    if (find() === undefined) {
      void dispatch(openFind, session, scheme());
      flush();
    }
    findField?.focus({ preventScroll: true });
    findField?.select();
    return true;
  };
  const hideFind = () => {
    void dispatch(closeFind, session);
    // Not during a reply, whose growth would take the reader off the match.
    if (fromEnd() < 1 && turnState() === null) setStuck(true);
    focusAfterFind(lane);
  };
  const searchFrom = (query: string) => {
    const wanted = query.trim();
    const at = wanted === "" ? null : findStart(scroller, wanted);
    void dispatch(
      setFindQuery,
      session,
      query,
      at === null
        ? null
        : { EntryId: findEntryId(threadState(), at.RowId), Occurrence: at.Occurrence },
    );
  };
  /** Whether a key pressed now is for this conversation's find. */
  const ownsFindKey = (event: KeyboardEvent): boolean =>
    find() !== undefined &&
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !overlays.open() &&
    terminalOwner(event.target) === null &&
    !inBrowserPanel(event.target) &&
    (event.target instanceof Element && event.target.closest(SIDE_PANE) !== null) ===
      (stage.closest(SIDE_PANE) !== null);
  // Before the app's own shortcuts, which have a use for Ctrl+G.
  const onFindStepKey = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "g" || !(event.ctrlKey || event.metaKey) || event.altKey)
      return;
    if (!ownsFindKey(event)) return;
    const editing = isEditable(event.target) && event.target !== findField;
    if (editing && !lane.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    void dispatch(stepFind, session, event.shiftKey ? -1 : 1);
  };
  const onFindEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !ownsFindKey(event)) return;
    event.preventDefault();
    hideFind();
  };
  window.addEventListener("keydown", onFindStepKey, { capture: true });
  window.addEventListener("keydown", onFindEscape);
  onCleanup(() => {
    window.removeEventListener("keydown", onFindStepKey, { capture: true });
    window.removeEventListener("keydown", onFindEscape);
  });
  const showMatch = (target: Range | HTMLElement) => {
    // A reply still streaming must not carry the match away from under the reader.
    release();
    keyScroll.stop();
    setStuck(false);
    if (target instanceof Range) scrollRangeIntoView(target, scroller);
    const view = scroller.getBoundingClientRect();
    const height = view.height - parseFloat(getComputedStyle(content).paddingBottom);
    const { top, bottom } = target.getBoundingClientRect();
    if (top >= view.top + FIND_MARGIN_PX && bottom <= view.top + height - FIND_MARGIN_PX) return;
    startOwnScroll();
    scroller.scrollBy(0, top - view.top - height / 3);
  };
  const findQuery = createMemo(() => find()?.Query.trim() ?? "");
  const found = createMemo<IRowMatch | null>(
    () => {
      const match = find()?.Found?.Match;
      const row = match == null ? null : findRowId(threadState(), match.EntryId);
      return match == null || row === null ? null : { RowId: row, Occurrence: match.Occurrence };
    },
    {
      equals: (left, right) =>
        left?.RowId === right?.RowId && left?.Occurrence === right?.Occurrence,
    },
  );
  let painter: ITimelinePainter | null = null;
  createEffect(findQuery, (query) => {
    if (query === "") return;
    const held = paintTimeline(scroller, query, showMatch);
    painter = held;
    return () => {
      held.stop();
      painter = null;
    };
  });
  let revealed = 0;
  createEffect(
    () => ({ Query: findQuery(), Match: found(), Landed: find()?.Landed ?? 0 }),
    ({ Match, Landed }) => {
      const reveal = Match !== null && Landed !== revealed;
      revealed = Landed;
      if (reveal) {
        const { Ids, First } = untrack(timeline);
        const index = Ids.indexOf(Match.RowId);
        // With nothing above the row, it could scroll no further down than the find bar.
        if (index >= 0 && index < First) growTo(grow(index), false);
        showResponse(Match.RowId);
      }
      painter?.select(Match, reveal);
    },
  );
  window.addEventListener(CONVERSATION_COMMAND_EVENT, onConversationCommand);
  onCleanup(() => window.removeEventListener(CONVERSATION_COMMAND_EVENT, onConversationCommand));
  const reachTop = () => {
    trace(`grow first ${untrack(timeline).First} ${at()}`);
    growTo(grow(untrack(timeline).First), untrack(stuck));
  };

  const startsAt = (id: string) => {
    const item = untrack(() => timelineItem(threadState(), id));
    return item !== undefined && startsResponse(item);
  };
  // A response lays out as a whole, so the window starts at a prompt.
  const snap = (ids: readonly string[], first: number) => {
    let at = first;
    while (at > 0 && !startsAt(ids[at]!)) at -= 1;
    return at;
  };
  let touched: EventTarget | null = null;
  const slots = light
    ? createTimelineSlots({
        scroller: () => scroller,
        keeper: () => {
          // Once for all the slots: reading the selection lays the page out.
          const selection = getSelection();
          const selected =
            selection === null || selection.isCollapsed ? null : selection.getRangeAt(0);
          // The first and last hold the headings a screen reader's own navigation wraps between.
          const first = untrack(responses)?.Starts[0];
          const last = untrack(lastStart);
          // A menu or dialog a row opened goes with the row.
          const covered = untrack(overlays.open);
          return (slot, id) =>
            covered ||
            id === first ||
            id === last ||
            slot.contains(holding) ||
            slot.contains(heading) ||
            slot.contains(document.activeElement) ||
            (touching && touched instanceof Node && slot.contains(touched)) ||
            selected?.intersectsNode(slot) === true;
        },
        busy: () => touching || scrolling,
      })
    : null;
  interface ITimelineWindow {
    Ids: readonly string[];
    First: number;
    Floor: number;
  }
  /** Leaves undrawn the rows between those about to come in at `first` and those from `until`. */
  const reserve = (ids: readonly string[], first: number, until: number) => {
    if (first + INITIAL_ROWS < until) slots?.Reserve(ids.slice(first + INITIAL_ROWS, until));
  };
  /** Leaves undrawn all but the first of the rows loaded above a reader near `below`. */
  const reserveAbove = (ids: readonly string[], below: number) => {
    if (below <= INITIAL_ROWS) return;
    // The page can have ended partway into the response the reader is at.
    slots?.Reserve(ids.slice(1, Math.min(below - INITIAL_ROWS, snap(ids, below))));
  };
  const placed = (held: ITimelineWindow, ids: readonly string[], isStuck: boolean) => {
    const moved = firstAfterChange(held.Ids, ids, held.First, saved?.RowId ?? null);
    const first = snap(ids, isStuck ? trimToTail(ids.length, moved, held.Floor) : moved);
    if (held.Ids.length === 0) reserve(ids, first, initialFirst(ids.length));
    else if (first === 0 && held.First === 0) reserveAbove(ids, ids.indexOf(held.Ids[0]!));
    return first;
  };
  const [timeline, setTimeline] = createSignal<ITimelineWindow>(
    untrack(() => {
      const empty = { Ids: [], First: 0, Floor: INITIAL_ROWS };
      const ids = threadTimelineIds();
      return { ...empty, Ids: ids, First: placed(empty, ids, stuck()) };
    }),
  );
  createRenderEffect(
    () => threadTimelineIds(),
    (ids) => {
      const held = untrack(timeline);
      setTimeline({ ...held, Ids: ids, First: placed(held, ids, untrack(stuck)) });
    },
    { defer: true },
  );
  const windowIds = createMemo(() => {
    const held = timeline();
    return held.Ids.slice(held.First);
  });
  const responses = createMemo<IResponseSegments | undefined>((previous) =>
    segmentResponses(previous, windowIds(), startsAt),
  );
  const lastStart = () => responses()?.Starts.at(-1);
  const neighbours = createMemo(() => {
    const held = responses();
    return held === undefined ? undefined : responseNeighbours(held);
  });
  /** Draws the rows of the response that holds `id`, where they were taken out of the page. */
  const showResponse = (id: string) => {
    const held = untrack(responses);
    const start = held?.Starts.find((from) => held.Segments[from]?.includes(id));
    if (start !== undefined) slots?.Show(start);
  };
  const enterResponse = (box: HTMLElement, from: EventTarget | null) => {
    const forward =
      from instanceof Node &&
      (box.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
    const next = box.nextElementSibling;
    slots?.Show(box.dataset.response!);
    flush();
    const target = forward ? tabbableFrom(content, box, true) : tabbableFrom(content, next, false);
    (target ?? scroller).focus();
  };
  const reachedTop = () => timeline().First === 0;
  const growTo = (target: number, isStuck: boolean) => {
    const { Ids, First } = untrack(timeline);
    reserve(Ids, snap(Ids, target), First);
    setTimeline((held) => ({
      ...held,
      First: snap(held.Ids, target),
      Floor: isStuck ? Math.max(held.Floor, held.Ids.length - target) : held.Floor,
    }));
  };
  const showAll = (forward: boolean) => {
    const boundary = head.nextElementSibling;
    setStuck(false);
    growTo(0, false);
    onFlush(() => {
      const target = forward
        ? tabbableFrom(content, head, true)
        : tabbableFrom(content, boundary, false);
      (target ?? scroller).focus();
    });
  };
  const readingAt = (): IReadingPlace | null => {
    const top = scroller.getBoundingClientRect().top;
    const markers = content.querySelectorAll<HTMLElement>("[data-response]");
    let low = 0;
    let high = markers.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (markers[middle]!.getBoundingClientRect().top > top) high = middle;
      else low = middle + 1;
    }
    const marker = markers[Math.max(0, low - 1)];
    const id = marker?.dataset.response;
    return marker === undefined || id === undefined
      ? null
      : {
          RowId: id,
          EntryId: untrack(() => findEntryId(threadState(), id)),
          Offset: Math.round(marker.getBoundingClientRect().top - top),
        };
  };
  let remembered: IReadingPlace | null = saved;
  const remember = (isStuck: boolean) => {
    const scroll = isStuck ? null : readingAt();
    if (scroll?.RowId === remembered?.RowId && scroll?.Offset === remembered?.Offset) return;
    remembered = scroll;
    void dispatch(rememberScroll, session, scroll);
  };
  const threadReturning = useSelect(returning, session);
  let restoring =
    saved !== null ||
    untrack(
      () =>
        environmentState().Local.ClientSettings?.openThreadsAtLastUserMessage === true &&
        find()?.Sought !== true,
    );
  let restoreOffset = saved?.Offset ?? TURN_OFFSET;
  // Rows can still be growing when the place is put back, which moves it or clamps the scroll
  // short, so it's put back again as they grow, until the reader scrolls.
  let holding: HTMLElement | null = null;
  const putBack = () => {
    if (holding === null || !holding.isConnected) return;
    scroller.scrollBy(0, offsetOf(holding) - restoreOffset);
    wrote();
    lastFromEnd = fromEnd();
    // A message too near the end to reach the top stays at the end until its reply makes room.
    if (lastFromEnd >= 1) setStuck(false);
    pickAnchor();
  };
  const release = () => {
    restoring = false;
    holding = null;
  };
  /** Goes to the end when the place put back was in rows this device held and the server's lack it. */
  const leaveGonePlace = (): boolean => {
    if (!light || saved === null || holding === null || holding.isConnected) return false;
    if (untrack(timeline).Ids.includes(saved.RowId)) return false;
    goToEnd("gone");
    return true;
  };
  createEffect(
    () => {
      if (!restoring) return null;
      const ids = timeline().Ids;
      if (saved === null) {
        if (ids.length === 0) return null;
        const current = threadThreadSynchronized();
        const last = untrack(() => ids.findLast((id) => showsUserMessage(threadState(), id, ids)));
        if (last === undefined) return current ? { End: true } : null;
        const at = ids.indexOf(last);
        // With nothing above the row, it couldn't come down as far as its offset.
        if (at > timeline().First || reachedTop()) return { Message: last, Current: current };
        stuck();
        return { Grow: grow(at) };
      }
      const at = ids.indexOf(saved.RowId);
      if (at >= 0) {
        // The first row the server sends can be partway into a response, whose start loads later.
        const held = responses();
        const start = light
          ? held?.Starts.find((from) => held.Segments[from]!.includes(saved.RowId))
          : held?.Starts.find((from) => from === saved.RowId);
        if (start !== undefined) return { Found: start };
        // The Grow step reads it, so a change re-runs the step.
        stuck();
        return { Grow: at };
      }
      return threadThreadSynchronized() && ids.length > 0 && !threadReturning()
        ? { End: true }
        : null;
    },
    (step) => {
      if (step === null) return;
      if ("Found" in step) {
        holding = content.querySelector(`[data-response="${CSS.escape(step.Found)}"]`);
        if (holding === null) return;
        if (saved !== null && step.Found !== saved.RowId) {
          const reply = holding.querySelector<HTMLElement>(
            `[data-reply="${CSS.escape(saved.RowId)}"]`,
          );
          if (reply === null) restoreOffset = Math.max(0, restoreOffset);
          else holding = reply;
        }
        restoring = false;
        putBack();
      } else if ("Message" in step) {
        holding = content.querySelector(`[data-user-message="${CSS.escape(step.Message)}"]`);
        if (holding === null) return;
        // The device's copy, shown until the server's rows are in, can lack the newest message.
        restoring = !step.Current;
        // oxlint-disable-next-line t3code/no-effect-writes-own-source -- only the Grow step reads stuck, and it must rerun on a change
        setStuck(true);
        putBack();
      } else if ("Grow" in step) {
        growTo(step.Grow, untrack(stuck));
      } else {
        restoring = false;
        // oxlint-disable-next-line t3code/no-effect-writes-own-source -- only the Grow step reads stuck, and it must rerun on a change
        setStuck(true);
        scrollToEnd("restore");
      }
    },
  );
  onSettled(() => {
    // Column-reverse keeps the distance from the end, so a reader stuck short of it would stay short.
    // Not while scrolling, where iOS drops the write.
    const keepPlace = (cause: string) => {
      if (leaveGonePlace()) return;
      if (holding !== null) putBack();
      else if (!stuck()) keepAnchor(cause);
      else {
        if (!touching && !scrolling && fromEnd() >= 1) scrollToEnd("stuck");
        pickAnchor();
      }
    };
    const observer = new ResizeObserver(() => {
      const cause = resizeCause;
      resizeCause = "resize";
      keepPlace(cause);
    });
    // Border box: the composer and status band heights are the content's bottom padding.
    observer.observe(content, { box: "border-box" });
    let sample: string | null = null;
    const sampleObserver = new ResizeObserver(() => {
      const now = `${content.clientWidth} ${textSample?.offsetWidth} ${textSample?.offsetHeight}`;
      if (sample !== null && now !== sample) slots?.Stale();
      sample = now;
    });
    if (textSample !== undefined) {
      sampleObserver.observe(content);
      sampleObserver.observe(textSample);
    }
    const laneObserver = new ResizeObserver(() => {
      stage.style.setProperty("--composer-height", `${lane.offsetHeight}px`);
    });
    // Border box: the keyboard changes only the lane's bottom padding.
    laneObserver.observe(lane, { box: "border-box" });
    resumeComposerGlide(
      sessionState().ThreadId,
      lane,
      environmentState().Local.Preferences.PanelAnimation ?? DEFAULT_PANEL_ANIMATION_MS,
    );
    // The stage shrinks under an opening keyboard with no change to the content or the lane.
    const stageObserver = new ResizeObserver(() => {
      props.onStageSize?.({ Width: stage.clientWidth, Height: stage.clientHeight });
      keepPlace("stage");
    });
    stageObserver.observe(stage);
    scroller.addEventListener("scrollend", onScrollEnd);
    return () => {
      clearTimeout(quietTimer);
      gesture?.abort();
      scroller.removeEventListener("scrollend", onScrollEnd);
      observer.disconnect();
      sampleObserver.disconnect();
      laneObserver.disconnect();
      stageObserver.disconnect();
    };
  });
  return (
    <>
      <Show when={endedReason()}>
        {(reason) => <p class={NOTICE}>This thread's stream ended: {reason()}</p>}
      </Show>
      <Show when={retrying()}>
        <p class={NOTICE}>
          {threadState().Thread === null
            ? "Can't load this thread right now. Retrying."
            : "Could not sync messages"}
        </p>
      </Show>
      <div
        class={[CHAT_STAGE, props.stageClass]}
        data-checklist={checklist() === null ? undefined : ""}
        data-workspace-area="conversation"
        ref={stage}
        style={{ "--checklist-rows": statusRows(), ...props.stageStyle }}
      >
        <ThreadBanners />
        <Show when={find()}>
          {(held) => (
            <ThreadFindBar
              find={held()}
              field={(element) => (findField = element)}
              onQuery={searchFrom}
              onClose={hideFind}
            />
          )}
        </Show>
        {props.children}
        <div
          class="messages-timeline-scroll flex min-h-0 flex-1 flex-col-reverse [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] overflow-x-hidden overflow-y-auto px-[calc(var(--gutter)-var(--app-scrollbar-width))] [mask-image:linear-gradient(to_bottom,transparent_0,black_1.5rem)] focus-visible:outline-none"
          ref={scroller}
          data-timeline
          data-tip-scroll-dismiss
          tabindex={-1}
          onScroll={() => {
            traceScroll(fromEnd(), scroller.scrollHeight);
            const own = ownTop !== null && scroller.scrollTop === ownTop;
            ownTop = null;
            // Fewer rows can clamp the scroll, which isn't the reader's.
            if (leaveGonePlace()) return;
            if (!own) {
              // Any scroll of the reader's ends a restore, including ones with no input event: a
              // status bar tap, find in page, a focus scroll.
              release();
              scrolling = true;
              awaitQuiet();
            }
            if (holding !== null) {
              lastFromEnd = fromEnd();
              return;
            }
            keepAnchor("scroll", !own);
            const next = fromEnd();
            const follow = followAfterScroll(lastFromEnd, next);
            const nowStuck =
              follow === "stick" && found() === null ? true : follow === "detach" ? false : stuck();
            setStuck(nowStuck);
            lastFromEnd = next;
            if (!scrolling) {
              if (nowStuck) releaseTail("stuck");
            } else if (!nowStuck) holdTail();
            if (!restoring) remember(nowStuck);
          }}
          onWheel={(event) => {
            release();
            keyScroll.stop();
            if (event.deltaY < 0 && roomAbove()) setStuck(false);
          }}
          onKeyDown={(event) => {
            release();
            const key = CHROMIUM ? scrollKeyFor(event, scroller) : null;
            if (key === null && (SCROLL_KEYS.has(event.key) || FOCUS_OR_PAGE_KEYS.has(event.key)))
              keyScroll.stop();
            if (!SCROLL_KEYS.has(event.key) || event.defaultPrevented || isEditable(event.target))
              return;
            if (key === null) {
              beforeKeyScroll(event.key);
              return;
            }
            // Added this late, it runs after the app's own window listener, so a shortcut bound to
            // the key comes first.
            window.addEventListener(
              "keydown",
              (heard) => {
                if (heard !== event || event.defaultPrevented) return;
                if (scrollByKey(key)) event.preventDefault();
              },
              { once: true },
            );
          }}
          onTouchStart={(event) => {
            release();
            keyScroll.stop();
            trace(`touchstart ${event.touches.length} ${at()}`);
            if (!touching) {
              gesture?.abort();
              gesture = new AbortController();
            }
            touching = true;
            // Before the first scroll event, which iOS sends only once the pan passes its slop.
            if (!stuck()) holdTail();
            // A touch ends on the element it started on, which a re-render can take out of the scroller.
            const started = event.target instanceof Element ? event.target : scroller;
            touched = started;
            const signal = gesture!.signal;
            // The last finger can lift outside the scroller, where only the window hears it.
            for (const target of [started, window]) {
              target.addEventListener("touchend", endTouch, { signal });
              target.addEventListener("touchcancel", endTouch, { signal });
            }
          }}
          onPointerDown={(event) => {
            // A press on the scroller itself, not on a row, is its scrollbar.
            if (event.target !== scroller) return;
            release();
            keyScroll.stop();
          }}
        >
          <TimelineMinimap
            ids={timeline().Ids}
            hidden={hiddenRows()}
            scroller={() => scroller}
            content={() => content}
            onSelect={(id) => goToRow(id, "data-user-message")}
            onStep={stepTurn}
          />
          <div
            class={TIMELINE_COLUMN}
            ref={content}
            // Turns on the highlight rules in styles.css.
            data-thread-find-highlights={findQuery() === "" ? undefined : ""}
          >
            <div ref={head}>
              <Show when={light}>
                {/* Changes size with the fonts and text size, which change undrawn rows' heights. */}
                <div
                  ref={textSample}
                  aria-hidden="true"
                  class="chat-markdown pointer-events-none invisible absolute whitespace-nowrap"
                >
                  Sample <code>sample</code>
                </div>
              </Show>
              <Show
                when={reachedTop()}
                fallback={
                  <Show when={timeline().First} keyed>
                    {(_first) => (
                      <TimelineSentinel root={scroller} onReach={reachTop} onFocus={showAll} />
                    )}
                  </Show>
                }
              >
                <Show when={threadState().History} keyed>
                  {(history) => <LoadEarlier state={history} />}
                </Show>
                <OriginDivider />
              </Show>
            </div>
            <MediaAttaching value={() => !readOnly()}>
              <MarkdownFinding value={() => findQuery() !== ""}>
                <For each={responses()?.Starts}>
                  {(start) => (
                    <TimelineSlot
                      id={start}
                      slots={slots}
                      items={() => [
                        // A last message is shorter with another of the person's right below it.
                        startsWithOwnMessage(
                          threadState(),
                          neighbours()?.get(start)?.Below ?? [],
                          hiddenRows(),
                        ),
                        ...(responses()?.Segments[start] ?? []).map((id) =>
                          hiddenRows().has(id) ? undefined : timelineItem(threadState(), id),
                        ),
                      ]}
                      onFocus={enterResponse}
                    >
                      <TimelineResponse
                        ids={responses()?.Segments[start] ?? []}
                        above={neighbours()?.get(start)?.Above ?? []}
                        below={neighbours()?.get(start)?.Below ?? []}
                        latest={start === lastStart()}
                        agentRequests={agentRequests()}
                        hidden={hiddenRows()}
                      />
                    </TimelineSlot>
                  )}
                </For>
              </MarkdownFinding>
            </MediaAttaching>
            <div class="flow-root" ref={pending}>
              <For each={shownApprovalIds()}>
                {(id) => <PendingApproval state={threadState().RuntimeRequests[id]!} />}
              </For>
              <ThreadNow />
              <GuestPendingMessages parts={() => [scroller, content, pending]} />
              <MissingWorkspaceNotice />
            </div>
            <Show when={threadThreadLoadError()}>
              {(error) => (
                <Empty class="py-12">
                  <EmptyHeader>
                    <EmptyTitle>Could not load this thread</EmptyTitle>
                    <EmptyDescription>{error()}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </Show>
            <Show when={threadState().Thread !== null && threadState().Timeline.length === 0}>
              <p class="py-12 text-center text-sm text-muted-foreground">
                Send a message to start the conversation.
              </p>
            </Show>
          </div>
        </div>
        <div class={COMPOSER_LANE} ref={lane}>
          <Show when={loadingBack()}>
            <p
              role="status"
              class="pointer-events-none absolute bottom-[calc(100%+var(--turn-status-height)+2.25rem)] left-1/2 z-30 -translate-x-1/2 rounded-full border bg-popover px-3 py-1 text-xs whitespace-nowrap text-muted-foreground shadow-sm"
            >
              Loading earlier messages…
            </p>
          </Show>
          <Show when={!stuck() && find() === undefined}>
            <ScrollToEnd onClick={() => goToEnd("button")} />
          </Show>
          <TurnStatus state={turnState()} checklist={checklist()} />
          <For each={threadPendingOtherIds()}>
            {(id) => <UnansweredRequest state={threadState().RuntimeRequests[id]!} />}
          </For>
          <ChildThreadApprovals />
          <Show when={!readOnly()} fallback={<ProviderSubagentBar />}>
            <Show
              when={shownQuestionId()}
              keyed
              fallback={
                <Composer
                  typingGuard={typingGuard}
                  active={turnState() !== null}
                  onSend={() => goToEnd("send")}
                  onScrollKey={scrollFromComposer}
                />
              }
            >
              {(id) => (
                <PendingQuestion
                  state={threadState().RuntimeRequests[id]!}
                  composer={(answering) => (
                    <Composer
                      typingGuard={typingGuard}
                      active={turnState() !== null}
                      onSend={() => goToEnd("send")}
                      onScrollKey={scrollFromComposer}
                      question={answering}
                    />
                  )}
                />
              )}
            </Show>
          </Show>
          <RewindDialog />
        </div>
      </div>
    </>
  );
};
const ThreadConversation = (
  props: {
    children?: JSX.Element;
    stageClass?: Record<string, boolean>;
    stageStyle?: JSX.CSSProperties;
    onStageSize?: (size: { Width: number; Height: number }) => void;
  } & { state: IThreadSession },
) => {
  return (
    <ThreadSession value={props.state}>
      <FolderCatalog>
        <TaskTitles>
          <FileLinksInChat value={true}>
            <ThreadConversationBody {...props} />
          </FileLinksInChat>
        </TaskTitles>
      </FolderCatalog>
    </ThreadSession>
  );
};

const SidePaneBodyBody = (props: { onClose: () => void }) => {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  return (
    <FileDropSection>
      <SidePaneHeader onClose={props.onClose} />
      <ThreadConversation state={sessionState()} />
    </FileDropSection>
  );
};
const SidePaneBody = (props: { state: IThreadSession; onClose: () => void }) => {
  return (
    <ThreadSession value={props.state}>
      <SidePaneBodyBody onClose={props.onClose} />
    </ThreadSession>
  );
};

const SidePaneBody2 = (props: { onClose: () => void }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return (
    <Show when={environmentState().Local.ThreadSessions[threadState().ThreadId]} keyed>
      {(session) => <SidePaneBody state={session} onClose={props.onClose} />}
    </Show>
  );
};
// Follows SideThreadPane in apps/web/src/components/chat/SideThreadPane.tsx.
const SidePane = (props: { state: IOpenThread; onClose: () => void }) => {
  return (
    <OpenThread value={props.state}>
      <SidePaneBody2 onClose={props.onClose} />
    </OpenThread>
  );
};

/** A thread's conversation and message box alone, for a page that shows it under a header of its own. */
export const EmbeddedThread = (props: { state: IOpenThread }) => {
  const environmentState = useEntity(useProvider(Environment));
  return (
    <OpenThread value={props.state}>
      <Show when={environmentState().Local.ThreadSessions[props.state.ThreadId]} keyed>
        {(session) => (
          <ThreadSession value={session}>
            <FileDropSection>
              <ThreadConversation state={session} />
            </FileDropSection>
          </ThreadSession>
        )}
      </Show>
    </OpenThread>
  );
};

const ThreadBodyBody = () => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadThreadSynchronized = useSelect(threadSynchronized, thread);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  const sessionSubagentsTab = useSelect(subagentsTab, session);
  const sessionProjectName = useSelect(projectName, session);
  const sessionProjectId = useSelect(projectId, session);
  const filesRoot = useSelect(searchRoot, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const turnState = useTurnState();
  const dispatch = useDispatch();
  const front = <K extends ISurface["Kind"]>(kind: K) => {
    const surface = shownSurface(sessionState().Panels.Right);
    return surface?.Kind === kind ? (surface as Extract<ISurface, { Kind: K }>) : null;
  };
  const side = () => {
    const held = front("thread");
    return held === null ? null : (environmentState().Replica.OpenThreads[held.ThreadId] ?? null);
  };
  const layout = usePanelLayout();
  const stage = createDetailsStage();
  const terminalItem = useTerminalMenuItem();
  const navigation = useNavigation();
  const linked = useSelect(threadPullRequests, session);
  const issues = useSelect(threadIssues, session);
  const findable = useSelect(canFind, session);
  const current = useSelect(currentPullRequest, session);
  const launcher = () =>
    surfaceActions({
      BrowserAvailable: sessionPanels().Browser,
      TerminalAvailable: sessionPanels().Details,
      FilesAvailable: filesRoot() !== null,
      DiffAvailable: sessionPanels().Diff,
      PullRequestAvailable: current() !== null,
      ItemsLinked: visibleThreadPullRequests(linked()).length > 0 || issues().length > 0,
      SubagentsAvailable: sessionSubagentsTab().Available,
      SideChatAvailable: sessionPanels().SideChats,
    });
  const openSurface = (kind: ISurfaceKind) => {
    if (kind === "terminal") {
      void dispatch(openTerminalTab, session);
    } else if (kind === "browser") {
      void dispatch(openBrowserTab, session);
    } else if (kind === "files") {
      void dispatch(openFiles, session);
    } else if (kind === "diff") {
      void dispatch(openDiff, session, null, null);
    } else if (kind === "pullRequest") {
      const held = current();
      if (held !== null)
        void dispatch(openPullRequest, session, { ...held.Reference }, held.Url, false);
    } else if (kind === "pullRequests") {
      void dispatch(openPullRequests, session);
    } else if (kind === "device") {
      void dispatch(openDevicePicker, session);
    } else if (kind === "subagents") {
      void dispatch(openSubagents, session);
    } else if (kind === "sideChat") {
      void dispatch(startSideChat, environment);
    }
  };
  const menuItems = (): IThreadMenuItem[] => [
    ...stage.menuItems(),
    ...terminalItem(),
    ...(findable()
      ? [
          {
            Label: "Find in thread",
            On: sessionState().Find !== undefined,
            Shortcut: navigation.shortcut("chat.find"),
            Run: () => void runConversationCommand("chat.find"),
          },
        ]
      : []),
    {
      Label: "Right panel",
      On: layout.open(),
      Shortcut: navigation.shortcut("rightPanel.toggle"),
      Run: () => void dispatch(toggleRightPanel, session),
    },
    {
      Label: "Layout debug",
      On: environmentState().Local.ViewportDebug,
      Shortcut: null,
      Run: () => void dispatch(toggleViewportDebug, environment),
    },
  ];
  return (
    <PanelRow layout={layout}>
      <FileDropSection away={layout.maximized()}>
        <PageHeader>
          <SidebarToggle />
          <div class={BREADCRUMB}>
            <Show when={sessionProjectName()}>
              {(name) => (
                <>
                  <button
                    class={CRUMB_LINK}
                    aria-label={`New thread in ${name()}`}
                    data-tip={`New thread in ${name()}`}
                    onClick={() => {
                      const projectId = threadState().Thread?.projectId;
                      if (projectId !== undefined) dispatch(newThread, environment, projectId);
                    }}
                  >
                    <ProjectBadge
                      project={environmentState().Replica.Shell.Projects[sessionProjectId() ?? ""]}
                      size={14}
                    />
                    <span class={`${CRUMB_MUTED} group-hover/crumb:text-foreground`}>
                      <MiddleTruncate value={name()} showTitle={false} />
                    </span>
                  </button>
                  <span class={CRUMB_SEPARATOR}>/</span>
                </>
              )}
            </Show>
            <h1 class={CRUMB_TITLE} data-tip={threadState().Thread?.title}>
              {threadState().Thread?.title ?? "Loading thread…"}
            </h1>
            <Show when={!threadThreadSynchronized()}>
              <span class="flex-none text-[0.75rem] font-normal text-muted-foreground">
                syncing
              </span>
            </Show>
          </div>
          <GuestShareIndicator />
          <div class="flex flex-none gap-1">
            <UsageRing />
            <ThreadMenu
              ref={stage.setAnchor}
              threadId={threadState().ThreadId}
              items={menuItems()}
            />
          </div>
        </PageHeader>
        <ThreadConversation
          state={sessionState()}
          stageClass={stage.stageClass()}
          stageStyle={stage.stageStyle()}
          onStageSize={stage.measure}
        >
          <StageDetails
            stage={stage}
            branch={threadState().Thread?.branch ?? null}
            running={turnState() !== null}
          />
          <FloatingBrowser stage={stage} />
        </ThreadConversation>
        <Show when={sessionState().Terminal.Open}>
          <TerminalPanel state={sessionState().Terminal} />
        </Show>
      </FileDropSection>
      <RightPanelFrame
        layout={layout}
        actions={launcher()}
        onAdd={openSurface}
        sidePane={side() !== null}
      >
        <Switch>
          <Match when={front("pullRequests")}>
            <LinkedPullRequestsPanel />
          </Match>
          <Match when={front("pullRequest")?.Panel} keyed>
            {(panel) => <PullRequestPanel panel={panel} />}
          </Match>
          <Match when={front("issue")?.Panel} keyed>
            {(panel) => <IssuePanel panel={panel} />}
          </Match>
          <Match when={front("subagents")}>
            <SubagentsPanel />
          </Match>
          <Match when={side()} keyed>
            {(held) => (
              <SidePane
                state={held}
                onClose={() =>
                  void dispatch(closeSurfaces, session, [threadSurfaceId(held.ThreadId)])
                }
              />
            )}
          </Match>
        </Switch>
      </RightPanelFrame>
      <LinkPullRequestDialogHost />
      <FileDialogHost />
    </PanelRow>
  );
};
const ThreadBody = (props: { state: IThreadSession }) => {
  return (
    <ThreadSession value={props.state}>
      <ThreadBodyBody />
    </ThreadSession>
  );
};

const ThreadViewBody = () => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return (
    <Show when={environmentState().Local.ThreadSessions[threadState().ThreadId]} keyed>
      {(session) => <ThreadBody state={session} />}
    </Show>
  );
};
export const ThreadView = (props: { state: IOpenThread }) => {
  return (
    <OpenThread value={props.state}>
      <ThreadViewBody />
    </OpenThread>
  );
};
