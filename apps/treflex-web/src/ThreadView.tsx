import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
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
  lazy,
  Match,
  onFlush,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { ProjectBadge, ProviderIcon } from "./brand";
import { Composer, COMPOSER_LANE, COMPOSER_SURFACE, FileDropSection } from "./Composer";
import type { IComposerScrollKey } from "./composerScroll";
import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import HistoryWindow, { loadEarlier, type IHistoryWindow } from "./HistoryWindow";
import { type IThreadMenuItem, ThreadMenu, UsageRing } from "./HeaderActions";
import { ArrowUpLeft, ArrowUpRight, ChevronDown, X } from "./icons";
import { isEditable } from "./keybindings";
import { useNavigation } from "./navigation";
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
import { PendingApproval, PendingQuestion, UnansweredRequest } from "./RequestViews";
import { type ISurface, shownSurface, threadSurfaceId } from "./RightPanel";
import { RightPanelRail } from "./RightPanelRail";
import { RightPanelTabs } from "./RightPanelTabs";
import { DEFAULT_PANEL_WIDTH, panelBasis } from "./rightPanelWidth";
import { runStatus } from "./Shell";
import { SidebarToggle } from "./Sidebar";
import { SurfaceLauncher } from "./SurfaceLauncher";
import { type ISurfaceKind, surfaceActions } from "./surfaces";
import { closeTerminal, openTerminal, toggleTerminal } from "./Terminal";
import { TerminalPanel } from "./TerminalPanel";
import { DetailsSurface, ThreadDetailsCard } from "./ThreadDetailsPanel";
import { ThreadErrorBanner } from "./ThreadErrorBanner";
import { detailsLayout } from "./threadDetailsLayout";
import ThreadSession, {
  type IThreadSession,
  closeDetailsPopover,
  closeSurfaces,
  dismissThreadError,
  effectiveModel,
  effectiveModelDriver,
  effectiveModelName,
  fitDetails,
  hideRightPanel,
  openDiff,
  panels,
  projectId,
  projectName,
  rememberScroll,
  resizeRightPanel,
  restoreSize,
  threadError,
  toggleDetails,
  toggleRightPanel,
} from "./ThreadSession";
import { type IResponseSegments, segmentResponses, startsResponse } from "./timelineLayout";
import { childRequestKey } from "./subagents";
import { TimelineResponse } from "./TimelineResponse";
import { RewindDialog } from "./TimelineRows";
import {
  firstAfterChange,
  followAfterScroll,
  grow,
  INITIAL_ROWS,
  trimToTail,
} from "./timelineWindow";

import { endText, isTracing, trace, traceScroll } from "./scrollTrace";
import { checklistRows, TurnStatus, useChecklist } from "./TurnStatus";
import { Button } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";
import { BREADCRUMB, CRUMB_MUTED, CRUMB_SEPARATOR, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { SheetBackdrop, sheetPopupVariants } from "./ui/Sheet";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";
import { newThread, openSideThread, selectThread, startSideChat } from "./Environment";
import { toggleViewportDebug } from "./Preferences";

const DiffPanel = lazy(() => import("./DiffPanel"));
const FilePreviewPanel = lazy(() => import("./FilePreviewPanel"));

const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const SCROLL_KEYS = new Set([...SCROLL_UP_KEYS, "ArrowDown", "PageDown", "End"]);

const MOMENTUM_QUIET_MS = 150;
const PAGE_ALIGNMENT_OFFSET_PX = 36;

/** `chat-stage` and `with-details` have no rule: the timeline and the composer lane key on them. */
export const CHAT_STAGE =
  "chat-stage relative flex min-h-0 flex-1 flex-col [--turn-status-height:24px] data-checklist:[--checklist-row-height:22px] data-checklist:[--turn-status-height:calc(var(--checklist-rows)*var(--checklist-row-height)+8px)]";

const CONTENT_COLUMN =
  "mx-auto w-full max-w-(--chat-content-max-width) min-w-0 in-[.chat-stage.with-details]:max-w-[min(var(--chat-content-max-width),var(--details-lane,100%))] in-[.chat-stage.with-details]:translate-x-(--details-shift)";

// The scroller's only flex child: `mb-auto` puts a short thread at the top of the column-reverse
// scroller, and the bottom padding keeps the end clear of the composer lane.
const TIMELINE_COLUMN = `${CONTENT_COLUMN} mb-auto shrink-0 pt-[calc(--spacing(2)+var(--keyboard-pan,0px))] pb-[calc(var(--composer-height,0px)+var(--turn-status-height))]`;

const NOTICE =
  "mx-auto my-0 w-full max-w-(--chat-content-max-width) py-1 text-[14px] text-warning-foreground";

const RIGHT_PANEL_COLUMN =
  "relative flex h-full min-w-0 shrink-0 flex-col border-l border-border bg-background transition-[translate,opacity] duration-200 ease-in-out data-starting-style:translate-x-8 data-starting-style:opacity-0";

const RIGHT_PANEL_MAXIMIZED = "relative flex h-full min-w-0 flex-1 flex-col bg-background";

const RIGHT_PANEL_SHEET = `${sheetPopupVariants({ side: "right", surface: "right-panel" })} pr-[env(safe-area-inset-right)]`;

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
      { root: props.root, rootMargin: "800px 0px 0px 0px" },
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
  const threadLatestRun = useSelect(latestRun, thread);
  return () => {
    const run = threadLatestRun();
    const status = run === null ? null : runStatus(run.status);
    return status === "running" || status === "waiting" ? status : null;
  };
}

// Follows ProviderSubagentBar and ReadOnlyComposerBar in apps/web/src/components/chat.
function ProviderSubagentBar() {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const session = useProvider(ThreadSession);
  const sessionEffectiveModelDriver = useSelect(effectiveModelDriver, session);
  const sessionEffectiveModel = useSelect(effectiveModel, session);
  const sessionEffectiveModelName = useSelect(effectiveModelName, session);
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const parentId = () => {
    const parent = threadState().Thread?.lineage.parentThreadId ?? null;
    return parent === environmentState().Local.SelectedThreadId ? null : parent;
  };
  return (
    <div class={COMPOSER_SURFACE}>
      <div class="flex min-h-12 items-center gap-3 rounded-2xl py-2 ps-5 pe-2 text-sm">
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <span class="flex min-w-0 max-w-full items-center gap-2">
            <ProviderIcon
              driver={sessionEffectiveModelDriver()}
              size={16}
              badge={
                environmentState().Replica.InstanceBadges[sessionEffectiveModel()?.instanceId ?? ""]
              }
            />
            <span class="min-w-0 truncate font-medium text-foreground">
              {sessionEffectiveModelName() ?? "Subagent"}
            </span>
          </span>
        </div>
        <span class="shrink-0 text-muted-foreground">Runs on its own</span>
        <Show when={parentId()}>
          {(parent) => (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => dispatch(selectThread, environment, parent())}
            >
              <ArrowUpLeft />
              Open parent
            </Button>
          )}
        </Show>
      </div>
    </div>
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
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionThreadError = useSelect(threadError, session);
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
  let scroller!: HTMLDivElement;
  let content!: HTMLDivElement;
  let head!: HTMLDivElement;
  let pending!: HTMLDivElement;
  let stage!: HTMLDivElement;
  let lane!: HTMLDivElement;
  const saved = untrack(() => sessionState().Scroll);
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
  // Stuck before the write, so growth in the same frame isn't corrected back up from the end.
  const goToEnd = (cause: string) => {
    release();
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
    clearTimeout(quietTimer);
    quietTimer = undefined;
    trace(`quiet ${cause} ${at()}`);
    releaseTail(cause);
  };
  // Momentum can pause its scroll events while still moving, so quiet also needs an unmoved scrollTop.
  // A finger resting without moving isn't quiet; its touchend arms the timer again.
  const awaitQuiet = () => {
    clearTimeout(quietTimer);
    const top = scroller.scrollTop;
    quietTimer = setTimeout(() => {
      quietTimer = undefined;
      if (touching) return;
      if (scroller.scrollTop === top) settle("timeout");
      else awaitQuiet();
    }, MOMENTUM_QUIET_MS);
  };
  const onScrollEnd = () => {
    trace(`scrollend ${at()}`);
    if (!scrolling || touching) return;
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
    if (leaving || !stuck()) {
      scrolling = true;
      holdTail();
      awaitQuiet();
    }
  };
  // Repeated Page keys step from where the running animation is headed, not from where it is.
  let pageTarget: number | null = null;
  const scrollFromComposer = (key: IComposerScrollKey) => {
    release();
    if (key === "End") {
      goToEnd("composer");
      return;
    }
    const growsUp = key === "Home" && !untrack(reachedTop);
    if (key === "PageDown" ? fromEnd() < 1 : !roomAbove() && !growsUp) return;
    beforeKeyScroll(key);
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth";
    const top = -(scroller.scrollHeight - scroller.clientHeight);
    if (key === "Home") {
      pageTarget = null;
      scroller.scrollTo({ top, behavior });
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
  interface ITimelineWindow {
    Ids: readonly string[];
    First: number;
    Floor: number;
  }
  const placed = (held: ITimelineWindow, ids: readonly string[], isStuck: boolean) => {
    const moved = firstAfterChange(held.Ids, ids, held.First, saved?.RowId ?? null);
    return snap(ids, isStuck ? trimToTail(ids.length, moved, held.Floor) : moved);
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
  const reachedTop = () => timeline().First === 0;
  const growTo = (target: number, isStuck: boolean) => {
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
  const readingAt = (): IThreadSession["Scroll"] => {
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
    return marker?.dataset.response === undefined
      ? null
      : {
          RowId: marker.dataset.response,
          Offset: Math.round(marker.getBoundingClientRect().top - top),
        };
  };
  let remembered = saved;
  const remember = (isStuck: boolean) => {
    const scroll = isStuck ? null : readingAt();
    if (scroll?.RowId === remembered?.RowId && scroll?.Offset === remembered?.Offset) return;
    remembered = scroll;
    void dispatch(rememberScroll, session, scroll);
  };
  // History pages the server sent before the thread expired aren't fetched again, so a place
  // in them is gone and the return follows the end instead.
  let restoring = saved !== null;
  // Rows can still be growing when the place is put back, which moves it or clamps the scroll
  // short, so it's put back again as they grow, until the reader scrolls.
  let holding: HTMLElement | null = null;
  const putBack = () => {
    if (holding === null || saved === null || !holding.isConnected) return;
    scroller.scrollBy(0, offsetOf(holding) - saved.Offset);
    wrote();
    lastFromEnd = fromEnd();
    pickAnchor();
  };
  const release = () => {
    restoring = false;
    holding = null;
  };
  createEffect(
    () => {
      if (!restoring || saved === null) return null;
      const ids = timeline().Ids;
      if (responses()?.Starts.includes(saved.RowId)) return { Found: saved.RowId };
      if (ids.includes(saved.RowId)) {
        // The Grow step reads it, so a change re-runs the step.
        stuck();
        return { Grow: ids.indexOf(saved.RowId) };
      }
      return threadThreadSynchronized() && ids.length > 0 ? { End: true } : null;
    },
    (step) => {
      if (step === null) return;
      if ("Found" in step) {
        holding = content.querySelector(`[data-response="${CSS.escape(step.Found)}"]`);
        if (holding === null) return;
        restoring = false;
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
    const laneObserver = new ResizeObserver(() => {
      stage.style.setProperty("--composer-height", `${lane.offsetHeight}px`);
    });
    // Border box: the keyboard changes only the lane's bottom padding.
    laneObserver.observe(lane, { box: "border-box" });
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
        <p class={NOTICE}>Can't load this thread right now. Retrying.</p>
      </Show>
      <div
        class={[CHAT_STAGE, props.stageClass]}
        data-checklist={checklist() === null ? undefined : ""}
        ref={stage}
        style={{ "--checklist-rows": statusRows(), ...props.stageStyle }}
      >
        <Show when={sessionThreadError()}>
          {(error) => (
            <div
              class={`pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-col ${CONTENT_COLUMN}`}
            >
              <ThreadErrorBanner
                error={error()}
                onDismiss={() => dispatch(dismissThreadError, session, error())}
              />
            </div>
          )}
        </Show>
        {props.children}
        <div
          class="flex min-h-0 flex-1 flex-col-reverse [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] overflow-x-hidden overflow-y-auto px-[calc(var(--gutter)-var(--app-scrollbar-width))] [mask-image:linear-gradient(to_bottom,transparent_0,black_1.5rem)] focus-visible:outline-none"
          ref={scroller}
          data-timeline
          data-tip-scroll-dismiss
          tabindex={-1}
          onScroll={() => {
            traceScroll(fromEnd(), scroller.scrollHeight);
            const own = ownTop !== null && scroller.scrollTop === ownTop;
            ownTop = null;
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
            const nowStuck = follow === "stick" ? true : follow === "detach" ? false : stuck();
            setStuck(nowStuck);
            lastFromEnd = next;
            if (!scrolling) {
              if (nowStuck) releaseTail("stuck");
            } else if (!nowStuck) holdTail();
            if (!restoring) remember(nowStuck);
          }}
          onWheel={(event) => {
            release();
            if (event.deltaY < 0 && roomAbove()) setStuck(false);
          }}
          onKeyDown={(event) => {
            release();
            if (!SCROLL_KEYS.has(event.key) || event.defaultPrevented || isEditable(event.target))
              return;
            beforeKeyScroll(event.key);
          }}
          onTouchStart={(event) => {
            release();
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
            const signal = gesture!.signal;
            // The last finger can lift outside the scroller, where only the window hears it.
            for (const target of [started, window]) {
              target.addEventListener("touchend", endTouch, { signal });
              target.addEventListener("touchcancel", endTouch, { signal });
            }
          }}
          onPointerDown={(event) => {
            // A press on the scroller itself, not on a row, is its scrollbar.
            if (event.target === scroller) release();
          }}
        >
          <div class={TIMELINE_COLUMN} ref={content}>
            <div ref={head}>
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
              </Show>
            </div>
            <For each={responses()?.Starts}>
              {(start) => (
                <div class="flow-root" data-response={start}>
                  <TimelineResponse
                    ids={responses()?.Segments[start] ?? []}
                    latest={start === lastStart()}
                    agentRequests={agentRequests()}
                  />
                </div>
              )}
            </For>
            <div class="flow-root" ref={pending}>
              <For each={threadPendingApprovalIds()}>
                {(id) => <PendingApproval state={threadState().RuntimeRequests[id]!} />}
              </For>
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
          <Show when={!stuck()}>
            <Button
              variant="glass"
              size="xs"
              class="absolute bottom-[calc(100%+var(--turn-status-height)+4px)] left-1/2 z-30 -translate-x-1/2"
              onClick={() => goToEnd("button")}
            >
              <ChevronDown class="size-3.5" />
              Scroll to end
            </Button>
          </Show>
          <TurnStatus state={turnState()} checklist={checklist()} />
          <For each={threadPendingOtherIds()}>
            {(id) => <UnansweredRequest state={threadState().RuntimeRequests[id]!} />}
          </For>
          <Show when={!readOnly()} fallback={<ProviderSubagentBar />}>
            <Show
              when={threadPendingQuestionIds()[0]}
              keyed
              fallback={
                <Composer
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
        <ThreadConversationBody {...props} />
      </FolderCatalog>
    </ThreadSession>
  );
};

const SidePaneBodyBody = (props: { onClose: () => void }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const title = () => {
    const held = threadState().Thread;
    if (held === null) return "Loading thread…";
    return held.lineage.sideChat === true ? held.title : formatSubagentDisplayTitle(held.title);
  };
  return (
    <FileDropSection>
      <div class="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1.5 pl-2">
        <h2 class="min-w-0 flex-1 truncate text-xs font-medium text-foreground" dir="auto">
          {title()}
        </h2>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label="Open in main view"
          data-tip="Open in main view"
          data-tip-side="bottom"
          onClick={() => void dispatch(openSideThread, environment, threadState().ThreadId, "main")}
        >
          <ArrowUpRight />
        </Button>
        <Button variant="ghost-muted" size="icon-xs" aria-label="Close" onClick={props.onClose}>
          <X />
        </Button>
      </div>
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

const ThreadBodyBody = () => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadThreadSynchronized = useSelect(threadSynchronized, thread);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  const sessionProjectName = useSelect(projectName, session);
  const sessionProjectId = useSelect(projectId, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const turnState = useTurnState();
  const dispatch = useDispatch();
  const onTerminal = (action: typeof openTerminal) =>
    void dispatch(action, sessionState().Terminal.$Id);
  const terminalOpen = () => sessionState().Terminal.Open;
  const front = <K extends ISurface["Kind"]>(kind: K) => {
    const surface = shownSurface(sessionState().Panels.Right);
    return surface?.Kind === kind ? (surface as Extract<ISurface, { Kind: K }>) : null;
  };
  const side = () => {
    const held = front("thread");
    return held === null ? null : (environmentState().Replica.OpenThreads[held.ThreadId] ?? null);
  };
  const rightPanelOpen = () => sessionPanels().RightPanelOpen;
  const maximized = () => sessionPanels().RightPanelMaximized;
  const narrow = createMediaQuery(PANEL_SHEET_QUERY);
  const panelSheet = () => narrow() && !maximized();
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const panelWidth = () => dragWidth() ?? sessionState().Panels.Right.Width ?? DEFAULT_PANEL_WIDTH;
  const resized = (width: number | null) => {
    if (width === null) return setDragWidth(null);
    void dispatch(resizeRightPanel, session, width).finally(() => setDragWidth(null));
  };
  const [panelMotion, setPanelMotion] = createSignal(false);
  // Late, so panels already open on a thread switch don't slide in again.
  onSettled(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setPanelMotion(true)));
  });
  const closeTopSheet = () =>
    rightPanelOpen() ? void dispatch(hideRightPanel, session) : onTerminal(closeTerminal);
  const [stageSize, setStageSize] = createSignal({ Width: 0, Height: 0 });
  const details = () => sessionState().Panels.Details;
  const layoutOf = (size: { Width: number; Height: number }) =>
    detailsLayout({
      ...size,
      Padding: 48,
      MaxChatWidth: 736,
      Open: environmentState().Local.Preferences.DetailsOpen,
    });
  const layout = createMemo(() => layoutOf(stageSize()));
  // The session toggles the card by whether it fits, which only this view can measure.
  const measureStage = (size: { Width: number; Height: number }) => {
    setStageSize(size);
    const inline = layoutOf(size).Inline;
    if (inline !== details().Fits) void dispatch(fitDetails, session, inline);
  };
  const detailsInline = () => layout().Inline && environmentState().Local.Preferences.DetailsOpen;
  const detailsShown = () => detailsInline() || details().Popover;
  const navigation = useNavigation();
  const projectScripts = () => {
    const projectId = threadState().Thread?.projectId;
    return projectId === undefined
      ? []
      : (environmentState().Replica.Shell.Projects[projectId]?.scripts ?? []);
  };
  const launcher = () =>
    surfaceActions({
      TerminalAvailable: sessionPanels().Terminal,
      DiffAvailable: sessionPanels().Details,
      SideChatAvailable: sessionPanels().SideChats,
    });
  const openSurface = (kind: ISurfaceKind) => {
    if (kind === "terminal") {
      // The drawer opens in the thread's column, which a sheet or a maximized panel covers.
      const empty = sessionState().Panels.Right.FrontId === null;
      void dispatch(narrow() || empty ? hideRightPanel : restoreSize, session);
      onTerminal(openTerminal);
    } else if (kind === "diff") {
      void dispatch(openDiff, session, null, null);
    } else if (kind === "sideChat") {
      void dispatch(startSideChat, environment);
    }
  };
  let menuButton: HTMLButtonElement | undefined;
  const menuItems = (): IThreadMenuItem[] => [
    ...(!sessionPanels().Details
      ? []
      : [
          {
            Label: "Details",
            On: detailsShown(),
            Shortcut: navigation.shortcut("threadPanel.toggle"),
            Run: () => void dispatch(toggleDetails, session),
          },
        ]),
    ...(!sessionPanels().Terminal
      ? []
      : [
          {
            Label: "Terminal",
            On: terminalOpen(),
            Shortcut: navigation.shortcut("terminal.toggle"),
            Run: () => onTerminal(toggleTerminal),
          },
        ]),
    {
      Label: "Right panel",
      On: rightPanelOpen(),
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
    <div class={["relative flex h-full", { "panel-motion": panelMotion() }]}>
      <Show when={panelSheet() && (rightPanelOpen() || terminalOpen())}>
        <SheetBackdrop contained ref={enterPanel} onClick={closeTopSheet} />
      </Show>
      <FileDropSection away={maximized()}>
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
                    <span class={`${CRUMB_MUTED} group-hover/crumb:text-foreground`}>{name()}</span>
                  </button>
                  <span class={CRUMB_SEPARATOR}>/</span>
                </>
              )}
            </Show>
            <h1 class={CRUMB_TITLE} data-tip={threadState().Thread?.title}>
              {threadState().Thread?.title ?? "Loading thread…"}
            </h1>
            <Show when={!threadThreadSynchronized()}>
              <span class="flex-none text-[12px] font-normal text-muted-foreground">syncing</span>
            </Show>
          </div>
          <div class="flex flex-none gap-1">
            <UsageRing />
            <ThreadMenu
              ref={(button) => (menuButton = button)}
              threadId={threadState().ThreadId}
              items={menuItems()}
            />
          </div>
        </PageHeader>
        <ThreadConversation
          state={sessionState()}
          stageClass={{ "with-details": detailsInline() }}
          stageStyle={{
            "--details-shift": `${layout().Shift}px`,
            "--details-lane": layout().LaneWidth === null ? undefined : `${layout().LaneWidth}px`,
          }}
          onStageSize={measureStage}
        >
          <Show when={sessionState().Details} keyed>
            {(details) => (
              <DetailsSurface
                inline={layout().Inline}
                shown={detailsShown()}
                anchor={menuButton}
                onDismiss={() => dispatch(closeDetailsPopover, session)}
              >
                <ThreadDetailsCard
                  state={sessionState().Git}
                  details={details}
                  branch={threadState().Thread?.branch ?? null}
                  scripts={projectScripts()}
                  running={turnState() !== null}
                  shown={detailsShown()}
                  height={Math.max(0, stageSize().Height - (layout().Inline ? 24 : 52))}
                />
              </DetailsSurface>
            )}
          </Show>
        </ThreadConversation>
        <Show when={terminalOpen()}>
          <TerminalPanel state={sessionState().Terminal} />
        </Show>
      </FileDropSection>
      <Show when={rightPanelOpen()}>
        <aside
          ref={enterPanel}
          class={
            maximized()
              ? RIGHT_PANEL_MAXIMIZED
              : panelSheet()
                ? RIGHT_PANEL_SHEET
                : RIGHT_PANEL_COLUMN
          }
          style={{
            "flex-basis": maximized() || panelSheet() ? undefined : panelBasis(panelWidth()),
          }}
          data-side-pane={side() === null ? undefined : ""}
        >
          <Show when={!maximized() && !panelSheet()}>
            <RightPanelRail onResize={setDragWidth} onDone={resized} />
          </Show>
          <RightPanelTabs actions={launcher()} sheet={panelSheet()} onAdd={openSurface} />
          <Switch>
            <Match when={shownSurface(sessionState().Panels.Right) === null}>
              <SurfaceLauncher actions={launcher()} onRun={openSurface} />
            </Match>
            <Match when={front("diff")?.Panel} keyed>
              {(panel) => <DiffPanel panel={panel} />}
            </Match>
            <Match when={front("file")?.Panel} keyed>
              {(panel) => <FilePreviewPanel panel={panel} />}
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
        </aside>
      </Show>
    </div>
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
